// SPDX-License-Identifier: MIT
// Adapted from SkillDock's files.rs and manifest.rs (MIT). See NOTICE.
// 改编自 SkillDock 的 files.rs 和 manifest.rs（MIT），见 NOTICE。
use super::{error, Result};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::{self, DirBuilder, File, Metadata, Permissions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Arc,
};

pub(super) const TEXT_LIMIT: usize = 2 * 1024 * 1024;
const SNAPSHOT_LIMIT: u64 = 200 * 1024 * 1024;
const ENTRY_LIMIT: usize = 5_000;
const DEPTH_LIMIT: usize = 32;

pub(super) fn linked(metadata: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    metadata.file_type().is_symlink()
}

pub(super) fn metadata(path: &Path) -> Result<Option<Metadata>> {
    match fs::symlink_metadata(path) {
        Ok(value) => Ok(Some(value)),
        Err(reason) if reason.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(reason) => Err(reason.into()),
    }
}

pub(super) fn safe_path(path: &Path) -> Result<()> {
    for ancestor in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
        if metadata(ancestor)?.is_some_and(|value| linked(&value)) {
            return Err(error("linked"));
        }
    }
    Ok(())
}

pub(super) fn valid_name(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    let device = matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        stem.strip_prefix(prefix).is_some_and(|number| {
            matches!(
                number,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    });
    !name.is_empty()
        && name.trim() == name
        && name.encode_utf16().count() <= 120
        && !name.ends_with('.')
        && !name.starts_with(".uterm-res-")
        && !name.starts_with(".ubench-res-")
        && !device
        && !name
            .chars()
            .any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
}

pub(super) fn relative(value: &str) -> Result<PathBuf> {
    if value.split('/').count() > DEPTH_LIMIT || !value.split('/').all(valid_name) {
        return Err(error("path"));
    }
    Ok(value.split('/').collect())
}

pub(super) fn validate_text(content: &str) -> Result<()> {
    if content.len() > TEXT_LIMIT {
        return Err(error("limit"));
    }
    if content.contains('\0') {
        return Err(error("text"));
    }
    Ok(())
}

pub(super) fn skill_metadata(content: &str) -> Result<(String, String)> {
    validate_text(content)?;
    let mut lines = content.trim_start_matches('\u{feff}').lines();
    if lines.next() != Some("---") {
        return Err(error("manifest"));
    }
    let mut header = String::new();
    for line in lines {
        if line == "---" {
            let parsed: serde_yaml_ng::Value =
                serde_yaml_ng::from_str(&header).map_err(|_| error("manifest"))?;
            let name = parsed["name"].as_str().unwrap_or("");
            let description = parsed["description"].as_str().unwrap_or("").trim();
            if valid_name(name)
                && name.len() <= 64
                && name
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                && !name.starts_with('-')
                && !name.ends_with('-')
                && !name.contains("--")
                && !matches!(name, "synced" | "anthropic-skills")
                && !description.is_empty()
                && description.chars().count() <= 1024
            {
                return Ok((name.to_owned(), description.to_owned()));
            }
            return Err(error("manifest"));
        }
        header.push_str(line);
        header.push('\n');
    }
    Err(error("manifest"))
}

#[derive(Clone)]
pub(super) struct Entry {
    pub(super) bytes: Arc<[u8]>,
    permissions: Option<Permissions>,
}

impl Entry {
    pub(super) fn text(&self) -> Option<&str> {
        (self.bytes.len() <= TEXT_LIMIT && !self.bytes.contains(&0))
            .then(|| std::str::from_utf8(&self.bytes).ok())
            .flatten()
    }
}

#[derive(Clone, Default)]
pub(super) struct Snapshot {
    directories: BTreeMap<String, Permissions>,
    root: Option<Permissions>,
    pub(super) files: BTreeMap<String, Entry>,
}

impl Snapshot {
    pub(super) fn new_file(name: String, contents: String) -> Self {
        Self {
            files: BTreeMap::from([(
                name,
                Entry {
                    bytes: contents.into_bytes().into(),
                    permissions: None,
                },
            )]),
            ..Self::default()
        }
    }

    pub(super) fn read(path: &Path, skill: bool, single_name: &str) -> Result<Option<Self>> {
        safe_path(path)?;
        let Some(info) = metadata(path)? else {
            return Ok(None);
        };
        let mut snapshot = Self::default();
        let mut bytes = 0;
        if skill && info.is_dir() {
            snapshot.root = Some(info.permissions());
            snapshot.scan(path, "", 0, &mut bytes)?;
        } else if !skill && info.is_file() {
            snapshot.files.insert(
                single_name.to_owned(),
                Self::read_file(path, &info, &mut bytes)?,
            );
        } else {
            return Err(error("path"));
        }
        Ok(Some(snapshot))
    }

    fn scan(&mut self, dir: &Path, prefix: &str, depth: usize, bytes: &mut u64) -> Result<()> {
        if depth >= DEPTH_LIMIT {
            return Err(error("limit"));
        }
        safe_path(dir)?;
        for item in fs::read_dir(dir)? {
            let item = item?;
            if self.files.len() + self.directories.len() >= ENTRY_LIMIT {
                return Err(error("limit"));
            }
            let name = item.file_name();
            let name = name
                .to_str()
                .filter(|name| valid_name(name))
                .ok_or_else(|| error("path"))?;
            let key = format!("{prefix}{name}");
            let path = item.path();
            let info = fs::symlink_metadata(&path)?;
            if linked(&info) {
                return Err(error("linked"));
            }
            if info.is_dir() {
                self.directories.insert(key.clone(), info.permissions());
                self.scan(&path, &format!("{key}/"), depth + 1, bytes)?;
            } else if info.is_file() {
                self.files
                    .insert(key, Self::read_file(&path, &info, bytes)?);
            } else {
                return Err(error("path"));
            }
        }
        Ok(())
    }

    fn read_file(path: &Path, info: &Metadata, total: &mut u64) -> Result<Entry> {
        let available = SNAPSHOT_LIMIT - *total;
        if info.len() > available {
            return Err(error("limit"));
        }
        safe_path(path)?;
        let mut options = File::options();
        options.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
            options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
        }
        let file = options.open(path)?;
        let opened = file.metadata()?;
        if linked(&opened) || !opened.is_file() || opened.len() != info.len() {
            return Err(error("conflict"));
        }
        let mut bytes = Vec::new();
        file.take(available + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 != info.len() {
            return Err(error("conflict"));
        }
        *total += bytes.len() as u64;
        Ok(Entry {
            bytes: bytes.into(),
            permissions: Some(opened.permissions()),
        })
    }

    pub(super) fn edit(&mut self, edits: BTreeMap<String, String>) -> Result<()> {
        for (path, content) in edits {
            relative(&path)?;
            validate_text(&content)?;
            let entry = self.files.get_mut(&path).ok_or_else(|| error("conflict"))?;
            if entry.text().is_none() {
                return Err(error("text"));
            }
            entry.bytes = content.into_bytes().into();
        }
        if self
            .files
            .values()
            .map(|entry| entry.bytes.len() as u64)
            .sum::<u64>()
            > SNAPSHOT_LIMIT
        {
            return Err(error("limit"));
        }
        Ok(())
    }

    pub(super) fn same_contents(&self, other: &Self) -> bool {
        self.directories.keys().eq(other.directories.keys())
            && self.files.len() == other.files.len()
            && self.files.iter().all(|(name, entry)| {
                other
                    .files
                    .get(name)
                    .is_some_and(|other| other.bytes == entry.bytes)
            })
    }

    pub(super) fn fingerprint(&self) -> String {
        fn add(hash: &mut Sha256, data: &[u8]) {
            hash.update((data.len() as u64).to_le_bytes());
            hash.update(data);
        }
        fn mode(permissions: &Permissions) -> u32 {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                permissions.mode() & 0o7777
            }
            #[cfg(not(unix))]
            u32::from(permissions.readonly())
        }
        let mut hash = Sha256::new();
        add(
            &mut hash,
            &self
                .root
                .as_ref()
                .map(mode)
                .unwrap_or_default()
                .to_le_bytes(),
        );
        for (path, permissions) in &self.directories {
            add(&mut hash, b"directory");
            add(&mut hash, path.as_bytes());
            add(&mut hash, &mode(permissions).to_le_bytes());
        }
        for (path, entry) in &self.files {
            add(&mut hash, b"file");
            add(&mut hash, path.as_bytes());
            add(
                &mut hash,
                &entry
                    .permissions
                    .as_ref()
                    .map(mode)
                    .unwrap_or_default()
                    .to_le_bytes(),
            );
            add(&mut hash, &entry.bytes);
        }
        format!("{:x}", hash.finalize())
    }

    pub(super) fn write(&self, destination: &Path, skill: bool) -> Result<()> {
        safe_path(destination)?;
        if skill {
            create_private_directory(destination)?;
            for path in self.directories.keys() {
                create_private_directory(&destination.join(relative(path)?))?;
            }
        }
        for (path, entry) in &self.files {
            let file = if skill {
                destination.join(relative(path)?)
            } else {
                destination.to_owned()
            };
            let mut options = File::options();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            let mut out = options.open(&file)?;
            out.write_all(&entry.bytes)?;
            if let Some(permissions) = &entry.permissions {
                out.set_permissions(permissions.clone())?;
            }
            out.sync_all()?;
        }
        if skill {
            for (path, permissions) in self.directories.iter().rev() {
                let path = destination.join(relative(path)?);
                fs::set_permissions(&path, permissions.clone())?;
                sync_dir(&path)?;
            }
            if let Some(permissions) = &self.root {
                fs::set_permissions(destination, permissions.clone())?;
            }
            sync_dir(destination)?;
        }
        Ok(())
    }
}

pub(super) fn create_private_directory(path: &Path) -> Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        DirBuilder::new().mode(0o700).create(path)?;
    }
    #[cfg(not(unix))]
    DirBuilder::new().create(path)?;
    Ok(())
}

pub(super) fn sync_dir(path: &Path) -> Result<()> {
    #[cfg(unix)]
    File::open(path)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

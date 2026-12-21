use super::{
    error,
    snapshot::{create_private_directory, metadata, safe_path, sync_dir, Snapshot},
    Error, Key, Result, Roots,
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Action {
    Create,
    Save,
    Delete,
    Restore,
}

#[derive(Clone, Copy, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Phase {
    Staging,
    Prepared,
    Committed,
    Aborted,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Record {
    id: Uuid,
    pub(super) key: Key,
    path: PathBuf,
    action: Action,
    timestamp: String,
    before: Option<String>,
    after: Option<String>,
    phase: Phase,
}

struct Transaction {
    directory: PathBuf,
    stage: PathBuf,
    old: PathBuf,
}

pub(super) struct Store {
    pub(super) roots: Roots,
    history: PathBuf,
}

impl Store {
    pub(super) fn new(roots: Roots, history: PathBuf) -> Self {
        Self { roots, history }
    }

    pub(super) fn read(&self, key: &Key, path: &Path) -> Result<Option<Snapshot>> {
        let value = Snapshot::read(path, key.area.skill(), key.single_name())?;
        if key.area.skill()
            && value
                .as_ref()
                .is_some_and(|value| !value.files.contains_key(key.primary()))
        {
            return Err(error("path"));
        }
        Ok(value)
    }

    fn transaction(&self, record: &Record) -> Result<Transaction> {
        let parent = record.path.parent().ok_or_else(|| error("path"))?;
        let id = record.id;
        Ok(Transaction {
            directory: self.history.join(id.to_string()),
            stage: parent.join(format!(".ubench-res-{id}.stage")),
            old: parent.join(format!(".ubench-res-{id}.old")),
        })
    }

    fn read_record(&self, id: Uuid) -> Result<Record> {
        let path = self.history.join(id.to_string()).join("record.json");
        safe_path(&path)?;
        let info = metadata(&path)?.ok_or_else(|| error("history"))?;
        if !info.is_file() || info.len() > 64 * 1024 {
            return Err(error("history"));
        }
        let mut bytes = Vec::new();
        fs::File::open(path)?
            .take(64 * 1024 + 1)
            .read_to_end(&mut bytes)?;
        let record: Record = serde_json::from_slice(&bytes)?;
        if record.id != id {
            return Err(error("history"));
        }
        Ok(record)
    }

    fn write_record(&self, record: &Record) -> Result<()> {
        let folder = self.history.join(record.id.to_string());
        safe_path(&folder)?;
        let mut output = tempfile::NamedTempFile::new_in(&folder)?;
        serde_json::to_writer(&mut output, record)?;
        output.flush()?;
        output.as_file().sync_all()?;
        output
            .persist(folder.join("record.json"))
            .map_err(|failure| failure.error)?;
        sync_dir(&folder)
    }

    fn records(&self) -> Result<(Vec<Record>, Vec<Error>)> {
        safe_path(&self.history)?;
        let mut records = Vec::new();
        let mut warnings = Vec::new();
        if let Some(info) = metadata(&self.history)? {
            if !info.is_dir() {
                return Err(error("history"));
            }
            for dir in fs::read_dir(&self.history)? {
                let dir = dir?;
                if let Some(id) = dir
                    .file_name()
                    .to_str()
                    .and_then(|name| Uuid::parse_str(name).ok())
                {
                    match self.read_record(id) {
                        Ok(record) => records.push(record),
                        Err(mut reason) => {
                            reason.detail = Some(dir.path().to_string_lossy().into_owned());
                            warnings.push(reason);
                        }
                    }
                }
            }
        }
        records.sort_by(|a, b| b.timestamp.cmp(&a.timestamp).then_with(|| b.id.cmp(&a.id)));
        Ok((records, warnings))
    }

    pub(super) fn history(&self) -> Result<Vec<Record>> {
        Ok(self
            .records()?
            .0
            .into_iter()
            .filter(|record| record.phase == Phase::Committed)
            .collect())
    }

    pub(super) fn backup(&self, key: &Key, id: &str) -> Result<Option<Snapshot>> {
        let record = self.read_record(Uuid::parse_str(id).map_err(|_| error("history"))?)?;
        if record.phase != Phase::Committed
            || record.key != *key
            || record.path != self.roots.resolve(key)?
        {
            return Err(error("history"));
        }
        let path = self.transaction(&record)?.directory.join("before");
        let before = self.read(key, &path)?;
        if fingerprint(before.as_ref()) != record.before {
            return Err(error("history"));
        }
        Ok(before)
    }

    fn require_idle(&self, paths: &[&Path]) -> Result<()> {
        // An unresolved write still needs its retained copies.
        // 尚未解决的写入仍需要保留的副本。
        if self.records()?.0.iter().any(|record| {
            paths.contains(&record.path.as_path())
                && matches!(record.phase, Phase::Staging | Phase::Prepared)
        }) {
            return Err(error("recovery"));
        }
        Ok(())
    }

    pub(super) fn require_vacant(&self, path: &Path) -> Result<()> {
        safe_path(path)?;
        self.require_idle(&[path])?;
        if metadata(path)?.is_some() {
            return Err(error("skillOccupied"));
        }
        Ok(())
    }

    pub(super) fn move_skill(
        &self,
        key: &Key,
        source: &Path,
        destination: &Path,
        expected: &str,
    ) -> Result<()> {
        self.require_idle(&[source])?;
        self.require_vacant(destination)?;
        let parent = destination.parent().ok_or_else(|| error("path"))?;
        private_directories(parent)?;
        if fingerprint(self.read(key, source)?.as_ref()).as_deref() != Some(expected) {
            return Err(error("conflict"));
        }
        // Keep the entire skill outside CLI discovery in a single no-replace rename.
        // 使用一次不覆盖目标的重命名，整体切换技能目录是否在 CLI 扫描范围内。
        install_new(source, destination, true)?;
        sync_dir(parent)?;
        sync_dir(source.parent().ok_or_else(|| error("path"))?)
    }

    pub(super) fn replace(
        &self,
        key: &Key,
        path: &Path,
        action: Action,
        current: Option<&Snapshot>,
        desired: Option<&Snapshot>,
    ) -> Result<Option<Snapshot>> {
        self.require_idle(&[path])?;
        let mut record = Record {
            id: Uuid::new_v4(),
            key: key.clone(),
            path: path.to_owned(),
            action,
            timestamp: chrono::Utc::now().to_rfc3339(),
            before: fingerprint(current),
            after: None,
            phase: Phase::Staging,
        };
        let transaction = self.transaction(&record)?;
        safe_path(path)?;
        safe_path(&self.history)?;
        private_directories(&self.history)?;
        create_private_directory(&transaction.directory)?;
        self.write_record(&record)?;
        sync_dir(&self.history)?;

        let outcome = self.install(&mut record, &transaction, current, desired);
        if outcome.is_err() && self.recover_record(&mut record).is_err() {
            return Err(Error {
                code: "recovery",
                detail: Some(transaction.directory.to_string_lossy().into_owned()),
            });
        }
        outcome
    }

    fn install(
        &self,
        record: &mut Record,
        transaction: &Transaction,
        current: Option<&Snapshot>,
        desired: Option<&Snapshot>,
    ) -> Result<Option<Snapshot>> {
        let path = &record.path;
        let parent = path.parent().ok_or_else(|| error("path"))?;
        let skill = record.key.area.skill();
        if let Some(current) = current {
            let before = transaction.directory.join("before");
            current.write(&before, skill)?;
            if fingerprint(self.read(&record.key, &before)?.as_ref()) != record.before {
                return Err(error("history"));
            }
        }
        if let Some(desired) = desired {
            safe_path(parent)?;
            private_directories(parent)?;
            desired.write(&transaction.stage, skill)?;
            let staged = self
                .read(&record.key, &transaction.stage)?
                .ok_or_else(|| error("history"))?;
            if !staged.same_contents(desired) {
                return Err(error("history"));
            }
            record.after = Some(staged.fingerprint());
            sync_dir(parent)?;
        }
        record.phase = Phase::Prepared;
        self.write_record(record)?;
        if fingerprint(self.read(&record.key, path)?.as_ref()) != record.before {
            return Err(error("conflict"));
        }
        if record.before.is_some() {
            safe_path(&transaction.old)?;
            if metadata(&transaction.old)?.is_some() {
                return Err(error("conflict"));
            }
            fs::rename(path, &transaction.old)?;
            sync_dir(parent)?;
            if fingerprint(self.read(&record.key, &transaction.old)?.as_ref()) != record.before {
                return Err(error("conflict"));
            }
        }
        if record.after.is_some() {
            install_new(&transaction.stage, path, skill)?;
        }
        if parent.is_dir() {
            sync_dir(parent)?;
        }
        let verified = self.read(&record.key, path)?;
        if fingerprint(verified.as_ref()) != record.after {
            return Err(error("conflict"));
        }
        record.phase = Phase::Committed;
        if let Err(reason) = self.write_record(record) {
            record.phase = Phase::Prepared;
            return Err(reason);
        }
        // The verified backup and committed journal are already durable.
        // 已验证的备份及提交记录已经落盘。
        let _ = cleanup(transaction);
        Ok(verified)
    }

    pub(super) fn recover(&self) -> Result<Vec<Error>> {
        let (records, mut warnings) = self.records()?;
        for mut record in records {
            if let Err(mut reason) = self.recover_record(&mut record) {
                reason.detail = Some(
                    self.transaction(&record)?
                        .directory
                        .to_string_lossy()
                        .into_owned(),
                );
                warnings.push(reason);
            }
        }
        Ok(warnings)
    }

    fn recover_record(&self, record: &mut Record) -> Result<()> {
        if record.key.area.read_only().is_some() || self.roots.resolve(&record.key)? != record.path
        {
            if matches!(record.phase, Phase::Staging | Phase::Prepared) {
                return Err(error("recovery"));
            }
            return Ok(());
        }
        let transaction = self.transaction(record)?;
        match record.phase {
            Phase::Committed | Phase::Aborted => {
                if metadata(&transaction.stage)?.is_some() || metadata(&transaction.old)?.is_some()
                {
                    cleanup(&transaction)?;
                }
                return Ok(());
            }
            Phase::Staging => record.phase = Phase::Aborted,
            Phase::Prepared => {
                let live = fingerprint(self.read(&record.key, &record.path)?.as_ref());
                safe_path(&transaction.old)?;
                let old = metadata(&transaction.old)?.is_some();
                if old && live.is_none() {
                    if record.after.is_none()
                        && fingerprint(self.read(&record.key, &transaction.old)?.as_ref())
                            == record.before
                    {
                        record.phase = Phase::Committed;
                    } else {
                        install_new(&transaction.old, &record.path, record.key.area.skill())?;
                        sync_dir(record.path.parent().ok_or_else(|| error("path"))?)?;
                        record.phase = Phase::Aborted;
                    }
                } else if old {
                    if live == record.after
                        && fingerprint(self.read(&record.key, &transaction.old)?.as_ref())
                            == record.before
                    {
                        record.phase = Phase::Committed;
                    } else {
                        return Err(error("recovery"));
                    }
                } else if live == record.after && record.before.is_none() && live.is_some() {
                    record.phase = Phase::Committed;
                } else {
                    // No original was moved. Preserve any external write.
                    // 原文件尚未移走，保留外部写入。
                    record.phase = Phase::Aborted;
                }
            }
        }
        self.write_record(record)?;
        cleanup(&transaction)
    }
}

fn fingerprint(value: Option<&Snapshot>) -> Option<String> {
    value.map(Snapshot::fingerprint)
}

fn private_directories(path: &Path) -> Result<()> {
    if metadata(path)?.is_none() {
        let parent = path.parent().ok_or_else(|| error("path"))?;
        private_directories(parent)?;
        match create_private_directory(path) {
            Ok(()) => sync_dir(parent)?,
            Err(reason) => {
                safe_path(path)?;
                if !metadata(path)?.is_some_and(|value| value.is_dir()) {
                    return Err(reason);
                }
            }
        }
    }
    Ok(())
}

fn install_new(from: &Path, to: &Path, skill: bool) -> Result<()> {
    safe_path(from)?;
    safe_path(to)?;
    if metadata(to)?.is_some() {
        return Err(error("conflict"));
    }
    if skill {
        // Windows refuses replacement; Unix may replace a concurrent empty directory.
        // Windows 拒绝覆盖，Unix 可能替换并发创建的空目录。
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        rename_directory_no_replace(from, to)?;
        #[cfg(not(any(target_os = "linux", target_os = "macos")))]
        fs::rename(from, to)?;
    } else {
        fs::hard_link(from, to).map_err(|reason| {
            if reason.kind() == std::io::ErrorKind::AlreadyExists {
                error("conflict")
            } else {
                reason.into()
            }
        })?;
    }
    Ok(())
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn rename_directory_no_replace(from: &Path, to: &Path) -> Result<()> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let from = CString::new(from.as_os_str().as_bytes()).map_err(|_| error("path"))?;
    let to = CString::new(to.as_os_str().as_bytes()).map_err(|_| error("path"))?;
    // Both paths are NUL-terminated and remain live for the system call.
    // 两个路径均以 NUL 结尾，并在系统调用期间有效。
    #[cfg(target_os = "linux")]
    let result = unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            from.as_ptr(),
            libc::AT_FDCWD,
            to.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    #[cfg(target_os = "macos")]
    let result = unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) };
    if result == 0 {
        return Ok(());
    }
    let reason = std::io::Error::last_os_error();
    Err(if reason.kind() == std::io::ErrorKind::AlreadyExists {
        error("conflict")
    } else {
        reason.into()
    })
}

fn cleanup(transaction: &Transaction) -> Result<()> {
    for path in [&transaction.stage, &transaction.old] {
        safe_path(path)?;
        if let Some(info) = metadata(path)? {
            if info.is_dir() {
                fs::remove_dir_all(path)?;
            } else {
                fs::remove_file(path)?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::global_agent_config::{
        tests::{fixture, key},
        Area,
    };

    #[test]
    fn interrupted_replacement_restores_old_file() {
        let temp = tempfile::tempdir().unwrap();
        let store = fixture(temp.path());
        let key = key(Area::CodexInstructions, "AGENTS.md");
        let path = store.roots.resolve(&key).unwrap();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "before").unwrap();
        let current = store.read(&key, &path).unwrap().unwrap();
        let mut record = Record {
            id: Uuid::new_v4(),
            key,
            path: path.clone(),
            action: Action::Save,
            timestamp: chrono::Utc::now().to_rfc3339(),
            before: Some(current.fingerprint()),
            after: None,
            phase: Phase::Prepared,
        };
        let transaction = store.transaction(&record).unwrap();
        fs::create_dir_all(&transaction.directory).unwrap();
        current
            .write(&transaction.directory.join("before"), false)
            .unwrap();
        fs::write(&transaction.stage, "after").unwrap();
        let staged = store
            .read(&record.key, &transaction.stage)
            .unwrap()
            .unwrap();
        record.after = Some(staged.fingerprint());
        store.write_record(&record).unwrap();
        fs::rename(&path, &transaction.old).unwrap();
        assert!(store.recover().unwrap().is_empty());
        assert_eq!(fs::read_to_string(&path).unwrap(), "before");
        assert!(!transaction.old.exists());
        assert!(!transaction.stage.exists());
        assert!(store.history().unwrap().is_empty());
    }

    #[test]
    fn recovery_keeps_external_replacement_and_retained_copies() {
        let temp = tempfile::tempdir().unwrap();
        let store = fixture(temp.path());
        let key = key(Area::CodexInstructions, "AGENTS.md");
        let path = store.roots.resolve(&key).unwrap();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "before").unwrap();
        let current = store.read(&key, &path).unwrap().unwrap();
        let mut record = Record {
            id: Uuid::new_v4(),
            key,
            path: path.clone(),
            action: Action::Save,
            timestamp: chrono::Utc::now().to_rfc3339(),
            before: Some(current.fingerprint()),
            after: None,
            phase: Phase::Prepared,
        };
        let transaction = store.transaction(&record).unwrap();
        fs::create_dir_all(&transaction.directory).unwrap();
        current
            .write(&transaction.directory.join("before"), false)
            .unwrap();
        fs::write(&transaction.stage, "after").unwrap();
        record.after = Some(
            store
                .read(&record.key, &transaction.stage)
                .unwrap()
                .unwrap()
                .fingerprint(),
        );
        store.write_record(&record).unwrap();
        fs::rename(&path, &transaction.old).unwrap();
        fs::write(&path, "external write").unwrap();
        let warnings = store.recover().unwrap();
        assert_eq!(warnings.len(), 1);
        assert_eq!(warnings[0].code, "recovery");
        assert_eq!(fs::read_to_string(&path).unwrap(), "external write");
        assert_eq!(fs::read_to_string(&transaction.old).unwrap(), "before");
        assert_eq!(fs::read_to_string(&transaction.stage).unwrap(), "after");
        assert!(store.history().unwrap().is_empty());
    }
}

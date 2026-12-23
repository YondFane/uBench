use super::{git_command, run};
use crate::files::{read_bytes, resolve};
use serde::Serialize;
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
};

const MAX_FILES: usize = 64;
const MAX_FILE: usize = 256 * 1024;
const MAX_TOTAL: usize = 4 * 1024 * 1024;

#[derive(Default, Serialize)]
pub(crate) struct Changes {
    files: Vec<Edit>,
    pub(crate) partial: bool,
}

#[derive(Serialize)]
struct Edit {
    path: String,
    patch: String,
    added: usize,
    removed: usize,
}

pub(crate) struct Baseline {
    head: Option<String>,
    prefix: String,
    dirty: BTreeMap<String, Option<Vec<u8>>>,
}

fn paths(dir: &str, prefix: &str) -> Option<BTreeSet<String>> {
    let bytes = run(
        dir,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--no-renames",
            "--untracked-files=all",
            "--",
            ".",
        ],
    )
    .ok()?;
    if bytes.len() > super::LIMIT {
        return None;
    }
    let mut paths = BTreeSet::new();
    for row in bytes.split(|&b| b == 0).filter(|r| !r.is_empty()) {
        let name = std::str::from_utf8(row.get(3..)?)
            .ok()?
            .strip_prefix(prefix)?;
        paths.insert(name.to_owned());
        if paths.len() > MAX_FILES {
            return None;
        }
    }
    Some(paths)
}

fn head(dir: &str) -> Option<String> {
    run(dir, &["rev-parse", "--verify", "HEAD"])
        .ok()
        .map(super::text)
}

fn content(dir: &str, path: &str) -> Option<Vec<u8>> {
    let original = Path::new(dir).join(path);
    if !original.try_exists().ok()? {
        return Some(Vec::new());
    }
    let (_, target) = resolve(dir, path).ok()?;
    if !target.is_file() || original.symlink_metadata().ok()?.file_type().is_symlink() {
        return None;
    }
    read_bytes(&target, MAX_FILE).ok()
}

impl Baseline {
    pub(crate) fn capture(dir: &str) -> Option<Self> {
        let raw = run(dir, &["rev-parse", "--show-prefix"]).ok()?;
        let prefix = String::from_utf8(raw)
            .ok()?
            .trim_end_matches('\n')
            .to_string();
        let head = head(dir);
        let mut dirty = BTreeMap::new();
        let mut remaining = MAX_TOTAL;
        for name in paths(dir, &prefix)? {
            let bytes = content(dir, &name).filter(|b| b.len() <= remaining);
            remaining -= bytes.as_ref().map_or(0, Vec::len);
            dirty.insert(name, bytes);
        }
        Some(Self {
            head,
            prefix,
            dirty,
        })
    }

    pub(crate) fn finish(self, dir: &str) -> Option<Changes> {
        // Compare to this turn's initial contents, including unstaged user edits.
        // 使用本轮开始前的文件内容作对照，包含用户尚未暂存的修改。
        if head(dir) != self.head {
            return None;
        }
        let mut names = paths(dir, &self.prefix)?;
        names.extend(self.dirty.keys().cloned());
        let mut changes = Changes::default();
        let mut budget = 128 * 1024;
        let temp = tempfile::tempdir().ok()?;
        let cwd = temp.path().to_str()?;
        for name in names {
            let old = match self.dirty.get(&name) {
                Some(value) => value.clone(),
                None => match &self.head {
                    None => Some(vec![]),
                    Some(commit) => {
                        let object = format!("{}:{}{}", commit, self.prefix, name);
                        match run(dir, &["ls-tree", "-z", commit, "--", &name]) {
                            Ok(row) if row.is_empty() => Some(vec![]),
                            Ok(row) if row.starts_with(b"100") => {
                                run(dir, &["cat-file", "blob", &object])
                                    .ok()
                                    .filter(|b| b.len() <= MAX_FILE)
                            }
                            _ => None,
                        }
                    }
                },
            };
            let (Some(before), Some(after)) = (old, content(dir, &name)) else {
                changes.partial = true;
                continue;
            };
            if before == after {
                continue;
            }
            if before.contains(&0) || after.contains(&0) {
                changes.partial = true;
                continue;
            }
            std::fs::write(temp.path().join("before"), before).ok()?;
            std::fs::write(temp.path().join("after"), after).ok()?;
            let result = git_command(
                cwd,
                &[
                    "diff",
                    "--no-index",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-color",
                    "--",
                    "before",
                    "after",
                ],
            )
            .output()
            .ok()?;
            if result.status.success() {
                continue;
            }
            let Ok(raw) = String::from_utf8(result.stdout) else {
                changes.partial = true;
                continue;
            };
            let Some(start) = raw.find("\n@@ ") else {
                changes.partial = true;
                continue;
            };
            let patch = &raw[start + 1..];
            if result.status.code() != Some(1)
                || patch.len() > budget
                || patch.lines().count() > 1600
            {
                changes.partial = true;
                continue;
            }
            budget -= patch.len();
            changes.files.push(Edit {
                path: name,
                added: patch.lines().filter(|s| s.starts_with('+')).count(),
                removed: patch.lines().filter(|s| s.starts_with('-')).count(),
                patch: patch.into(),
            });
        }
        Some(changes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn turn_diff_excludes_existing_edits_and_supports_untracked_and_deleted_files() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let dir = root.to_str().unwrap();
        run(dir, &["init", "-q"]).unwrap();
        std::fs::create_dir(root.join("sub")).unwrap();
        for name in ["sub/dirty.txt", "sub/remove", "outside"] {
            std::fs::write(root.join(name), "original\n").unwrap();
        }
        run(dir, &["add", "."]).unwrap();
        run(
            dir,
            &[
                "-c",
                "user.name=QA",
                "-c",
                "user.email=qa@example.com",
                "commit",
                "-qm",
                "base",
            ],
        )
        .unwrap();
        let sub = root.join("sub");
        let cwd = sub.to_str().unwrap();
        std::fs::write(sub.join("dirty.txt"), "user\n").unwrap();
        std::fs::write(sub.join("existing"), "mine").unwrap();
        let start = Baseline::capture(cwd).unwrap();
        std::fs::write(sub.join("dirty.txt"), "user\nagent\n").unwrap();
        std::fs::remove_file(sub.join("remove")).unwrap();
        std::fs::write(root.join("outside"), "not included").unwrap();
        std::fs::write(sub.join("新文件.txt"), "new\n").unwrap();
        let changes = start.finish(cwd).unwrap();
        assert!(!changes.partial);
        assert_eq!(changes.files.len(), 3);
        assert_eq!(changes.files[0].added, 1);
        assert_eq!(changes.files[0].removed, 0);
        assert!(!changes.files[0].patch.contains("original"));
        assert_eq!(changes.files[1].removed, 1);
        assert_eq!(changes.files[2].added, 1);
        assert!(run(dir, &["diff", "--cached"]).unwrap().is_empty());
    }
}

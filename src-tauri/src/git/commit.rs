use super::{
    git_command, revision, root, run, run_command_with_input, status, text, Change,
    BRANCH_OPERATION, LIMIT,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use tempfile::NamedTempFile;

const STALE: &str = "Git 变更已改变，请刷新后重新勾选。";
const BRANCH_CHANGED: &str = "当前分支或提交已改变，请刷新后重试。";
const INDEX_CHANGED: &str = "Git 暂存区或分支已改变，请在终端核对暂存区。";

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Version {
    Staged,
    Working,
}

#[derive(Clone, Debug, Deserialize)]
pub struct CommitSelection {
    change: Change,
    version: Version,
}

#[derive(Debug, Serialize)]
pub struct CommitResult {
    oid: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    index_error: Option<String>,
}

struct IndexLock(PathBuf);

impl IndexLock {
    fn acquire(index: &Path) -> Result<Self, String> {
        let mut name = index.as_os_str().to_os_string();
        name.push(".lock");
        let path = PathBuf::from(name);
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|error| {
                if error.kind() == io::ErrorKind::AlreadyExists {
                    "Git 暂存区正忙，请稍后重试。".into()
                } else {
                    error.to_string()
                }
            })?;
        Ok(Self(path))
    }
}

impl Drop for IndexLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

struct PendingIndex {
    branch: String,
    oid: String,
    original: Option<[u8; 32]>,
    replacement: NamedTempFile,
}

static PENDING: LazyLock<Mutex<BTreeMap<PathBuf, PendingIndex>>> =
    LazyLock::new(|| Mutex::new(BTreeMap::new()));

fn fingerprint(path: &Path) -> Result<Option<[u8; 32]>, String> {
    let mut file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 8192];
    loop {
        let size = file.read(&mut buffer).map_err(|error| error.to_string())?;
        if size == 0 {
            break;
        }
        hash.update(&buffer[..size]);
    }
    Ok(Some(hash.finalize().into()))
}

fn git_path(repository: &str, key: &str) -> Result<PathBuf, String> {
    Ok(PathBuf::from(text(run(
        repository,
        &["rev-parse", "--path-format=absolute", "--git-path", key],
    )?)))
}

fn checked_head(repository: &str) -> Result<(String, Option<String>), String> {
    let reference = run(repository, &["symbolic-ref", "--quiet", "HEAD"])
        .map(text)
        .map_err(|_| "请先切换到本地分支再提交。".to_string())?;
    if !reference.starts_with("refs/heads/") {
        return Err("请先切换到本地分支再提交。".into());
    }
    Ok((reference, revision(repository, "HEAD").ok()))
}

fn status_for_commit(repository: &str) -> Result<Vec<Change>, String> {
    for marker in [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-merge",
        "rebase-apply",
        "sequencer",
    ] {
        if git_path(repository, marker)?.exists() {
            return Err("Git 操作进行中，请在终端完成后再提交。".into());
        }
    }
    let output = run(
        repository,
        &["status", "--porcelain=v1", "-z", "--untracked-files=all"],
    )?;
    if output.len() > LIMIT {
        return Err("变更列表过大，请在终端中查看 git status。".into());
    }
    let changes = status(&output)?;
    if changes.iter().any(|change| {
        change.index == "U"
            || change.working == "U"
            || (change.index == change.working && matches!(change.index.as_str(), "A" | "D"))
    }) {
        return Err("请先解决 Git 冲突再提交。".into());
    }
    Ok(changes)
}

fn in_scope(path: &str, repository: &Path, directory: &Path) -> bool {
    !path.is_empty()
        && !path.ends_with('/')
        && Path::new(path).components().all(
            |part| matches!(part, Component::Normal(name) if !name.eq_ignore_ascii_case(".git")),
        )
        && repository.join(path).starts_with(directory)
}

struct SelectedPaths<'a> {
    staged: BTreeSet<&'a str>,
    working: BTreeSet<&'a str>,
    removed: BTreeSet<&'a str>,
    all: BTreeSet<&'a str>,
}

fn selected_paths<'a>(
    selections: &'a [CommitSelection],
    current: &[Change],
    repository: &Path,
    directory: &Path,
) -> Result<SelectedPaths<'a>, String> {
    let mut paths = SelectedPaths {
        staged: BTreeSet::new(),
        working: BTreeSet::new(),
        removed: BTreeSet::new(),
        all: BTreeSet::new(),
    };
    let changes: BTreeMap<_, _> = current
        .iter()
        .map(|change| (change.path.as_str(), change))
        .collect();
    for item in selections {
        let target = &item.change;
        if changes.get(target.path.as_str()).copied() != Some(target) {
            return Err(STALE.into());
        }
        let primary = target.path.as_str();
        if !in_scope(primary, repository, directory) || !paths.all.insert(primary) {
            return Err("提交路径必须位于所选目录内且各自唯一。".into());
        }
        let status = if item.version == Version::Staged {
            target.index.as_str()
        } else {
            target.working.as_str()
        };
        if status == " " || (item.version == Version::Staged && status == "?") {
            return Err(STALE.into());
        }

        if matches!(status, "R" | "C") || (item.version == Version::Working && target.index == "R")
        {
            let old = target.original.as_deref().ok_or(STALE)?;
            if !in_scope(old, repository, directory) {
                return Err("重命名或复制的两端必须位于所选目录内。".into());
            }
            if (status == "R" || target.index == "R") && !paths.all.insert(old) {
                return Err("提交路径必须位于所选目录内且各自唯一。".into());
            }
            if status == "R" || target.index == "R" {
                if item.version == Version::Staged {
                    paths.staged.insert(old);
                } else {
                    paths.removed.insert(old);
                }
            }
        }

        if item.version == Version::Staged {
            paths.staged.insert(primary);
        } else if status == "D" {
            paths.removed.insert(primary);
        } else {
            paths.working.insert(primary);
        }
    }
    Ok(paths)
}

fn with_index(
    repository: &str,
    index: &Path,
    arguments: &[&str],
    input: Option<Vec<u8>>,
) -> Result<Vec<u8>, String> {
    let mut cmd = git_command(repository, arguments);
    cmd.env("GIT_INDEX_FILE", index);
    run_command_with_input(cmd, input)
}

fn index_entries(
    repository: &str,
    index: &Path,
    paths: &BTreeSet<&str>,
) -> Result<Vec<u8>, String> {
    let mut entries = Vec::new();
    let mut arguments = vec!["ls-files", "--stage", "-z", "--"];
    let mut length = 0;
    for path in paths {
        if length + path.len() > 6000 && length != 0 {
            entries.extend(with_index(repository, index, &arguments, None)?);
            arguments.truncate(4);
            length = 0;
        }
        arguments.push(path);
        length += path.len() + 4;
    }
    if length != 0 {
        entries.extend(with_index(repository, index, &arguments, None)?);
    }
    if entries.len() > LIMIT {
        return Err("变更列表过大，请在终端中查看 git status。".into());
    }
    for record in entries
        .split(|byte| *byte == 0)
        .filter(|entry| !entry.is_empty())
    {
        let separator = record.iter().position(|byte| *byte == b'\t').ok_or(STALE)?;
        let header = &record[..separator];
        let path = &record[separator + 1..];
        if !header.ends_with(b" 0")
            || !paths.contains(std::str::from_utf8(path).map_err(|_| STALE)?)
        {
            return Err(STALE.into());
        }
    }
    Ok(entries)
}

fn update_index(
    repository: &str,
    index: &Path,
    paths: &BTreeSet<&str>,
    entries: Vec<u8>,
    oid_length: usize,
) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    let zero = "0".repeat(oid_length);
    let mut input = Vec::new();
    for path in paths {
        write!(input, "0 {zero}\t{path}\0").map_err(|error| error.to_string())?;
    }
    input.extend(entries);
    with_index(
        repository,
        index,
        &["update-index", "-z", "--index-info"],
        Some(input),
    )?;
    Ok(())
}

fn prepare_replacement(
    repository: &str,
    index: &Path,
    candidate: &Path,
    paths: &BTreeSet<&str>,
    oid_length: usize,
    exists: bool,
) -> Result<NamedTempFile, String> {
    let parent = index.parent().ok_or(INDEX_CHANGED)?;
    let scratch = tempfile::tempdir_in(parent).map_err(|error| error.to_string())?;
    let next = scratch.path().join("index");
    if exists {
        fs::copy(index, &next).map_err(|error| error.to_string())?;
    } else {
        with_index(repository, &next, &["read-tree", "--empty"], None)?;
    }
    let entries = index_entries(repository, candidate, paths)?;
    update_index(repository, &next, paths, entries, oid_length)?;
    let mut replacement = NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    let mut file = File::open(next).map_err(|error| error.to_string())?;
    if exists {
        let permissions = fs::metadata(index)
            .map_err(|error| error.to_string())?
            .permissions();
        replacement
            .as_file()
            .set_permissions(permissions)
            .map_err(|error| error.to_string())?;
    }
    io::copy(&mut file, &mut replacement).map_err(|error| error.to_string())?;
    replacement
        .as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    Ok(replacement)
}

fn commit(
    directory: &str,
    branch: &str,
    head: Option<&str>,
    choices: &[CommitSelection],
    message: &str,
) -> Result<CommitResult, String> {
    if choices.is_empty()
        || choices.len() > 2000
        || message.trim().is_empty()
        || message.len() > LIMIT
        || message.contains('\0')
    {
        return Err("请选择文件并填写有效的提交信息。".into());
    }
    let repository = root(directory)?;
    let canonical = Path::new(&repository)
        .canonicalize()
        .map_err(|error| error.to_string())?;
    let selected = Path::new(directory)
        .canonicalize()
        .map_err(|error| error.to_string())?;
    let index = git_path(&repository, "index")?;
    let _lock = IndexLock::acquire(&index)?;
    let expected = (format!("refs/heads/{branch}"), head.map(str::to_owned));
    if checked_head(&repository)? != expected {
        return Err(BRANCH_CHANGED.into());
    }
    let original = fingerprint(&index)?;
    {
        let mut pending = PENDING.lock().map_err(|error| error.to_string())?;
        if let Some(sync) = pending.get(&index) {
            if sync.branch == expected.0
                && expected.1.as_deref() == Some(&sync.oid)
                && sync.original == original
            {
                return Err("请先同步上次提交的暂存区。".into());
            }
            pending.remove(&index);
        }
    }
    let current = status_for_commit(&repository)?;
    let paths = selected_paths(choices, &current, &canonical, &selected)?;

    let common = text(run(
        &repository,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?);
    let scratch = tempfile::tempdir_in(index.parent().ok_or(INDEX_CHANGED)?)
        .map_err(|error| error.to_string())?;
    let git_dir = scratch.path();
    let candidate_index = git_dir.join("index");
    fs::create_dir(git_dir.join("refs")).map_err(|error| error.to_string())?;
    fs::write(
        git_dir.join("HEAD"),
        match head {
            Some(oid) => format!("{oid}\n"),
            None => "ref: refs/worktree/uterm-initial\n".to_owned(),
        },
    )
    .map_err(|error| error.to_string())?;
    let isolated = |arguments: &[&str], input: Option<Vec<u8>>| {
        let mut cmd = git_command(&repository, arguments);
        cmd.env("GIT_DIR", git_dir)
            .env("GIT_COMMON_DIR", &common)
            .env("GIT_WORK_TREE", &repository)
            .env("GIT_INDEX_FILE", &candidate_index);
        run_command_with_input(cmd, input)
    };

    // Keep the commit private until its tree and original branch are verified.
    // 校验提交树和原分支前，提交只存在于隔离的 Git 元数据中。
    let object_format = text(isolated(&["rev-parse", "--show-object-format"], None)?);
    let oid_length = if object_format == "sha256" { 64 } else { 40 };
    isolated(&["read-tree", head.unwrap_or("--empty")], None)?;
    let staged = index_entries(&repository, &index, &paths.staged)?;
    update_index(
        &repository,
        &candidate_index,
        &paths.staged.union(&paths.removed).copied().collect(),
        staged,
        oid_length,
    )?;
    if !paths.working.is_empty() {
        let mut input = Vec::new();
        for path in &paths.working {
            let metadata =
                fs::symlink_metadata(canonical.join(path)).map_err(|error| error.to_string())?;
            if !metadata.is_file() && !metadata.file_type().is_symlink() {
                return Err("请在终端提交子模块或嵌套仓库。".into());
            }
            write!(input, "{path}\0").map_err(|error| error.to_string())?;
        }
        isolated(
            &["add", "--pathspec-from-file=-", "--pathspec-file-nul"],
            Some(input),
        )?;
    }
    let changed = isolated(
        &["diff", "--cached", "--no-renames", "--name-only", "-z"],
        None,
    )?;
    if changed.len() > LIMIT {
        return Err(STALE.into());
    }
    let changed: BTreeSet<_> = changed
        .split(|byte| *byte == 0)
        .filter(|path| !path.is_empty())
        .map(|path| std::str::from_utf8(path).map_err(|_| STALE))
        .collect::<Result<_, _>>()?;
    if choices
        .iter()
        .any(|choice| !changed.contains(choice.change.path.as_str()))
    {
        return Err("部分勾选的版本没有可提交的内容，请取消勾选后重试。".into());
    }
    if !changed.is_subset(&paths.all) {
        return Err(STALE.into());
    }
    let tree = text(isolated(&["write-tree"], None)?);
    let replacement = prepare_replacement(
        &repository,
        &index,
        &candidate_index,
        &paths.all,
        oid_length,
        original.is_some(),
    )?;
    isolated(&["commit", "--file=-"], Some(message.as_bytes().to_vec())).map_err(|error| {
        if error.is_empty() {
            "Git 提交失败，请检查仓库配置或提交钩子。".into()
        } else {
            error
        }
    })?;
    let oid = text(isolated(&["rev-parse", "--verify", "HEAD"], None)?);
    let written_tree = text(isolated(&["rev-parse", "--verify", "HEAD^{tree}"], None)?);
    let parent = text(isolated(&["show", "-s", "--format=%P", &oid], None)?);
    if written_tree != tree || parent != head.unwrap_or_default() {
        return Err("提交钩子更改了勾选的内容，请检查文件后重试。".into());
    }
    if checked_head(&repository)? != expected {
        return Err(BRANCH_CHANGED.into());
    }
    if fingerprint(&index)? != original {
        return Err(INDEX_CHANGED.into());
    }
    selected_paths(
        choices,
        &status_for_commit(&repository)?,
        &canonical,
        &selected,
    )?;
    let subject = text(isolated(&["show", "-s", "--format=%s", &oid], None)?);
    let zero = "0".repeat(oid_length);
    let update = run(
        &repository,
        &[
            "update-ref",
            "-m",
            &format!("commit: {subject}"),
            &expected.0,
            &oid,
            head.unwrap_or(&zero),
        ],
    );
    if let Err(error) = update {
        if revision(&repository, &expected.0).ok().as_deref() != Some(oid.as_str()) {
            return Err(error);
        }
    }

    // The commit already exists if replacing the index fails. Retry only the index write.
    // 替换索引失败时提交已存在，重试只会写入索引。
    let published = (expected.0.clone(), Some(oid.clone()));
    let index_write = if checked_head(&repository).ok().as_ref() == Some(&published)
        && fingerprint(&index).ok() == Some(original)
    {
        replacement
            .persist(&index)
            .map(|_| ())
            .map_err(|error| (error.error.to_string(), error.file))
    } else {
        Err((INDEX_CHANGED.into(), replacement))
    };
    let index_error = index_write.err().map(|(message, replacement)| {
        PENDING
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .insert(
                index,
                PendingIndex {
                    branch: expected.0,
                    oid: oid.clone(),
                    original,
                    replacement,
                },
            );
        message
    });
    Ok(CommitResult { oid, index_error })
}

fn sync_index(directory: &str, oid: &str) -> Result<(), String> {
    let repository = root(directory)?;
    let index = git_path(&repository, "index")?;
    let _lock = IndexLock::acquire(&index)?;
    let mut pending = PENDING.lock().map_err(|error| error.to_string())?;
    let sync = pending
        .get(&index)
        .filter(|sync| sync.oid == oid)
        .ok_or("没有待同步的 Git 暂存区。")?;
    if checked_head(&repository)? != (sync.branch.clone(), Some(oid.to_owned()))
        || fingerprint(&index)? != sync.original
    {
        return Err(INDEX_CHANGED.into());
    }
    let mut sync = pending.remove(&index).ok_or("没有待同步的 Git 暂存区。")?;
    if let Err(error) = sync.replacement.persist(&index) {
        let message = error.error.to_string();
        sync.replacement = error.file;
        pending.insert(index, sync);
        return Err(message);
    }
    Ok(())
}

#[tauri::command]
pub async fn git_commit_selected(
    directory: String,
    branch: String,
    head: Option<String>,
    choices: Vec<CommitSelection>,
    message: String,
) -> Result<CommitResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BRANCH_OPERATION.lock().map_err(|error| error.to_string())?;
        commit(&directory, &branch, head.as_deref(), &choices, &message)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn git_sync_commit_index(directory: String, oid: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BRANCH_OPERATION.lock().map_err(|error| error.to_string())?;
        sync_index(&directory, &oid)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(files: &[&str]) -> tempfile::TempDir {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().to_str().unwrap();
        run(path, &["init", "-b", "main"]).unwrap();
        run(path, &["config", "user.name", "QA"]).unwrap();
        run(path, &["config", "user.email", "qa@example.test"]).unwrap();
        run(path, &["config", "commit.gpgSign", "false"]).unwrap();
        for name in files {
            fs::write(temp.path().join(name), "base\n").unwrap();
        }
        if !files.is_empty() {
            run(path, &["add", "--", "."]).unwrap();
            run(path, &["commit", "-m", "base"]).unwrap();
        }
        temp
    }

    fn choose(directory: &str, paths: &[(&str, Version)]) -> Vec<CommitSelection> {
        let current = status_for_commit(directory).unwrap();
        paths
            .iter()
            .map(|(path, version)| CommitSelection {
                change: current
                    .iter()
                    .find(|change| change.path == *path)
                    .unwrap()
                    .clone(),
                version: *version,
            })
            .collect()
    }

    #[test]
    fn selected_sources_preserve_other_index_entries_and_working_edits() {
        let temp = fixture(&[
            "staged.txt",
            "working.txt",
            "keep.txt",
            "delete.txt",
            "old.txt",
        ]);
        let path = temp.path().to_str().unwrap();
        let base = revision(path, "HEAD").unwrap();
        for file in ["staged.txt", "working.txt", "keep.txt"] {
            fs::write(temp.path().join(file), "indexed\n").unwrap();
            run(path, &["add", "--", file]).unwrap();
        }
        for file in ["staged.txt", "working.txt"] {
            fs::write(temp.path().join(file), "disk\n").unwrap();
        }
        fs::remove_file(temp.path().join("delete.txt")).unwrap();
        run(path, &["mv", "old.txt", "renamed.txt"]).unwrap();
        fs::write(temp.path().join("--中文 文件.txt"), "new\n").unwrap();
        let choices = choose(
            path,
            &[
                ("staged.txt", Version::Staged),
                ("working.txt", Version::Working),
                ("delete.txt", Version::Working),
                ("renamed.txt", Version::Staged),
                ("--中文 文件.txt", Version::Working),
            ],
        );
        let result = commit(path, "main", Some(&base), &choices, "select files\n\nbody").unwrap();
        assert!(result.index_error.is_none());
        assert_eq!(revision(path, "HEAD").unwrap(), result.oid);
        assert_eq!(
            text(run(path, &["show", "HEAD:staged.txt"]).unwrap()),
            "indexed"
        );
        assert_eq!(
            text(run(path, &["show", "HEAD:working.txt"]).unwrap()),
            "disk"
        );
        assert_eq!(text(run(path, &["show", "HEAD:keep.txt"]).unwrap()), "base");
        assert_eq!(text(run(path, &["show", ":keep.txt"]).unwrap()), "indexed");
        assert_eq!(
            text(run(path, &["show", "HEAD:--中文 文件.txt"]).unwrap()),
            "new"
        );
        assert!(run(path, &["show", "HEAD:delete.txt"]).is_err());
        assert!(run(path, &["show", "HEAD:old.txt"]).is_err());
        assert_eq!(
            text(run(path, &["show", "HEAD:renamed.txt"]).unwrap()),
            "base"
        );
        assert_eq!(
            text(run(path, &["show", "-s", "--format=%B", "HEAD"]).unwrap()),
            "select files\n\nbody"
        );
        let remaining = status_for_commit(path).unwrap();
        assert_eq!(
            remaining
                .iter()
                .map(|change| (&*change.path, &*change.index, &*change.working))
                .collect::<Vec<_>>(),
            vec![("keep.txt", "M", " "), ("staged.txt", " ", "M")]
        );
    }

    #[test]
    fn initial_commit_ignores_unselected_staged_files() {
        let temp = fixture(&[]);
        let path = temp.path().to_str().unwrap();
        fs::write(temp.path().join("add.txt"), "first\n").unwrap();
        fs::write(temp.path().join("later.txt"), "later\n").unwrap();
        run(path, &["add", "--", "later.txt"]).unwrap();
        let choices = choose(path, &[("add.txt", Version::Working)]);
        let result = commit(path, "main", None, &choices, "initial").unwrap();
        assert!(result.index_error.is_none());
        assert_eq!(
            text(run(path, &["ls-tree", "--name-only", "HEAD"]).unwrap()),
            "add.txt"
        );
        assert_eq!(
            text(run(path, &["diff", "--cached", "--name-only"]).unwrap()),
            "later.txt"
        );
    }

    #[test]
    fn scoped_commit_rejects_outside_paths_and_stale_references() {
        let temp = fixture(&["outside.txt"]);
        let path = temp.path().to_str().unwrap();
        let base = revision(path, "HEAD").unwrap();
        fs::create_dir(temp.path().join("project")).unwrap();
        fs::write(temp.path().join("outside.txt"), "changed\n").unwrap();
        fs::write(temp.path().join("project/inside.txt"), "new\n").unwrap();
        let inside = choose(path, &[("project/inside.txt", Version::Working)]);
        let outside = choose(path, &[("outside.txt", Version::Working)]);
        let directory = temp.path().join("project");
        let directory = directory.to_str().unwrap();
        assert!(commit(directory, "other", Some(&base), &inside, "stale").is_err());
        assert!(commit(directory, "main", Some(&base), &outside, "outside").is_err());
        let index = git_path(path, "index").unwrap();
        let lock = IndexLock::acquire(&index).unwrap();
        assert!(commit(directory, "main", Some(&base), &inside, "busy").is_err());
        drop(lock);
        let result = commit(directory, "main", Some(&base), &inside, "inside").unwrap();
        assert!(result.index_error.is_none());
        assert_eq!(
            text(run(path, &["diff", "HEAD^", "--name-only", "HEAD"]).unwrap()),
            "project/inside.txt"
        );
        assert_eq!(
            text(run(path, &["show", "HEAD:outside.txt"]).unwrap()),
            "base"
        );
    }

    #[cfg(unix)]
    #[test]
    fn hooks_can_reject_but_cannot_expand_commit_selection() {
        use std::os::unix::fs::PermissionsExt;

        let temp = fixture(&["chosen.txt", "outside.txt"]);
        let path = temp.path().to_str().unwrap();
        let base = revision(path, "HEAD").unwrap();
        fs::write(temp.path().join("chosen.txt"), "chosen\n").unwrap();
        fs::write(temp.path().join("outside.txt"), "outside\n").unwrap();
        let choices = choose(path, &[("chosen.txt", Version::Working)]);
        let hook = temp.path().join(".git/hooks/pre-commit");
        let index = git_path(path, "index").unwrap();
        let original = fingerprint(&index).unwrap();
        fs::write(&hook, "#!/bin/sh\necho rejected >&2\nexit 1\n").unwrap();
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(commit(path, "main", Some(&base), &choices, "try")
            .unwrap_err()
            .contains("rejected"));
        fs::write(&hook, "#!/bin/sh\ngit add -- outside.txt\n").unwrap();
        assert_eq!(
            commit(path, "main", Some(&base), &choices, "try").unwrap_err(),
            "提交钩子更改了勾选的内容，请检查文件后重试。"
        );
        assert_eq!(revision(path, "HEAD").unwrap(), base);
        assert_eq!(fingerprint(&index).unwrap(), original);
    }

    #[test]
    fn linked_worktree_commit_preserves_other_worktree_and_in_progress_operations() {
        let temp = fixture(&["edit.txt"]);
        let linked = tempfile::tempdir().unwrap();
        let path = temp.path().to_str().unwrap();
        let target = linked.path().to_str().unwrap();
        let base = revision(path, "HEAD").unwrap();
        run(path, &["worktree", "add", "-b", "topic", target]).unwrap();
        fs::write(
            linked.path().join("edit.txt"),
            "worktree
",
        )
        .unwrap();
        let choices = choose(target, &[("edit.txt", Version::Working)]);
        let marker = git_path(target, "MERGE_HEAD").unwrap();
        fs::write(
            &marker,
            format!(
                "{base}
"
            ),
        )
        .unwrap();
        assert!(commit(target, "topic", Some(&base), &choices, "busy").is_err());
        assert_eq!(revision(target, "HEAD").unwrap(), base);
        fs::remove_file(marker).unwrap();
        let result = commit(target, "topic", Some(&base), &choices, "linked").unwrap();
        assert!(result.index_error.is_none());
        assert_eq!(revision(target, "HEAD").unwrap(), result.oid);
        assert_eq!(revision(path, "HEAD").unwrap(), base);
        assert_eq!(text(run(path, &["show", "HEAD:edit.txt"]).unwrap()), "base");
        assert_eq!(
            text(run(target, &["show", "HEAD:edit.txt"]).unwrap()),
            "worktree"
        );
    }

    #[test]
    fn working_version_identical_to_head_does_not_discard_staged_content() {
        let temp = fixture(&["mixed.txt", "other.txt"]);
        let path = temp.path().to_str().unwrap();
        let base = revision(path, "HEAD").unwrap();
        fs::write(
            temp.path().join("mixed.txt"),
            "staged
",
        )
        .unwrap();
        run(path, &["add", "--", "mixed.txt"]).unwrap();
        fs::write(
            temp.path().join("mixed.txt"),
            "base
",
        )
        .unwrap();
        fs::write(
            temp.path().join("other.txt"),
            "other
",
        )
        .unwrap();
        let choices = choose(
            path,
            &[
                ("mixed.txt", Version::Working),
                ("other.txt", Version::Working),
            ],
        );
        assert!(commit(path, "main", Some(&base), &choices, "choose").is_err());
        assert_eq!(revision(path, "HEAD").unwrap(), base);
        assert_eq!(text(run(path, &["show", ":mixed.txt"]).unwrap()), "staged");
    }

    #[test]
    fn index_sync_requires_unchanged_index_and_head() {
        let temp = fixture(&["chosen.txt", "other.txt"]);
        let path = temp.path().to_str().unwrap();
        let oid = revision(path, "HEAD").unwrap();
        let index = git_path(path, "index").unwrap();
        let original = fingerprint(&index).unwrap();
        let mut replacement = NamedTempFile::new_in(index.parent().unwrap()).unwrap();
        io::copy(&mut File::open(&index).unwrap(), &mut replacement).unwrap();
        PENDING.lock().unwrap().insert(
            index.clone(),
            PendingIndex {
                branch: "refs/heads/main".into(),
                oid: oid.clone(),
                original,
                replacement,
            },
        );
        let lock = IndexLock::acquire(&index).unwrap();
        assert!(sync_index(path, &oid).is_err());
        drop(lock);
        assert!(sync_index(path, &oid).is_ok());
        assert_eq!(fingerprint(&index).unwrap(), original);
        assert!(sync_index(path, &oid).is_err());
    }
}

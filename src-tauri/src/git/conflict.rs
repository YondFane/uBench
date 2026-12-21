use super::{
    commit::{fingerprint, git_path, in_scope, update_index, IndexLock},
    git_command, revision, root, run, run_command, run_command_with_input, status, text,
    BRANCH_OPERATION, LIMIT,
};
use crate::files::{read_bytes, unsafe_copy_entry, WRITES};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

const STALE: &str = "GIT_CONFLICT_STALE";
const UNSUPPORTED: &str = "GIT_CONFLICT_UNSUPPORTED";
const OUTSIDE: &str = "GIT_CONFLICT_OUTSIDE";
const BINARY: &str = "GIT_CONFLICT_BINARY";
const BUSY: &str = "GIT_CONFLICT_BUSY";
const LIMIT_MESSAGE: &str = "GIT_CONFLICT_LIMIT";
const MERGE_BLOCKED: &str = "GIT_MERGE_BLOCKED";

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ConflictList {
    root: String,
    branch: String,
    head: String,
    merge: Option<String>,
    cherry_pick: bool,
    message: String,
    token: String,
    conflicts: Vec<String>,
    outside: usize,
    staged: Vec<String>,
    marker_paths: Vec<String>,
    review_paths: Vec<String>,
    marker_error: Option<String>,
    blocked: Option<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFile {
    path: String,
    marker_size: usize,
    token: String,
    base: Option<String>,
    ours: Option<String>,
    theirs: Option<String>,
    working: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Resolution {
    path: String,
    token: String,
    result: Option<String>,
    delete: bool,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Finish {
    Continue,
    Abort,
}

struct Checkout {
    repo: String,
    root: PathBuf,
    folder: PathBuf,
    head: String,
    branch: String,
    git: PathBuf,
    merge: Option<String>,
    cherry_pick: bool,
}
fn io(e: std::io::Error) -> String {
    e.to_string()
}
fn marker(path: &Path) -> Result<Option<Vec<u8>>, String> {
    match path.symlink_metadata() {
        Ok(meta) if meta.is_file() && !unsafe_copy_entry(&meta) => {
            read_bytes(path, LIMIT).map(Some)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        _ => Err(UNSUPPORTED.into()),
    }
}
fn hash_item(hash: &mut Sha256, item: &[u8]) {
    hash.update((item.len() as u64).to_le_bytes());
    hash.update(item);
}
impl Checkout {
    fn load(directory: &str) -> Result<Self, String> {
        let repo = root(directory)?;
        let root = Path::new(&repo).canonicalize().map_err(io)?;
        let folder = Path::new(directory).canonicalize().map_err(io)?;
        if !folder.starts_with(&root) {
            return Err(OUTSIDE.into());
        }
        let head = revision(&repo, "HEAD")?;
        let branch = text(run(&repo, &["branch", "--show-current"])?);
        let git = git_path(&repo, "MERGE_HEAD")?
            .parent()
            .ok_or(UNSUPPORTED)?
            .to_owned();
        let merge = marker(&git.join("MERGE_HEAD"))?.map(text);
        let cherry_pick =
            merge.is_none() && git.join("CHERRY_PICK_HEAD").try_exists().map_err(io)?;
        let merge = if cherry_pick {
            marker(&git.join("CHERRY_PICK_HEAD"))?.map(text)
        } else {
            merge
        };
        Ok(Self {
            repo,
            root,
            folder,
            head,
            branch,
            git,
            merge,
            cherry_pick,
        })
    }
    fn identity(&self) -> Result<Sha256, String> {
        let mut hash = Sha256::new();
        for field in [&self.repo, &self.head, &self.branch] {
            hash_item(&mut hash, field.as_bytes());
        }
        for name in [
            "MERGE_HEAD",
            "CHERRY_PICK_HEAD",
            "REVERT_HEAD",
            "REBASE_HEAD",
        ] {
            if let Some(value) = marker(&self.git.join(name))? {
                hash_item(&mut hash, name.as_bytes());
                hash_item(&mut hash, &value);
            }
        }
        Ok(hash)
    }
    fn target(&self, name: &str) -> Result<PathBuf, String> {
        if !in_scope(name, &self.root, &self.folder)
            || name.contains(['\r', '\n', '\0'])
            || name.split('/').any(|p| matches!(p, "" | "." | ".."))
        {
            return Err(OUTSIDE.into());
        }
        #[cfg(windows)]
        if name.contains(['\\', ':']) {
            return Err(OUTSIDE.into());
        }
        let mut path = self.root.clone();
        let mut parts = Path::new(name).components().peekable();
        while let Some(part) = parts.next() {
            path.push(part);
            match path.symlink_metadata() {
                Ok(value)
                    if !unsafe_copy_entry(&value) && value.is_dir() == parts.peek().is_some() => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound && parts.peek().is_none() => {}
                _ => return Err(UNSUPPORTED.into()),
            }
        }
        Ok(path)
    }
}

fn list(directory: &str) -> Result<ConflictList, String> {
    let repo = Checkout::load(directory)?;
    let mut hash = repo.identity()?;
    let mut blocked = None;
    if repo.merge.is_some() {
        if repo.folder != repo.root {
            blocked = Some(OUTSIDE.into());
        }
        if repo.merge.as_ref().is_some_and(|m| {
            m.len() != repo.head.len() || !m.bytes().all(|b| b.is_ascii_hexdigit())
        }) || (!repo.cherry_pick && repo.git.join("CHERRY_PICK_HEAD").exists())
            || [
                "MERGE_AUTOSTASH",
                "REVERT_HEAD",
                "rebase-apply",
                "rebase-merge",
                "sequencer",
            ]
            .iter()
            .any(|name| repo.git.join(name).exists())
        {
            blocked = Some(MERGE_BLOCKED.into());
        }
    }
    let message = if repo.merge.is_some() {
        let bytes = marker(&repo.git.join("MERGE_MSG"))?.unwrap_or_default();
        hash_item(&mut hash, &bytes);
        String::from_utf8_lossy(&bytes)
            .lines()
            .next()
            .unwrap_or("")
            .chars()
            .take(512)
            .collect()
    } else {
        String::new()
    };
    let data = run(
        &repo.repo,
        &["status", "--porcelain=v1", "-z", "--untracked-files=no"],
    )?;
    if data.len() > LIMIT {
        return Err(LIMIT_MESSAGE.into());
    }
    hash_item(&mut hash, &data);
    let changes = status(&data)?;
    if changes.len() > 2000 {
        return Err(LIMIT_MESSAGE.into());
    }
    let mut conflicts = Vec::new();
    let mut staged = Vec::new();
    let mut outside = 0;
    let mut budget = 16 * 1024 * 1024;
    for change in changes {
        let conflict = change.index == "U"
            || change.working == "U"
            || (change.index == change.working && matches!(change.index.as_str(), "A" | "D"));
        if !in_scope(&change.path, &repo.root, &repo.folder)
            || change
                .original
                .as_ref()
                .is_some_and(|path| !in_scope(path, &repo.root, &repo.folder))
        {
            if repo.merge.is_some() {
                blocked = Some(OUTSIDE.into());
            }
            if conflict {
                outside += 1;
            }
            continue;
        }
        if conflict {
            conflicts.push(change.path.clone());
        } else {
            if change.working != " " {
                blocked = Some("GIT_MERGE_DIRTY".into());
            }
            if change.index != " " {
                staged.push(match &change.original {
                    Some(original) => format!("{original} → {}", change.path),
                    None => change.path.clone(),
                });
            }
        }
        if blocked.is_some() || repo.merge.is_none() {
            continue;
        }
        match repo.target(&change.path).and_then(|path| marker(&path)) {
            Ok(Some(bytes)) if bytes.len() <= budget => {
                budget -= bytes.len();
                hash.update([1]);
                hash_item(&mut hash, &bytes);
            }
            Ok(None) => hash.update([0]),
            _ => blocked = Some(MERGE_BLOCKED.into()),
        }
    }
    let index = git_path(&repo.repo, "index")?;
    let original = fingerprint(&index)?;
    let mut marker_paths = Vec::new();
    let mut review_paths = Vec::new();
    let mut marker_error = None;
    if repo.merge.is_some() && blocked.is_none() && conflicts.is_empty() && !staged.is_empty() {
        match staged_markers(&repo.repo) {
            Ok(paths) => (marker_paths, review_paths) = paths,
            Err(reason) => marker_error = Some(reason),
        }
        if fingerprint(&index)? != original {
            return Err(STALE.into());
        }
    }
    if let Some(value) = original {
        hash_item(&mut hash, &value);
    }
    Ok(ConflictList {
        root: repo.repo,
        branch: repo.branch,
        head: repo.head,
        merge: repo.merge,
        cherry_pick: repo.cherry_pick,
        message,
        token: format!("{:x}", hash.finalize()),
        conflicts,
        staged,
        marker_paths,
        review_paths,
        marker_error,
        outside,
        blocked,
    })
}

fn plain(bytes: Vec<u8>) -> Result<String, String> {
    if bytes.len() > LIMIT || bytes.contains(&0) {
        return Err(BINARY.into());
    }
    String::from_utf8(bytes).map_err(|_| BINARY.into())
}
fn inspect(repo: &Checkout, path: &str) -> Result<(ConflictFile, String), String> {
    let target = repo.target(path)?;
    let entries = run(&repo.repo, &["ls-files", "--unmerged", "-z", "--", path])?;
    if entries.is_empty() || entries.len() > LIMIT {
        return Err(STALE.into());
    }
    let mut mode = None;
    let mut stages = [None, None, None];
    for line in std::str::from_utf8(&entries)
        .map_err(|_| UNSUPPORTED)?
        .split_terminator('\0')
    {
        let (header, name) = line.split_once('\t').ok_or(UNSUPPORTED)?;
        let fields: Vec<_> = header.split(' ').collect();
        let [kind, oid, number] = fields.as_slice() else {
            return Err(UNSUPPORTED.into());
        };
        if name != path
            || !matches!(*kind, "100644" | "100755")
            || oid.len() != repo.head.len()
            || !oid.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err(UNSUPPORTED.into());
        }
        let index = match *number {
            "1" => 0,
            "2" => 1,
            "3" => 2,
            _ => return Err(UNSUPPORTED.into()),
        };
        if index != 0 && mode.replace(*kind).is_some_and(|old| old != *kind) {
            return Err(UNSUPPORTED.into());
        }
        stages[index] = Some(plain(run(&repo.repo, &["cat-file", "blob", oid])?)?);
    }
    let [base, ours, theirs] = stages;
    if base.is_none() && (ours.is_none() || theirs.is_none()) {
        return Err(UNSUPPORTED.into());
    }
    let mode = mode.ok_or(UNSUPPORTED)?.to_owned();
    let working = marker(&target)
        .map_err(|_| BINARY)?
        .map(plain)
        .transpose()?;
    // Git may use shorter conflict markers for this path. Check them again before staging.
    // Git 可以为此路径设置更短的冲突标记，暂存前需再次核对。
    let attribute = run(
        &repo.repo,
        &["check-attr", "-z", "conflict-marker-size", "--", path],
    )?;
    let marker_size = std::str::from_utf8(&attribute)
        .map_err(|_| UNSUPPORTED)?
        .split_terminator('\0')
        .nth(2)
        .map(marker_width)
        .unwrap_or(7);
    let mut hash = repo.identity()?;
    hash_item(&mut hash, &attribute);
    hash_item(&mut hash, &entries);
    hash_item(&mut hash, &[u8::from(working.is_some())]);
    hash_item(&mut hash, working.as_deref().unwrap_or_default().as_bytes());
    Ok((
        ConflictFile {
            path: path.into(),
            marker_size,
            base,
            ours,
            theirs,
            working,
            token: format!("{:x}", hash.finalize()),
        },
        mode,
    ))
}

fn marker_width(value: &str) -> usize {
    value.parse().ok().filter(|size| *size > 0).unwrap_or(7)
}
fn marker_line(line: &str, width: usize) -> bool {
    let line = line.trim_start_matches('\u{feff}');
    let Some(c @ (b'<' | b'>' | b'|')) = line.bytes().next() else {
        return false;
    };
    let n = line.bytes().take_while(|b| *b == c).count();
    n >= width.min(7) && (line.len() == n || line[n..].starts_with([' ', '\t']))
}
fn divider(line: &str, width: usize) -> bool {
    let line = line.trim_start_matches('\u{feff}').trim_end();
    (line.len() == width || line.len() == 7) && line.bytes().all(|c| c == b'=')
}
fn allows_headings(path: &str) -> bool {
    matches!(
        Path::new(path)
            .extension()
            .and_then(|ext| ext.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some("md" | "markdown" | "mdx" | "rst" | "adoc" | "txt")
    )
}
fn has_marker(text: &str, file: &ConflictFile) -> bool {
    if text.lines().any(|line| marker_line(line, file.marker_size)) {
        return true;
    }
    // A divider alone is ambiguous. Preserve existing separators and document headings.
    // 独立分隔线可能是正文，应保留已有分隔线和文档标题。
    let count = |s: &str| {
        s.lines()
            .filter(|line| divider(line, file.marker_size))
            .count()
    };
    !allows_headings(&file.path)
        && count(text)
            > [&file.ours, &file.theirs, &file.base]
                .into_iter()
                .filter_map(|s| s.as_deref())
                .map(count)
                .max()
                .unwrap_or(0)
}

fn staged_markers(repo: &str) -> Result<(Vec<String>, Vec<String>), String> {
    // External staging removes unmerged entries. Inspect added lines from the actual index.
    // 外部暂存会清除未合并记录，需检查真实暂存区中的新增行。
    let diff = run(
        repo,
        &[
            "diff",
            "--cached",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--no-color",
            "--output-indicator-new=+",
            "--output-indicator-old=-",
            "--output-indicator-context= ",
            "--text",
            "--diff-filter=AMT",
            "--raw",
            "-z",
            "--patch",
            "-U0",
            "-G^(\u{feff})?[<=>|]+([[:space:]]|$)",
            "--",
        ],
    )?;
    if diff.is_empty() {
        return Ok((Vec::new(), Vec::new()));
    }
    if diff.len() > LIMIT {
        return Err(LIMIT_MESSAGE.into());
    }
    // With --raw -z the paths precede the patches in the same order, without quoting.
    // --raw -z 在补丁前按相同顺序输出原始路径，不需要解析路径引号。
    let split = diff
        .windows(2)
        .position(|w| w == [0, 0])
        .ok_or(MERGE_BLOCKED)?;
    let raw = std::str::from_utf8(&diff[..split]).map_err(|_| MERGE_BLOCKED)?;
    let paths: Vec<_> = raw.split('\0').skip(1).step_by(2).collect();
    let attributes = run_command_with_input(
        git_command(
            repo,
            &[
                "check-attr",
                "--cached",
                "-z",
                "--stdin",
                "conflict-marker-size",
            ],
        ),
        Some(format!("{}\0", paths.join("\0")).into_bytes()),
    )?;
    let mut fields = std::str::from_utf8(&attributes)
        .map_err(|_| MERGE_BLOCKED)?
        .split_terminator('\0');
    let mut paths = paths.into_iter();
    let mut found = Vec::new();
    let mut review: Vec<String> = Vec::new();
    let mut current = None;
    for line in String::from_utf8_lossy(&diff[split + 2..]).lines() {
        if line.starts_with("diff --git ") {
            let path = paths.next().ok_or(MERGE_BLOCKED)?;
            if fields.next() != Some(path) || fields.next() != Some("conflict-marker-size") {
                return Err(MERGE_BLOCKED.into());
            }
            let width = marker_width(fields.next().ok_or(MERGE_BLOCKED)?);
            current = Some((path, width, allows_headings(path)));
        } else if let (Some((path, width, headings)), Some(added)) =
            (current, line.strip_prefix('+'))
        {
            if marker_line(added, width) || (!headings && divider(added, width)) {
                found.push(path.to_owned());
                if review.last().is_some_and(|previous| previous == path) {
                    review.pop();
                }
                current = None;
            } else if headings
                && divider(added, width)
                && review.last().is_none_or(|previous| previous != path)
            {
                review.push(path.to_owned());
            }
        }
    }
    if paths.next().is_some() {
        return Err(MERGE_BLOCKED.into());
    }
    Ok((found, review))
}

fn replacement(target: &Path, content: &str, mode: &str) -> Result<NamedTempFile, String> {
    let mut next = NamedTempFile::new_in(target.parent().ok_or(OUTSIDE)?).map_err(io)?;
    next.write_all(content.as_bytes()).map_err(io)?;
    if target.exists() {
        let permissions = target.metadata().map_err(io)?.permissions();
        if permissions.readonly() {
            return Err("GIT_CONFLICT_READONLY".into());
        }
        next.as_file().set_permissions(permissions).map_err(io)?;
    }
    #[cfg(unix)]
    if !target.exists() {
        use std::os::unix::fs::PermissionsExt;
        next.as_file()
            .set_permissions(fs::Permissions::from_mode(if mode == "100755" {
                0o755
            } else {
                0o644
            }))
            .map_err(io)?;
    }
    #[cfg(not(unix))]
    let _ = mode;
    next.as_file().sync_all().map_err(io)?;
    Ok(next)
}

fn resolve(directory: &str, resolution: Resolution) -> Result<(), String> {
    let _writers = WRITES.lock().map_err(|_| BUSY)?;
    let repo = Checkout::load(directory)?;
    let path = &resolution.path;
    let index = git_path(&repo.repo, "index")?;
    let _lock = IndexLock::acquire(&index)?;
    let original = fingerprint(&index)?;
    let identity = repo.identity()?.finalize();
    let (file, mode) = inspect(&repo, path)?;
    if file.token != resolution.token {
        return Err(STALE.into());
    }
    if resolution.delete != resolution.result.is_none()
        || resolution.delete && file.ours.is_some() && file.theirs.is_some()
    {
        return Err(UNSUPPORTED.into());
    }
    // Build a new index first, leaving every other path (including other conflicts) untouched.
    // 先构建新的暂存区，保持其他路径（包括未解决的冲突）不变。
    let mut entries = Vec::new();
    if let Some(result) = &resolution.result {
        if result.len() > LIMIT || result.contains('\0') {
            return Err(BINARY.into());
        }
        if has_marker(result, &file) {
            return Err("GIT_CONFLICT_MARKERS".into());
        }
        let oid = text(run_command_with_input(
            git_command(
                &repo.repo,
                &["hash-object", "-w", &format!("--path={path}"), "--stdin"],
            ),
            Some(result.as_bytes().to_vec()),
        )?);
        if oid.len() != repo.head.len() || !oid.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err(STALE.into());
        }
        write!(&mut entries, "{mode} {oid} 0\t{path}\0").map_err(io)?;
    }
    let next = NamedTempFile::new_in(index.parent().ok_or(OUTSIDE)?).map_err(io)?;
    fs::copy(&index, next.path()).map_err(io)?;
    update_index(
        &repo.repo,
        next.path(),
        &BTreeSet::from([path.as_str()]),
        entries,
        repo.head.len(),
    )?;
    let target = repo.target(path)?;
    let edit = resolution
        .result
        .as_ref()
        .map(|value| replacement(&target, value, &mode))
        .transpose()?;
    let new_repo = Checkout::load(directory)?;
    if fingerprint(&index)? != original
        || new_repo.repo != repo.repo
        || new_repo.target(path)? != target
        || new_repo.identity()?.finalize() != identity
        || marker(&target)?.as_deref() != file.working.as_deref().map(str::as_bytes)
    {
        return Err(STALE.into());
    }
    // Keep the original worktree bytes available until the index replacement succeeds.
    // 替换暂存区成功前保留工作区原始内容。
    let backup = if file.working != resolution.result {
        let backup = file
            .working
            .as_deref()
            .map(|v| replacement(&target, v, &mode))
            .transpose()?;
        if let Some(temp) = edit {
            if file.working.is_some() {
                temp.persist(&target).map_err(|e| io(e.error))?;
            } else {
                temp.persist_noclobber(&target).map_err(|e| io(e.error))?;
            }
        } else if file.working.is_some() {
            fs::remove_file(&target).map_err(io)?;
        }
        backup
    } else {
        None
    };
    if next.persist(&index).is_err() {
        let unchanged = marker(&target)
            .is_ok_and(|value| value.as_deref() == resolution.result.as_deref().map(str::as_bytes));
        if let Some(previous) = backup {
            if !unchanged || previous.persist(&target).is_err() {
                return Err("GIT_CONFLICT_UNSTAGED".into());
            }
        } else if file.working.is_none() && unchanged && target.exists() {
            fs::remove_file(&target).map_err(io)?;
        }
        return Err(BUSY.into());
    }
    Ok(())
}

fn finish(directory: &str, action: Finish, token: &str) -> Result<(), String> {
    let _writers = WRITES.lock().map_err(|_| BUSY)?;
    let state = list(directory)?;
    if state.token != token || state.merge.is_none() {
        return Err(STALE.into());
    }
    if let Some(reason) = state.blocked {
        return Err(reason);
    }
    if action == Finish::Continue && (!state.conflicts.is_empty() || state.outside > 0) {
        return Err("GIT_CONFLICT_REMAINING".into());
    }
    if action == Finish::Continue {
        if let Some(reason) = state.marker_error {
            return Err(reason);
        }
    }
    if action == Finish::Continue && !state.marker_paths.is_empty() {
        return Err("GIT_CONFLICT_MARKERS".into());
    }
    let mut command = git_command(
        &state.root,
        &[
            if state.cherry_pick {
                "cherry-pick"
            } else {
                "merge"
            },
            if action == Finish::Continue {
                "--continue"
            } else {
                "--abort"
            },
        ],
    );
    command
        .env("GIT_EDITOR", "true")
        .env("GIT_MERGE_AUTOEDIT", "no");
    run_command(command).map_err(|e| {
        if e.is_empty() {
            MERGE_BLOCKED.into()
        } else {
            e
        }
    })?;
    Ok(())
}

#[tauri::command]
pub async fn git_conflicts(directory: String) -> Result<ConflictList, String> {
    tauri::async_runtime::spawn_blocking(move || list(&directory))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn git_conflict_file(directory: String, path: String) -> Result<ConflictFile, String> {
    tauri::async_runtime::spawn_blocking(move || {
        inspect(&Checkout::load(&directory)?, &path).map(|(file, _)| file)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn git_conflict_resolve(directory: String, resolution: Resolution) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BRANCH_OPERATION.lock().map_err(|_| BUSY)?;
        resolve(&directory, resolution)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn git_merge_finish(
    directory: String,
    action: Finish,
    token: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BRANCH_OPERATION.lock().map_err(|_| BUSY)?;
        finish(&directory, action, &token)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    const FILE: &str = "src/冲突 [one].ts";

    fn fixture() -> TempDir {
        let temp = tempfile::tempdir().unwrap();
        let directory = temp.path().to_str().unwrap();
        let git = |args: &[&str]| run(directory, args).unwrap();
        let put = |name: &str, content: &[u8]| fs::write(temp.path().join(name), content).unwrap();
        let commit = |message: &str| {
            git(&["add", "--all"]);
            git(&["-c", "commit.gpgSign=false", "commit", "-m", message]);
        };
        git(&["init", "-b", "main"]);
        git(&["config", "user.name", "Test"]);
        git(&["config", "user.email", "test@example.invalid"]);
        git(&["config", "core.autocrlf", "false"]);
        git(&["config", "merge.conflictStyle", "diff3"]);
        fs::create_dir(temp.path().join("src")).unwrap();
        put(FILE, b"start\nlet version = 1;\nend\n");
        put("deleted.md", b"base\n");
        put("untouched.txt", b"unrelated\n");
        commit("base");
        git(&["switch", "-c", "incoming"]);
        put(FILE, b"start\nlet version = 2;\nend\n");
        put("added.txt", b"incoming\n");
        put("stage.txt", b"stage by merge\n");
        fs::remove_file(temp.path().join("deleted.md")).unwrap();
        commit("incoming");
        git(&["switch", "main"]);
        put(FILE, b"start\nlet version = 3;\nend\n");
        put("added.txt", b"current\n");
        put("deleted.md", b"changed\n");
        commit("current");
        assert!(run(directory, &["merge", "--no-edit", "incoming"]).is_err());
        temp
    }
    fn get(directory: &str, name: &str) -> ConflictFile {
        inspect(&Checkout::load(directory).unwrap(), name)
            .unwrap()
            .0
    }
    fn pick(file: &ConflictFile, result: Option<&str>) -> Resolution {
        Resolution {
            path: file.path.clone(),
            token: file.token.clone(),
            result: result.map(str::to_owned),
            delete: result.is_none(),
        }
    }

    #[test]
    fn single_pick_can_abort_or_continue_with_a_fresh_token() {
        let temp = fixture();
        let d = temp.path().to_str().unwrap();
        run(d, &["merge", "--abort"]).unwrap();
        let current = revision(d, "HEAD").unwrap();
        assert!(run(d, &["cherry-pick", "incoming"]).is_err());
        let state = list(d).unwrap();
        assert!(state.cherry_pick);
        assert!(finish(d, Finish::Continue, &state.token).is_err());
        finish(d, Finish::Abort, &state.token).unwrap();
        assert_eq!(revision(d, "HEAD").unwrap(), current);
        assert!(!list(d).unwrap().cherry_pick);
        assert!(run(d, &["cherry-pick", "incoming"]).is_err());
        run(d, &["checkout", "--theirs", "--", FILE, "added.txt"]).unwrap();
        run(d, &["rm", "deleted.md"]).unwrap();
        run(d, &["add", "-A"]).unwrap();
        assert!(finish(d, Finish::Continue, &state.token).is_err());
        let next = list(d).unwrap();
        assert!(next.cherry_pick);
        assert!(next.conflicts.is_empty());
        finish(d, Finish::Continue, &next.token).unwrap();
        assert_eq!(
            text(run(d, &["show", "-s", "--format=%P", "HEAD"]).unwrap()),
            current
        );
        assert!(list(d).unwrap().merge.is_none());
    }

    #[test]
    fn resolves_one_path_at_a_time_and_commits_the_real_merge_with_both_parents() {
        let tmp = fixture();
        let directory = tmp.path().to_str().unwrap();
        let initial = list(directory).unwrap();
        assert_eq!(initial.conflicts.len(), 3);
        assert_eq!(initial.staged, vec!["stage.txt"]);
        assert_eq!(
            finish(directory, Finish::Continue, &initial.token).unwrap_err(),
            "GIT_CONFLICT_REMAINING"
        );
        let file = get(directory, FILE);
        assert_eq!(file.base.as_deref(), Some("start\nlet version = 1;\nend\n"));
        assert!(file.ours.as_deref().unwrap().contains("= 3;"));
        assert!(file.theirs.as_deref().unwrap().contains("= 2;"));
        assert!(file.working.as_deref().unwrap().contains("|||||||"));
        assert_eq!(
            resolve(directory, pick(&file, file.working.as_deref())).unwrap_err(),
            "GIT_CONFLICT_MARKERS"
        );
        assert!(resolve(directory, pick(&file, None)).is_err());
        let manual = "start\nlet version = 4;\nend";
        resolve(directory, pick(&file, Some(manual))).unwrap();
        assert_eq!(fs::read_to_string(tmp.path().join(FILE)).unwrap(), manual);
        assert_eq!(
            run(directory, &["show", &format!(":{FILE}")]).unwrap(),
            manual.as_bytes()
        );
        assert_eq!(list(directory).unwrap().conflicts.len(), 2);
        let add = get(directory, "added.txt");
        assert!(add.base.is_none());
        resolve(directory, pick(&add, add.theirs.as_deref())).unwrap();
        let delete = get(directory, "deleted.md");
        assert!(delete.theirs.is_none());
        resolve(directory, pick(&delete, None)).unwrap();
        assert!(!tmp.path().join("deleted.md").exists());
        assert_eq!(
            finish(directory, Finish::Abort, &initial.token).unwrap_err(),
            STALE
        );
        let ready = list(directory).unwrap();
        assert!(ready.conflicts.is_empty());
        finish(directory, Finish::Continue, &ready.token).unwrap();
        assert_eq!(revision(directory, "HEAD^1").unwrap(), initial.head);
        assert_eq!(
            revision(directory, "HEAD^2").unwrap(),
            initial.merge.unwrap()
        );
        assert_eq!(
            run(directory, &["show", "HEAD:stage.txt"]).unwrap(),
            b"stage by merge\n"
        );
        assert!(run(directory, &["status", "--porcelain"])
            .unwrap()
            .is_empty());
    }

    #[test]
    fn externally_staged_conflicts_block_continue_but_keep_abort_and_index() {
        let tmp = fixture();
        let dir = tmp.path().to_str().unwrap();
        let head = revision(dir, "HEAD").unwrap();
        run(dir, &["add", "--all"]).unwrap();
        let staged = run(dir, &["show", &format!(":{FILE}")]).unwrap();
        let state = list(dir).unwrap();
        assert!(state.conflicts.is_empty());
        assert!(state.marker_paths.contains(&FILE.to_owned()));
        assert!(state.marker_paths.contains(&"added.txt".to_owned()));
        assert_eq!(
            finish(dir, Finish::Continue, &state.token).unwrap_err(),
            "GIT_CONFLICT_MARKERS"
        );
        assert_eq!(revision(dir, "HEAD").unwrap(), head);
        assert_eq!(run(dir, &["show", &format!(":{FILE}")]).unwrap(), staged);
        finish(dir, Finish::Abort, &state.token).unwrap();
        assert!(list(dir).unwrap().merge.is_none());
    }

    #[test]
    fn staged_check_honors_path_attributes_and_ignores_headings_and_deleted_markers() {
        let tmp = fixture();
        let dir = tmp.path().to_str().unwrap();
        fs::write(
            tmp.path().join(".gitattributes"),
            "*.ts conflict-marker-size=4\n",
        )
        .unwrap();
        fs::write(tmp.path().join("added.txt"), "resolved\n").unwrap();
        fs::write(tmp.path().join("Guide.MD"), "Title\n=======\n").unwrap();
        fs::write(
            tmp.path().join(FILE),
            "\u{feff}<<<< HEAD\nx\n====\ny\n>>>> other\n",
        )
        .unwrap();
        run(dir, &["add", "--all"]).unwrap();
        let state = list(dir).unwrap();
        assert_eq!(state.marker_paths, vec![FILE]);
        assert_eq!(
            finish(dir, Finish::Continue, &state.token).unwrap_err(),
            "GIT_CONFLICT_MARKERS"
        );
        fs::write(tmp.path().join(FILE), "resolved\n").unwrap();
        run(dir, &["add", "--", FILE]).unwrap();
        let resolved = list(dir).unwrap();
        assert!(resolved.marker_paths.is_empty());
        assert_eq!(resolved.review_paths, vec!["Guide.MD"]);
        assert!(resolved.marker_error.is_none());
        finish(dir, Finish::Continue, &resolved.token).unwrap();
        fs::write(
            tmp.path().join(FILE),
            "<<<< HEAD\nbefore\n====\nafter\n>>>> other\n",
        )
        .unwrap();
        run(dir, &["add", "--", FILE]).unwrap();
        run(dir, &["commit", "-m", "test fixture"]).unwrap();
        fs::write(tmp.path().join(FILE), "no more markers\n").unwrap();
        run(dir, &["add", "--", FILE]).unwrap();
        assert_eq!(staged_markers(dir).unwrap(), (Vec::new(), Vec::new()));
    }

    #[test]
    fn leftover_code_dividers_do_not_resolve_a_merge() {
        let tmp = fixture();
        let dir = tmp.path().to_str().unwrap();
        let file = get(dir, FILE);
        let result = "start\nlet version = 3;\n=======\nlet version = 2;\nend\n";
        assert_eq!(
            resolve(dir, pick(&file, Some(result))).unwrap_err(),
            "GIT_CONFLICT_MARKERS"
        );
        assert_eq!(get(dir, FILE).working, file.working);
        fs::write(tmp.path().join(FILE), result).unwrap();
        run(dir, &["add", "--", FILE]).unwrap();
        assert!(staged_markers(dir).unwrap().0.contains(&FILE.to_owned()));
    }

    #[test]
    fn oversized_marker_diff_blocks_continue_without_hiding_abort() {
        let tmp = fixture();
        let dir = tmp.path().to_str().unwrap();
        let body = "x".repeat(LIMIT / 2);
        for name in ["one.md", "two.md"] {
            fs::write(tmp.path().join(name), format!("Title\n=======\n{body}\n")).unwrap();
        }
        run(dir, &["add", "--all"]).unwrap();
        let state = list(dir).unwrap();
        assert_eq!(state.marker_error.as_deref(), Some(LIMIT_MESSAGE));
        assert_eq!(
            finish(dir, Finish::Continue, &state.token).unwrap_err(),
            LIMIT_MESSAGE
        );
        finish(dir, Finish::Abort, &state.token).unwrap();
        assert!(list(dir).unwrap().merge.is_none());
    }

    #[test]
    fn rechecks_short_markers_and_attribute_changes_before_staging() {
        let tmp = fixture();
        let dir = tmp.path().to_str().unwrap();
        let attr = tmp.path().join(".gitattributes");
        fs::write(&attr, "*.ts conflict-marker-size=4\n").unwrap();
        run(dir, &["checkout", "--conflict=diff3", "--", FILE]).unwrap();
        let file = get(dir, FILE);
        assert_eq!(file.marker_size, 4);
        assert!(file.working.as_deref().unwrap().contains("<<<< "));
        assert_eq!(
            resolve(dir, pick(&file, file.working.as_deref())).unwrap_err(),
            "GIT_CONFLICT_MARKERS"
        );
        fs::write(&attr, "*.ts conflict-marker-size=6\n").unwrap();
        assert_eq!(
            resolve(dir, pick(&file, Some("result\n"))).unwrap_err(),
            STALE
        );
        assert_eq!(
            fs::read_to_string(tmp.path().join(FILE)).unwrap(),
            file.working.unwrap()
        );
    }

    #[test]
    fn abort_rechecks_the_index_worktree_and_selected_root() {
        let tmp = fixture();
        let dir = tmp.path().to_str().unwrap();
        let nested = tmp.path().join("src");
        let folder = nested.to_str().unwrap();
        let narrow = list(folder).unwrap();
        assert_eq!(narrow.conflicts, vec![FILE]);
        assert_eq!(narrow.outside, 2);
        assert_eq!(
            finish(folder, Finish::Abort, &narrow.token).unwrap_err(),
            OUTSIDE
        );
        let sub = Checkout::load(folder).unwrap();
        for path in [
            "added.txt",
            "src/../added.txt",
            "src/.git/config",
            "/tmp/not-a-file",
        ] {
            assert!(inspect(&sub, path).is_err());
        }
        let state = list(dir).unwrap();
        let file = get(dir, FILE);
        let updated = "external edits\n";
        fs::write(tmp.path().join(FILE), updated).unwrap();
        assert_eq!(
            resolve(dir, pick(&file, Some("override"))).unwrap_err(),
            STALE
        );
        assert_eq!(fs::read_to_string(tmp.path().join(FILE)).unwrap(), updated);
        assert_eq!(finish(dir, Finish::Abort, &state.token).unwrap_err(), STALE);
        fs::write(tmp.path().join("untouched.txt"), "external\n").unwrap();
        let dirty = list(dir).unwrap();
        assert_eq!(
            finish(dir, Finish::Abort, &dirty.token).unwrap_err(),
            "GIT_MERGE_DIRTY"
        );
        fs::write(tmp.path().join("untouched.txt"), "unrelated\n").unwrap();
        let fresh = list(dir).unwrap();
        finish(dir, Finish::Abort, &fresh.token).unwrap();
        assert!(list(dir).unwrap().merge.is_none());
        assert_eq!(revision(dir, "HEAD").unwrap(), state.head);
        assert!(fs::read_to_string(tmp.path().join(FILE))
            .unwrap()
            .contains("= 3;"));
        assert!(!tmp.path().join("stage.txt").exists());
    }
    #[test]
    fn refuses_busy_indexes_binary_data_symlinks_and_external_resolution() {
        let tmp = fixture();
        let dir = tmp.path().to_str().unwrap();
        let path = tmp.path().join(FILE);
        let original = get(dir, FILE);
        let lock = tmp.path().join(".git/index.lock");
        fs::write(&lock, "busy").unwrap();
        assert!(resolve(dir, pick(&original, Some("bad"))).is_err());
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            original.working.as_ref().unwrap().as_str()
        );
        fs::remove_file(&lock).unwrap();
        fs::write(&path, b"binary\x00").unwrap();
        assert_eq!(
            inspect(&Checkout::load(dir).unwrap(), FILE).unwrap_err(),
            BINARY
        );
        #[cfg(unix)]
        {
            fs::remove_file(&path).unwrap();
            std::os::unix::fs::symlink(tmp.path().join("untouched.txt"), &path).unwrap();
            assert!(resolve(dir, pick(&original, Some("invalid"))).is_err());
            assert_eq!(
                fs::read(tmp.path().join("untouched.txt")).unwrap(),
                b"unrelated\n"
            );
            fs::remove_file(&path).unwrap();
        }
        fs::write(&path, original.working.as_ref().unwrap()).unwrap();
        run(dir, &["add", "--", FILE]).unwrap();
        assert!(resolve(dir, pick(&original, Some("bad"))).is_err());
    }
}

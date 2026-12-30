use crate::search_task::Task;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
const LIMIT: usize = 2 * 1024 * 1024;

pub(crate) mod blame;
pub(crate) mod commit;
pub(crate) mod conflict;
pub(crate) mod history_query;
pub(crate) mod review;
pub(crate) mod rewrite;
pub(crate) mod selection;
pub(crate) mod source;
mod status;
pub(crate) mod turn;
use status::{status, working_changes, StatusScope};

pub(crate) fn run(directory: &str, arguments: &[&str]) -> Result<Vec<u8>, String> {
    run_command(git_command(directory, arguments))
}

pub(crate) fn git_command(directory: &str, arguments: &[&str]) -> Command {
    let mut command = Command::new("git");
    command
        .args([
            "--no-optional-locks",
            "-c",
            "core.pager=cat",
            "-c",
            "color.ui=false",
            "-C",
            directory,
        ])
        .args(arguments)
        .env("GIT_LITERAL_PATHSPECS", "1")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for variable in [
        "GIT_DIR",
        "GIT_COMMON_DIR",
        "GIT_WORK_TREE",
        "GIT_INDEX_FILE",
        "GIT_CONFIG_COUNT",
        "GIT_EXTERNAL_DIFF",
    ] {
        command.env_remove(variable);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
}
pub(crate) fn run_command(command: Command) -> Result<Vec<u8>, String> {
    run_command_with_input(command, None)
}

pub(crate) fn run_command_with_input(
    command: Command,
    input: Option<Vec<u8>>,
) -> Result<Vec<u8>, String> {
    run_reading(command, input, |stream| {
        capture(stream).map_err(|e| e.to_string())
    })
}

fn capture(mut stream: impl Read) -> std::io::Result<Vec<u8>> {
    let mut output = Vec::new();
    stream
        .by_ref()
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut output)?;
    std::io::copy(&mut stream, &mut std::io::sink())?;
    Ok(output)
}

fn run_reading<T: Send + 'static>(
    command: Command,
    input: Option<Vec<u8>>,
    read: impl FnOnce(&mut std::process::ChildStdout) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    run_until_cancelled(command, input, None, read)
}

fn run_until_cancelled<T: Send + 'static>(
    mut command: Command,
    input: Option<Vec<u8>>,
    task: Option<&Task>,
    read: impl FnOnce(&mut std::process::ChildStdout) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    if task.is_some_and(Task::cancelled) {
        return Err("查询已取消。".into());
    }
    if input.is_some() {
        command.stdin(Stdio::piped());
    }
    let mut child = command
        .spawn()
        .map_err(|error| format!("无法运行本地工具：{error}"))?;
    let mut stdout = child.stdout.take().ok_or("无法读取命令输出。")?;
    let stderr = child.stderr.take().ok_or("无法读取命令错误。")?;
    let input = input
        .zip(child.stdin.take())
        .map(|(bytes, mut stdin)| std::thread::spawn(move || stdin.write_all(&bytes)));
    let output = std::thread::spawn(move || {
        let result = read(&mut stdout);
        if result.is_err() {
            // Drain the pipe so a parse error cannot block Git or turn into a broken pipe.
            // 排空管道，避免解析失败阻塞 Git 或引发管道断开错误。
            let _ = std::io::copy(&mut stdout, &mut std::io::sink());
        }
        result
    });
    let errors = std::thread::spawn(move || capture(stderr));
    let deadline = Instant::now() + Duration::from_secs(20);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) if task.is_some_and(Task::cancelled) => {
                let _ = child.kill();
                let _ = child.wait();
                break Err("查询已取消。".to_string());
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            result => {
                let _ = child.kill();
                let _ = child.wait();
                break Err(result
                    .err()
                    .map(|error| error.to_string())
                    .unwrap_or_else(|| "命令执行超时，请重试。".into()));
            }
        }
    };
    let output = output.join().map_err(|_| "命令输出线程退出。")?;
    let errors = errors
        .join()
        .map_err(|_| "命令错误线程退出。")?
        .map_err(|error| error.to_string())?;
    let input_result = input.map(|input| input.join());
    if !status?.success() {
        return Err(String::from_utf8_lossy(&errors).trim().into());
    }
    if let Some(result) = input_result {
        result
            .map_err(|_| "命令输入线程退出。")?
            .map_err(|error| error.to_string())?;
    }
    output
}
fn text(bytes: Vec<u8>) -> String {
    String::from_utf8_lossy(&bytes).trim().to_string()
}
fn root(directory: &str) -> Result<String, String> {
    Ok(text(run(directory, &["rev-parse", "--show-toplevel"])?))
}
pub(crate) fn revision(directory: &str, value: &str) -> Result<String, String> {
    let commit = text(run(
        directory,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{value}^{{commit}}"),
        ],
    )?);
    if !(40..=64).contains(&commit.len()) || !commit.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("提交引用无效。".into());
    }
    Ok(commit)
}
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Change {
    path: String,
    original: Option<String>,
    index: String,
    working: String,
}
#[derive(Serialize)]
pub struct Snapshot {
    root: String,
    merge_in_progress: bool,
    branch: String,
    head: Option<String>,
    references: Vec<String>,
    stats: Option<review::WorkingStats>,
    hidden_ignored: usize,
    changes: Vec<Change>,
    truncated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    page: Option<status::Page>,
}
#[derive(Serialize)]
pub struct FileStatus {
    root: String,
    changes: Vec<Change>,
    truncated: bool,
}
fn has_git_marker(path: &Path) -> bool {
    path.ancestors().any(|parent| {
        let marker = parent.join(".git");
        // A linked worktree uses a file, while an empty .git directory is not a repository.
        // 关联工作树使用文件标记，空的 .git 目录不代表仓库。
        marker.is_file() || marker.join("HEAD").is_file()
    })
}
fn file_status(directory: &str, relative: Option<&str>) -> Result<Option<FileStatus>, String> {
    let path = Path::new(directory);
    if !path.is_dir() {
        return Err("项目目录不存在。".into());
    }
    if !has_git_marker(path) {
        return Ok(None);
    }
    let root = root(directory)?;
    let scope = if let Some(relative) = relative {
        // Porcelain names are rooted at the repository even when the selected project is a subfolder.
        // 即使当前项目是子目录，Git 状态中的路径也从仓库根目录开始。
        if relative.is_empty()
            || Path::new(relative)
                .components()
                .any(|part| !matches!(part, std::path::Component::Normal(_)))
        {
            return Err("文件路径无效。".into());
        }
        let prefix = String::from_utf8(run(directory, &["rev-parse", "--show-prefix"])?)
            .map_err(|_| "Git 路径包含无法显示的字符。")?;
        #[cfg(windows)]
        let relative = relative.replace('\\', "/");
        StatusScope::EditorFile(format!(
            "{}{relative}",
            prefix.trim_end_matches(['\r', '\n'])
        ))
    } else {
        StatusScope::Page(0)
    };
    let result = working_changes(directory, true, scope)?;
    Ok(Some(FileStatus {
        root,
        changes: result.changes,
        truncated: result.page.is_some(),
    }))
}
fn snapshot(directory: &str) -> Result<Snapshot, String> {
    snapshot_in(directory, false)
}
fn snapshot_in(directory: &str, selected_only: bool) -> Result<Snapshot, String> {
    snapshot_page(directory, selected_only, 0)
}
fn snapshot_page(directory: &str, selected_only: bool, page: usize) -> Result<Snapshot, String> {
    read_snapshot(directory, selected_only, page, false)
}
fn read_snapshot(
    directory: &str,
    selected_only: bool,
    page: usize,
    filter_ignored: bool,
) -> Result<Snapshot, String> {
    let root = root(directory)?;
    let branch = text(run(&root, &["branch", "--show-current"])?);
    let head = revision(&root, "HEAD").ok();
    let result = if selected_only && filter_ignored {
        status::changes_page(directory, page, head.as_deref())?
    } else {
        working_changes(
            if selected_only { directory } else { &root },
            selected_only,
            StatusScope::Page(page),
        )?
    };
    let references = text(run(
        &root,
        &[
            "for-each-ref",
            "--format=%(refname:short)",
            "refs/heads",
            "refs/remotes",
        ],
    )?)
    .lines()
    .take(1000)
    .map(String::from)
    .collect();
    Ok(Snapshot {
        merge_in_progress: if Path::new(&root).join(".git").is_dir() {
            Path::new(&root).join(".git/MERGE_HEAD").is_file()
        } else {
            merge_in_progress(&root)?
        },
        head,
        hidden_ignored: result.hidden,
        root,
        branch: if branch.is_empty() {
            "Detached HEAD".into()
        } else {
            branch
        },
        references,
        stats: None,
        changes: result.changes,
        truncated: result.page.is_some(),
        page: result.page,
    })
}
#[derive(Serialize)]
pub struct Diff {
    #[serde(skip_serializing_if = "Option::is_none")]
    stage_token: Option<String>,
    text: String,
    truncated: bool,
    full_file: bool,
}
fn diff_patch(
    directory: &str,
    path: &str,
    mode: &str,
    reference: Option<&str>,
    original: Option<&str>,
    context: &str,
) -> Result<Vec<u8>, String> {
    let root = root(directory)?;
    let bytes = match mode {
        "working" | "staged" => {
            let changes = working_changes(
                &root,
                false,
                StatusScope::Paths(HashSet::from([path.to_owned()])),
            )?
            .changes;
            let change = changes
                .iter()
                .find(|change| change.path == path)
                .ok_or("文件已变化，请刷新列表。")?;
            if change.index == "?" {
                if mode == "staged" {
                    return Err("文件尚未暂存。".into());
                }
                let file = Path::new(&root).join(path);
                if std::fs::symlink_metadata(&file)
                    .map_err(|error| error.to_string())?
                    .file_type()
                    .is_symlink()
                {
                    format!(
                        "符号链接 → {}",
                        std::fs::read_link(file)
                            .map_err(|error| error.to_string())?
                            .display()
                    )
                    .into_bytes()
                } else {
                    let canonical = file.canonicalize().map_err(|error| error.to_string())?;
                    if !canonical.starts_with(
                        PathBuf::from(&root)
                            .canonicalize()
                            .map_err(|error| error.to_string())?,
                    ) {
                        return Err("文件不在仓库中。".into());
                    }
                    let mut bytes = vec![];
                    std::fs::File::open(canonical)
                        .map_err(|error| error.to_string())?
                        .take((LIMIT + 1) as u64)
                        .read_to_end(&mut bytes)
                        .map_err(|error| error.to_string())?;
                    if bytes.contains(&0) {
                        b"Binary file".to_vec()
                    } else {
                        let content = String::from_utf8_lossy(&bytes);
                        let name = serde_json::to_string(&format!("b/{path}"))
                            .map_err(|error| error.to_string())?;
                        let count = content.split_inclusive('\n').count();
                        let mut patch = format!("--- /dev/null\n+++ {name}\n");
                        if count > 0 {
                            patch.push_str(&format!("@@ -0,0 +1,{count} @@\n"));
                            for line in content.split_inclusive('\n') {
                                patch.push('+');
                                patch.push_str(line);
                                if !line.ends_with('\n') {
                                    patch.push_str("\n\\ No newline at end of file\n");
                                }
                            }
                        }
                        patch.into_bytes()
                    }
                }
            } else {
                let mut args = vec![
                    "diff",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-color",
                    "--diff-algorithm=histogram",
                    context,
                ];
                if mode == "staged" {
                    args.push("--cached");
                }
                args.extend(["--", path]);
                if let Some(original) = &change.original {
                    args.push(original);
                }
                run(&root, &args)?
            }
        }
        "reference-working" => {
            let reference = revision(&root, reference.ok_or("请选择现有引用。")?)?;
            run(
                &root,
                &[
                    "diff",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-color",
                    "--diff-algorithm=histogram",
                    context,
                    "--no-renames",
                    &reference,
                    "--",
                    path,
                ],
            )?
        }
        "compare" => {
            let reference = revision(&root, reference.ok_or("请选择对比分支。")?)?;
            run(
                &root,
                &[
                    "diff",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-color",
                    "--diff-algorithm=histogram",
                    context,
                    &format!("{reference}...HEAD"),
                    "--",
                    path,
                ],
            )?
        }
        "commit" => {
            let reference = revision(&root, reference.ok_or("请选择提交。")?)?;
            let mut args = vec![
                "show",
                "--first-parent",
                "--format=",
                "--no-ext-diff",
                "--no-textconv",
                "--no-color",
                "--diff-algorithm=histogram",
                context,
                "--find-renames",
                &reference,
                "--",
                path,
            ];
            if let Some(original) = original {
                args.push(original);
            }
            run(&root, &args)?
        }
        _ => return Err("未知的 Diff 类型。".into()),
    };
    Ok(bytes)
}

fn diff(
    directory: &str,
    path: &str,
    mode: &str,
    reference: Option<&str>,
    original: Option<&str>,
    full_file: bool,
) -> Result<Diff, String> {
    let mut stage_token = None;
    let mut result = load_diff(full_file, |context| {
        let bytes = diff_patch(directory, path, mode, reference, original, context)?;
        if mode == "working" && full_file {
            stage_token = commit::stage_token(&bytes);
        }
        Ok(bytes)
    })?;
    if result.full_file {
        result.stage_token = stage_token;
    }
    Ok(result)
}

const DIFF_LINE_LIMIT: usize = 10_000;

fn load_diff(
    full_file: bool,
    mut patch: impl FnMut(&str) -> Result<Vec<u8>, String>,
) -> Result<Diff, String> {
    if full_file {
        // A context as large as the line limit covers any file that fits in the view.
        // 上下文行数达到显示上限，即可覆盖能在视图中完整显示的文件。
        let mut diff = format_diff(&patch(&format!("--unified={DIFF_LINE_LIMIT}"))?);
        if !diff.truncated {
            diff.full_file = true;
            return Ok(diff);
        }
    }
    let context = if full_file { "--unified=3" } else { "--patch" };
    Ok(format_diff(&patch(context)?))
}

fn format_diff(bytes: &[u8]) -> Diff {
    let content = String::from_utf8_lossy(&bytes[..bytes.len().min(LIMIT)]);
    let mut lines = content.lines();
    let text = lines
        .by_ref()
        .take(DIFF_LINE_LIMIT)
        .collect::<Vec<_>>()
        .join("\n");
    let truncated = bytes.len() > LIMIT || lines.next().is_some();
    Diff {
        stage_token: None,
        text,
        truncated,
        full_file: false,
    }
}
#[derive(Serialize)]
pub struct Commit {
    id: String,
    parents: Vec<String>,
    subject: String,
    message: String,
    author: String,
    timestamp: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    in_current_branch: Option<bool>,
}
pub(crate) fn current_branch(directory: &str) -> Result<Option<String>, String> {
    let path = Path::new(directory);
    if !path.is_dir() {
        return Err("项目目录不存在。".into());
    }
    if !has_git_marker(path) {
        return Ok(None);
    }
    match run(directory, &["symbolic-ref", "--quiet", "--short", "HEAD"]) {
        Ok(value) => Ok(Some(text(value))),
        Err(_) => Ok(Some(format!(
            "HEAD · {}",
            text(run(directory, &["rev-parse", "--short", "HEAD"])?)
        ))),
    }
}
#[tauri::command]
pub async fn git_branch(directory: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || current_branch(&directory))
        .await
        .map_err(|error| error.to_string())?
}

#[derive(Serialize)]
pub struct Branches {
    current: Option<String>,
    local: Vec<String>,
    upstream: Option<String>,
}
fn branches(directory: &str) -> Result<Branches, String> {
    let current = current_branch(directory)?;
    let local = if current.is_some() {
        let output = run(
            directory,
            &[
                "for-each-ref",
                "--format=%(refname)",
                "--sort=refname",
                "refs/heads/",
            ],
        )?;
        if output.len() > LIMIT {
            return Err("分支列表过大，请在终端中切换。".into());
        }
        std::str::from_utf8(&output)
            .map_err(|_| "分支名包含无法显示的字符。")?
            .lines()
            .filter_map(|line| line.strip_prefix("refs/heads/").map(String::from))
            .collect()
    } else {
        Vec::new()
    };
    let upstream = current
        .as_ref()
        .filter(|name| local.contains(name))
        .and_then(|name| {
            run(
                directory,
                &[
                    "for-each-ref",
                    "--format=%(upstream:short)",
                    &format!("refs/heads/{name}"),
                ],
            )
            .ok()
            .map(text)
            .filter(|value| !value.is_empty())
        });
    Ok(Branches {
        current,
        local,
        upstream,
    })
}
fn switch_branch(directory: &str, branch: &str, expected: &str) -> Result<(), String> {
    let root = root(directory)?;
    let available = branches(&root)?;
    if available.current.as_deref() != Some(expected) {
        return Err("当前分支已改变，请刷新后重试。".into());
    }
    if branch.starts_with('-') || !available.local.iter().any(|name| name == branch) {
        return Err("请选择现有的本地分支。".into());
    }
    // Let Git reject conflicting changes and branches in other worktrees; never force or stash.
    // 由 Git 拒绝冲突修改及其他 Worktree 占用的分支，不强制切换或自动暂存。
    run(&root, &["switch", "--no-guess", "--", branch])?;
    Ok(())
}
#[tauri::command]
pub async fn git_branches(directory: String) -> Result<Branches, String> {
    tauri::async_runtime::spawn_blocking(move || branches(&directory))
        .await
        .map_err(|error| error.to_string())?
}
#[tauri::command]
pub async fn git_switch_branch(
    directory: String,
    branch: String,
    expected: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BRANCH_OPERATION.lock().map_err(|error| error.to_string())?;
        switch_branch(&directory, &branch, &expected)
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) static BRANCH_OPERATION: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn rollback_path(directory: &Path, root: &Path, path: &str) -> Result<(), String> {
    let relative = Path::new(path);
    if path.is_empty()
        || relative.components().any(|part| {
            !matches!(part, std::path::Component::Normal(name) if !name.to_string_lossy().eq_ignore_ascii_case(".git"))
        })
        || !root.join(relative).starts_with(directory)
    {
        return Err("回滚文件必须位于所选目录内。".into());
    }
    let mut cursor = root.to_path_buf();
    for part in relative.components() {
        cursor.push(part);
        match std::fs::symlink_metadata(&cursor) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return Err("链接和子模块不能在此回滚，请使用终端。".into());
            }
            Ok(metadata) if cursor == root.join(relative) && !metadata.is_file() => {
                return Err("链接和子模块不能在此回滚，请使用终端。".into());
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(())
}

fn validate_rollback_modes(
    repository: &str,
    paths: &[&str],
    head: Option<&str>,
) -> Result<Vec<u8>, String> {
    let mut indexed = vec!["ls-files", "--stage", "-z", "--"];
    indexed.extend(paths);
    let indexed = run(repository, &indexed)?;
    let mut committed = vec![];
    if let Some(head) = head {
        let mut args = vec!["ls-tree", "-z", head, "--"];
        args.extend(paths);
        committed = run(repository, &args)?;
    }
    if indexed.len() > LIMIT || committed.len() > LIMIT {
        return Err("文件状态已改变，请刷新后重试。".into());
    }
    for entry in indexed
        .split(|byte| *byte == 0)
        .chain(committed.split(|byte| *byte == 0))
    {
        if entry.starts_with(b"120000 ")
            || entry.starts_with(b"160000 ")
            || entry.starts_with(b"040000 ")
        {
            return Err("链接和子模块不能在此回滚，请使用终端。".into());
        }
    }
    Ok(indexed)
}

fn checked_rollback(
    directory: &str,
    expected: &[Change],
    head: Option<&str>,
    confirmation: Option<&str>,
) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    let mut digest = Sha256::new();
    let stale = "文件状态已改变，请刷新后重试。";
    let head_changed = "当前提交已改变，请刷新后重试。";
    if expected.is_empty() || expected.len() > status::PAGE_SIZE {
        return Err(stale.into());
    }
    let selected = Path::new(directory)
        .canonicalize()
        .map_err(|error| error.to_string())?;
    let repository = root(directory)?;
    let canonical_root = Path::new(&repository)
        .canonicalize()
        .map_err(|error| error.to_string())?;
    if revision(&repository, "HEAD").ok().as_deref() != head {
        return Err(head_changed.into());
    }
    let requested = expected
        .iter()
        .flat_map(|change| std::iter::once(change.path.clone()).chain(change.original.clone()))
        .collect();
    let changes = working_changes(&repository, false, StatusScope::Paths(requested))?.changes;
    let mut current = HashMap::new();
    for change in &changes {
        current.entry(change.path.as_str()).or_insert(change);
    }
    let mut paths = HashSet::new();
    let mut indexed = Vec::new();
    let mut untracked = Vec::new();
    for change in expected {
        if current.get(change.path.as_str()).copied() != Some(change) {
            return Err(stale.into());
        }
        let path = change.path.as_str();
        if !paths.insert(path) {
            return Err(stale.into());
        }
        if change.index == "?" {
            untracked.push(path);
            continue;
        }
        indexed.push(path);
        if change.index == "R" || change.working == "R" {
            let original = change.original.as_deref().ok_or("重命名路径缺失。")?;
            if current.contains_key(original) || !paths.insert(original) {
                return Err("原路径存在其他变更，请先在终端中处理。".into());
            }
            indexed.push(original);
        }
    }
    for path in &paths {
        rollback_path(&selected, &canonical_root, path)?;
    }
    let mut validation_paths = indexed.clone();
    validation_paths.extend(&untracked);
    let mut pending = validation_paths.as_slice();
    while !pending.is_empty() {
        let mut length = 0;
        let count = pending
            .iter()
            .take_while(|path| {
                length += path.len() + 4;
                length <= 6000
            })
            .count()
            .max(1);
        let (batch, rest) = pending.split_at(count);
        let staged = validate_rollback_modes(&repository, batch, head)?;
        digest.update((staged.len() as u64).to_le_bytes());
        digest.update(staged);
        pending = rest;
    }
    if revision(&repository, "HEAD").ok().as_deref() != head {
        return Err(head_changed.into());
    }
    // Bind confirmation to the exact selected bytes, including missing rename sources.
    // 确认仅对选中的文件内容有效，同时区分重命名原路径是否存在。
    for relative in validation_paths {
        digest.update(relative.as_bytes());
        digest.update([0]);
        let path = canonical_root.join(relative);
        match std::fs::File::open(&path) {
            Ok(mut file) => {
                let meta = file.metadata().map_err(|e| e.to_string())?;
                if !meta.is_file() {
                    return Err(stale.into());
                }
                digest.update([1]);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    digest.update(meta.permissions().mode().to_le_bytes());
                }
                let mut content = Sha256::new();
                std::io::copy(&mut file, &mut content).map_err(|e| e.to_string())?;
                digest.update(content.finalize());
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => digest.update([0]),
            Err(error) => return Err(error.to_string()),
        }
    }
    let actual = format!("{:x}", digest.finalize());
    let Some(confirmed) = confirmation else {
        return Ok(actual);
    };
    if confirmed != actual {
        return Err(stale.into());
    }
    if revision(&repository, "HEAD").ok().as_deref() != head {
        return Err(head_changed.into());
    }
    for path in &paths {
        rollback_path(&selected, &canonical_root, path)?;
    }
    if !indexed.is_empty() {
        let mut args = if let Some(head) = head {
            vec![
                "restore",
                "--source",
                head,
                "--staged",
                "--worktree",
                "--no-recurse-submodules",
            ]
        } else {
            vec!["rm", "--force"]
        };
        args.extend(["--pathspec-from-file=-", "--pathspec-file-nul"]);
        let mut input = Vec::new();
        for path in indexed {
            input.extend_from_slice(path.as_bytes());
            input.push(0);
        }
        run_command_with_input(git_command(&repository, &args), Some(input))?;
    }
    for path in untracked {
        // Remove only the confirmed file; never recurse into an untracked directory.
        // 只删除已确认的文件，绝不递归删除未跟踪目录。
        rollback_path(&selected, &canonical_root, path)?;
        std::fs::remove_file(canonical_root.join(path))
            .map_err(|error| format!("{path}: {error}"))?;
    }
    Ok(actual)
}

#[tauri::command]
pub async fn git_rollback_preview(
    directory: String,
    expected: Vec<Change>,
    head: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        checked_rollback(&directory, &expected, head.as_deref(), None)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
fn rollback_files(directory: &str, expected: &[Change], head: Option<&str>) -> Result<(), String> {
    let token = checked_rollback(directory, expected, head, None)?;
    checked_rollback(directory, expected, head, Some(&token)).map(|_| ())
}

#[cfg(test)]
fn rollback_file(directory: &str, expected: &Change, head: Option<&str>) -> Result<(), String> {
    rollback_files(directory, std::slice::from_ref(expected), head)
}

#[tauri::command]
pub async fn git_rollback_file(
    directory: String,
    expected: Change,
    head: Option<String>,
    fingerprint: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BRANCH_OPERATION.lock().map_err(|error| error.to_string())?;
        checked_rollback(
            &directory,
            std::slice::from_ref(&expected),
            head.as_deref(),
            Some(&fingerprint),
        )
        .map(|_| ())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn git_rollback_files(
    directory: String,
    expected: Vec<Change>,
    head: Option<String>,
    fingerprint: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BRANCH_OPERATION.lock().map_err(|error| error.to_string())?;
        checked_rollback(&directory, &expected, head.as_deref(), Some(&fingerprint)).map(|_| ())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Debug, Serialize)]
pub struct RemoteBranch {
    remote: String,
    branch: String,
}
#[derive(Serialize)]
pub struct RemoteBranches {
    branches: Vec<RemoteBranch>,
    errors: Vec<String>,
}
fn remotes(directory: &str) -> Result<Vec<String>, String> {
    Ok(text(run(directory, &["remote"])?)
        .lines()
        .map(String::from)
        .collect())
}

fn copyable_remote_url(value: &str) -> Option<String> {
    if value.trim().is_empty()
        || value.chars().any(char::is_control)
        || value.trim_start().starts_with('-')
    {
        return None;
    }
    // Keep SSH shorthand and local paths intact. Never send URL credentials to the WebView.
    // 保留 SSH 简写和本地路径，避免将网址中的凭据传给 WebView。
    if !value.contains("://") {
        // Reject ambiguous credentials and remote helpers. IPv6 SSH hosts require brackets.
        // 拒绝疑似含凭据的歧义地址和远程助手语法。SSH 的 IPv6 主机必须使用方括号。
        if value.contains(['?', '#']) {
            return None;
        }
        let mut host = value;
        if let Some((user, target)) = value.split_once('@') {
            if let Some((scheme, _)) = user.split_once(':') {
                if !user.contains(['/', '\\'])
                    || matches!(
                        scheme.to_ascii_lowercase().as_str(),
                        "http" | "https" | "ssh" | "git+ssh" | "ssh+git"
                    )
                {
                    return None;
                }
            }
            host = target;
        }
        if value.contains("::") {
            let (address, path) = host.strip_prefix('[')?.split_once("]:")?;
            address.parse::<std::net::Ipv6Addr>().ok()?;
            if path.is_empty() || path.starts_with(':') {
                return None;
            }
        }
        return Some(value.to_owned());
    }
    let mut url = tauri::Url::parse(value).ok()?;
    match url.scheme() {
        "ssh" | "ssh+git" | "git+ssh" => url.set_password(None).ok()?,
        "http" | "https" | "git" => {
            url.set_password(None).ok()?;
            url.set_username("").ok()?;
        }
        "file" => {}
        _ => return None,
    }
    url.set_query(None);
    url.set_fragment(None);
    Some(url.into())
}

fn remote_url(directory: &str) -> Result<String, String> {
    const INVALID: &str = "无法读取 Git 地址，请检查远程仓库配置。";
    let names = remotes(directory).map_err(|error| {
        if error.contains("not a git repository") {
            "当前目录不是 Git 仓库。"
        } else {
            INVALID
        }
    })?;
    let name = names
        .iter()
        .find(|name| *name == "origin")
        .or_else(|| names.first())
        .ok_or("此工作目录没有配置 Git 远程仓库。")?;
    let bytes = run(directory, &["remote", "get-url", "--", name]).map_err(|_| INVALID)?;
    let value = std::str::from_utf8(&bytes)
        .map_err(|_| INVALID)?
        .trim_end_matches(['\r', '\n']);
    // Git echoes the remote name when only a fetch refspec is configured.
    // 只配置了抓取引用规则时，Git 会返回远程名称本身。
    if value == name {
        return Err(INVALID.into());
    }
    copyable_remote_url(value).ok_or_else(|| INVALID.into())
}

#[tauri::command]
pub async fn git_remote_url(directory: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || remote_url(&directory))
        .await
        .map_err(|error| error.to_string())?
}

fn validate_remote(directory: &str, remote: &str) -> Result<(), String> {
    if remote.starts_with('-') || !remotes(directory)?.iter().any(|name| name == remote) {
        return Err("请选择已配置的远程仓库。".into());
    }
    Ok(())
}
fn remote_branches(directory: &str) -> Result<RemoteBranches, String> {
    let directory = root(directory)?;
    let mut result = RemoteBranches {
        branches: vec![],
        errors: vec![],
    };
    for remote in remotes(&directory)? {
        let listed = (|| {
            validate_remote(&directory, &remote)?;
            let output = run(&directory, &["ls-remote", "--heads", "--", &remote])?;
            if output.len() > LIMIT {
                return Err("分支列表过大，请在终端中切换。".into());
            }
            let output = std::str::from_utf8(&output).map_err(|_| "分支名包含无法显示的字符。")?;
            Ok::<_, String>(
                output
                    .lines()
                    .filter_map(|line| {
                        let (_, reference) = line.split_once('\t')?;
                        Some(RemoteBranch {
                            remote: remote.clone(),
                            branch: reference.strip_prefix("refs/heads/")?.into(),
                        })
                    })
                    .collect::<Vec<_>>(),
            )
        })();
        match listed {
            Ok(mut branches) => result.branches.append(&mut branches),
            Err(error) => result.errors.push(format!("{remote}: {error}")),
        }
    }
    result
        .branches
        .sort_by(|a, b| (&a.remote, &a.branch).cmp(&(&b.remote, &b.branch)));
    Ok(result)
}
fn expect_branch(directory: &str, expected: &str) -> Result<(), String> {
    if current_branch(directory)?.as_deref() != Some(expected) {
        return Err("当前分支已改变，请刷新后重试。".into());
    }
    Ok(())
}
fn switch_remote_branch(
    directory: &str,
    remote: &str,
    branch: &str,
    expected: &str,
) -> Result<(), String> {
    let directory = root(directory)?;
    validate_remote(&directory, remote)?;
    expect_branch(&directory, expected)?;
    if branch.starts_with('-') || branch == "HEAD" {
        return Err("远程分支名无效。".into());
    }
    run(
        &directory,
        &["check-ref-format", &format!("refs/heads/{branch}")],
    )?;
    let tracking = format!("refs/remotes/{remote}/{branch}");
    let local_exists = branches(&directory)?
        .local
        .iter()
        .any(|name| name == branch);
    if local_exists {
        let upstream = text(run(
            &directory,
            &[
                "for-each-ref",
                "--format=%(upstream)",
                &format!("refs/heads/{branch}"),
            ],
        )?);
        if upstream != tracking {
            return Err("同名本地分支已存在，但跟踪的远程分支不同。请先在终端中处理。".into());
        }
    }
    run(
        &directory,
        &[
            "fetch",
            "--no-tags",
            "--no-recurse-submodules",
            "--",
            remote,
            &format!("+refs/heads/{branch}:{tracking}"),
        ],
    )?;
    expect_branch(&directory, expected)?;
    if local_exists {
        return switch_branch(&directory, branch, expected);
    }
    // Configure tracking explicitly so single-branch clones can also select other remote branches.
    // 显式配置跟踪关系，使单分支克隆也能选择其他远程分支。
    run(
        &directory,
        &[
            "switch",
            "--no-guess",
            "--no-track",
            "-c",
            branch,
            "--",
            &tracking,
        ],
    )?;
    run(
        &directory,
        &["config", &format!("branch.{branch}.remote"), remote],
    )?;
    run(
        &directory,
        &[
            "config",
            &format!("branch.{branch}.merge"),
            &format!("refs/heads/{branch}"),
        ],
    )?;
    if text(run(
        &directory,
        &[
            "for-each-ref",
            "--format=%(upstream)",
            &format!("refs/heads/{branch}"),
        ],
    )?) != tracking
    {
        run(
            &directory,
            &[
                "config",
                "--add",
                &format!("remote.{remote}.fetch"),
                &format!("+refs/heads/{branch}:{tracking}"),
            ],
        )?;
    }
    Ok(())
}
fn branch_action(directory: &str, action: &str, expected: &str) -> Result<(), String> {
    let directory = root(directory)?;
    expect_branch(&directory, expected)?;
    if action == "fetch" {
        for remote in remotes(&directory)? {
            validate_remote(&directory, &remote)?;
            run(
                &directory,
                &[
                    "fetch",
                    "--no-tags",
                    "--no-recurse-submodules",
                    "--prune",
                    "--",
                    &remote,
                    &format!("+refs/heads/*:refs/remotes/{remote}/*"),
                ],
            )?;
        }
        return Ok(());
    }
    if !["push", "pull"].contains(&action) {
        return Err("未知的 Git 操作。".into());
    }
    if !branches(&directory)?
        .local
        .iter()
        .any(|branch| branch == expected)
    {
        return Err("请先切换到已有提交的本地分支。".into());
    }
    let remote = text(
        run(
            &directory,
            &["config", "--get", &format!("branch.{expected}.remote")],
        )
        .map_err(|_| "当前分支没有上游，请先在终端中设置上游分支。")?,
    );
    let merge = text(
        run(
            &directory,
            &["config", "--get", &format!("branch.{expected}.merge")],
        )
        .map_err(|_| "当前分支没有上游，请先在终端中设置上游分支。")?,
    );
    validate_remote(&directory, &remote)?;
    if !merge.starts_with("refs/heads/") {
        return Err("上游分支配置无效。".into());
    }
    run(&directory, &["check-ref-format", &merge])?;
    if action == "push" {
        let commit = revision(&directory, "HEAD")?;
        expect_branch(&directory, expected)?;
        run(
            &directory,
            &[
                "-c",
                &format!("remote.{remote}.mirror=false"),
                "push",
                "--no-force",
                "--no-follow-tags",
                "--recurse-submodules=no",
                "--",
                &remote,
                &format!("{commit}:{merge}"),
            ],
        )?;
    } else {
        // Merge the captured object, not FETCH_HEAD which another Git process can replace.
        // 合并已获取的对象，避免其他 Git 进程覆盖 FETCH_HEAD 后误合并。
        run(
            &directory,
            &[
                "fetch",
                "--no-tags",
                "--no-recurse-submodules",
                "--",
                &remote,
                &merge,
            ],
        )?;
        let commit = revision(&directory, "FETCH_HEAD")?;
        expect_branch(&directory, expected)?;
        run(
            &directory,
            &["merge", "--ff-only", "--no-autostash", &commit],
        )?;
    }
    Ok(())
}
#[tauri::command]
pub async fn git_remote_branches(directory: String) -> Result<RemoteBranches, String> {
    tauri::async_runtime::spawn_blocking(move || remote_branches(&directory))
        .await
        .map_err(|error| error.to_string())?
}
#[tauri::command]
pub async fn git_switch_remote_branch(
    directory: String,
    remote: String,
    branch: String,
    expected: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BRANCH_OPERATION.lock().map_err(|error| error.to_string())?;
        switch_remote_branch(&directory, &remote, &branch, &expected)
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
pub async fn git_branch_action(
    directory: String,
    action: String,
    expected: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BRANCH_OPERATION.lock().map_err(|error| error.to_string())?;
        branch_action(&directory, &action, &expected)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn git_file_status(
    directory: String,
    path: Option<String>,
) -> Result<Option<FileStatus>, String> {
    tauri::async_runtime::spawn_blocking(move || file_status(&directory, path.as_deref()))
        .await
        .map_err(|error| error.to_string())?
}
#[tauri::command]
pub async fn git_snapshot(
    directory: String,
    selected_only: Option<bool>,
    page: Option<usize>,
    filter_ignored: Option<bool>,
) -> Result<Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut snapshot = read_snapshot(
            &directory,
            selected_only.unwrap_or_default(),
            page.unwrap_or_default(),
            filter_ignored.unwrap_or_default(),
        )?;
        if selected_only == Some(true) && !snapshot.truncated && !snapshot.changes.is_empty() {
            snapshot.stats = Some(review::working_stats(&directory, &snapshot.changes));
        }
        Ok(snapshot)
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
pub async fn git_diff(
    directory: String,
    path: String,
    mode: String,
    reference: Option<String>,
    original: Option<String>,
    full_file: Option<bool>,
) -> Result<Diff, String> {
    tauri::async_runtime::spawn_blocking(move || {
        diff(
            &directory,
            &path,
            &mode,
            reference.as_deref(),
            original.as_deref(),
            full_file.unwrap_or_default(),
        )
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
pub async fn git_history(
    directory: String,
    skip: u32,
    reference: Option<String>,
    first_parent: Option<bool>,
    max_count: Option<u32>,
) -> Result<Vec<Commit>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        history_page(
            &directory,
            skip,
            reference.as_deref(),
            first_parent.unwrap_or(false),
            max_count.unwrap_or(100).clamp(1, 100),
        )
    })
    .await
    .map_err(|error| error.to_string())?
}
#[cfg(test)]
fn history(directory: &str, skip: u32) -> Result<Vec<Commit>, String> {
    history_at(directory, skip, None)
}
#[cfg(test)]
fn history_at(directory: &str, skip: u32, reference: Option<&str>) -> Result<Vec<Commit>, String> {
    history_page(directory, skip, reference, false, 100)
}
fn history_page(
    directory: &str,
    skip: u32,
    reference: Option<&str>,
    first_parent: bool,
    max_count: u32,
) -> Result<Vec<Commit>, String> {
    if skip > 100_000 {
        return Err("请在终端中查看更早的提交。".into());
    }
    let reference = reference.unwrap_or("HEAD");
    if reference == "HEAD" && run(directory, &["rev-parse", "--verify", "HEAD"]).is_err() {
        snapshot(directory)?;
        return Ok(vec![]);
    }
    let oid = revision(directory, reference)?;
    let offset = format!("--skip={skip}");
    let count = format!("--max-count={max_count}");
    let mut args = vec![
        "log",
        &count,
        &offset,
        "--topo-order",
        "--no-show-signature",
        "--no-notes",
        HISTORY_FORMAT,
    ];
    if first_parent {
        args.push("--first-parent");
    }
    args.extend([oid.as_str(), "--"]);
    let output = run(directory, &args)?;
    let mut commits = parse_history_page(&output)?
        .into_iter()
        .map(|(commit, _)| commit)
        .collect::<Vec<_>>();
    mark_preview_commits(directory, reference, &mut commits)?;
    Ok(commits)
}

const HISTORY_FORMAT: &str = "--format=%H%x00%s%x00%an%x00%aI%x00%P%x00%B%x00%ae%x00";

fn parse_history_page(output: &[u8]) -> Result<Vec<(Commit, String)>, String> {
    if output.len() > LIMIT {
        return Err("提交信息过大，请在终端中查看 git log。".into());
    }
    let raw = String::from_utf8_lossy(output);
    let fields: Vec<_> = raw.split('\0').collect();
    Ok(fields
        .as_chunks::<7>()
        .0
        .iter()
        .map(|parts| {
            (
                Commit {
                    id: parts[0].trim().into(),
                    subject: parts[1].into(),
                    message: parts[5].trim_end_matches('\n').into(),
                    author: parts[2].into(),
                    timestamp: parts[3].into(),
                    parents: parts[4].split_whitespace().map(String::from).collect(),
                    in_current_branch: None,
                },
                parts[6].into(),
            )
        })
        .collect())
}

fn mark_preview_commits(
    directory: &str,
    reference: &str,
    commits: &mut [Commit],
) -> Result<(), String> {
    if !commits.is_empty()
        && (reference.starts_with("refs/heads/") || reference.starts_with("refs/remotes/"))
    {
        if let Ok(current) = run(directory, &["symbolic-ref", "--quiet", "HEAD"]) {
            let current = text(current);
            if current != reference {
                if let Ok(head) = revision(directory, &current) {
                    mark_commits_in_current_branch(directory, &head, commits, None)?;
                }
            }
        }
    }
    Ok(())
}
fn mark_commits_in_current_branch(
    directory: &str,
    head: &str,
    commits: &mut [Commit],
    task: Option<&Task>,
) -> Result<(), String> {
    use std::io::{BufRead, BufReader};

    if commits.is_empty() {
        return Ok(());
    }
    // One walk excludes HEAD's ancestors. Only the requested page needs to stay in memory.
    // 一次遍历排除 HEAD 的祖先。内存中仅保留待核对的当前页提交。
    let mut remaining = HashSet::with_capacity(commits.len());
    let mut input = String::new();
    for commit in commits.iter() {
        remaining.insert(commit.id.clone());
        input.push_str(&commit.id);
        input.push('\n');
    }
    input.push_str(&format!("^{head}\n"));
    let merged = run_until_cancelled(
        git_command(directory, &["rev-list", "--stdin", "--"]),
        Some(input.into_bytes()),
        task,
        move |stdout| {
            let mut reader = BufReader::new(stdout);
            let mut line = String::with_capacity(65);
            loop {
                line.clear();
                if reader.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
                    break;
                }
                let id = line.trim_end();
                if !matches!(id.len(), 40 | 64) || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return Err("提交引用无效。".into());
                }
                remaining.remove(id);
            }
            Ok(remaining)
        },
    )?;
    for commit in commits {
        commit.in_current_branch = Some(merged.contains(&commit.id));
    }
    Ok(())
}
fn name_status(output: &[u8]) -> Result<Vec<Change>, String> {
    if output.len() > LIMIT {
        return Err("文件列表过大，请在终端中查看。".into());
    }
    let raw = std::str::from_utf8(output).map_err(|_| "Git 路径包含无法显示的字符。")?;
    let mut fields = raw.split_terminator('\0');
    let mut changes = Vec::new();
    while let Some(status) = fields.next() {
        let index = status.chars().next().ok_or("Git 状态格式无效。")?;
        let first_path = fields
            .next()
            .filter(|path| !path.is_empty())
            .ok_or("Git 状态格式无效。")?;
        let (path, original) = if matches!(index, 'R' | 'C') {
            let path = fields
                .next()
                .filter(|path| !path.is_empty())
                .ok_or("重命名路径缺失。")?;
            (path, Some(first_path.into()))
        } else {
            (first_path, None)
        };
        changes.push(Change {
            path: path.into(),
            original,
            index: index.to_string(),
            working: " ".into(),
        });
    }
    Ok(changes)
}

fn files_at(directory: &str, reference: &str, compare: bool) -> Result<Vec<Change>, String> {
    let reference = revision(directory, reference)?;
    let output = if compare {
        run(
            directory,
            &[
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--name-status",
                "--no-renames",
                "-z",
                &format!("{reference}...HEAD"),
            ],
        )?
    } else {
        run(
            directory,
            &[
                "show",
                "--format=",
                "--first-parent",
                "--no-ext-diff",
                "--no-textconv",
                "--name-status",
                "--find-renames",
                "-l1000",
                "-r",
                "-z",
                &reference,
            ],
        )?
    };
    name_status(&output)
}

#[tauri::command]
pub async fn git_files(
    directory: String,
    reference: String,
    compare: bool,
) -> Result<Vec<review::ReviewFile>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let oid = revision(&directory, &reference)?;
        let files = files_at(&directory, &oid, compare)?;
        let stats = if compare {
            Default::default()
        } else {
            review::commit_stats(&directory, &oid).unwrap_or_default()
        };
        Ok(review::with_stats(files, stats))
    })
    .await
    .map_err(|error| error.to_string())?
}
#[derive(Clone, Debug, Serialize)]
pub struct Reference {
    kind: String,
    name: String,
    full_name: String,
    oid: Option<String>,
    current: bool,
    upstream: Option<String>,
    ahead: Option<u32>,
    behind: Option<u32>,
    worktree: Option<String>,
    remote: Option<String>,
    branch: Option<String>,
}
#[derive(Serialize)]
pub struct References {
    root: String,
    repository: String,
    current: Option<String>,
    merge_in_progress: bool,
    remotes: Vec<String>,
    references: Vec<Reference>,
}
fn references(directory: &str) -> Result<References, String> {
    let directory = root(directory)?;
    let repository = text(run(
        &directory,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?);
    let remote_names = remotes(&directory)?;
    let current = current_branch(&directory)?;
    let current_ref = run(&directory, &["symbolic-ref", "--quiet", "HEAD"])
        .ok()
        .map(text);
    let output = run(&directory, &[
        "for-each-ref", "--sort=refname",
        "--format=%(refname)%00%(objectname)%00%(objecttype)%00%(upstream)%00%(upstream:track,nobracket)%00%(worktreepath)%00%(symref)%00",
        "refs/heads/", "refs/remotes/", "refs/tags/",
    ])?;
    if output.len() > LIMIT {
        return Err("引用列表过大，请在终端中查看。".into());
    }
    let raw = std::str::from_utf8(&output).map_err(|_| "分支名包含无法显示的字符。")?;
    let mut items = vec![Reference {
        kind: "head".into(),
        name: "HEAD".into(),
        full_name: "HEAD".into(),
        oid: revision(&directory, "HEAD").ok(),
        current: false,
        upstream: None,
        ahead: None,
        behind: None,
        worktree: None,
        remote: None,
        branch: None,
    }];
    for parts in raw.split('\0').collect::<Vec<_>>().as_chunks::<7>().0 {
        let full_name = parts[0].trim_start_matches('\n');
        if !parts[6].is_empty() {
            continue;
        }
        let (kind, name) = if let Some(name) = full_name.strip_prefix("refs/heads/") {
            ("local", name)
        } else if let Some(name) = full_name.strip_prefix("refs/remotes/") {
            ("remote", name)
        } else if let Some(name) = full_name.strip_prefix("refs/tags/") {
            ("tag", name)
        } else {
            continue;
        };
        let remote = if kind == "remote" {
            remote_names
                .iter()
                .filter(|remote| name.starts_with(&format!("{remote}/")))
                .max_by_key(|remote| remote.len())
                .cloned()
        } else {
            None
        };
        let branch = remote
            .as_ref()
            .and_then(|remote| name.strip_prefix(&format!("{remote}/")))
            .map(String::from);
        let count = |prefix: &str| {
            parts[4]
                .split(", ")
                .find_map(|value| value.strip_prefix(prefix)?.parse::<u32>().ok())
        };
        let tracked = !parts[3].is_empty() && parts[4] != "gone";
        let occupied = !parts[5].is_empty()
            && Path::new(parts[5]).canonicalize().ok() != Path::new(&directory).canonicalize().ok();
        items.push(Reference {
            kind: kind.into(),
            name: name.into(),
            full_name: full_name.into(),
            oid: if parts[2] == "tag" {
                revision(&directory, full_name).ok()
            } else {
                Some(parts[1].into())
            },
            current: current_ref.as_deref() == Some(full_name),
            upstream: (!parts[3].is_empty()).then(|| parts[3].into()),
            ahead: (kind == "local" && tracked).then(|| count("ahead ").unwrap_or(0)),
            behind: (kind == "local" && tracked).then(|| count("behind ").unwrap_or(0)),
            worktree: occupied.then(|| parts[5].into()),
            remote,
            branch,
        });
    }
    Ok(References {
        merge_in_progress: merge_in_progress(&directory)?,
        root: directory,
        repository,
        current,
        remotes: remote_names,
        references: items,
    })
}
#[tauri::command]
pub async fn git_references(directory: String) -> Result<References, String> {
    tauri::async_runtime::spawn_blocking(move || references(&directory))
        .await
        .map_err(|error| error.to_string())?
}
pub(crate) fn validate_reference(
    directory: &str,
    reference: &str,
    expected: Option<&str>,
) -> Result<String, String> {
    if reference != "HEAD" {
        if !["refs/heads/", "refs/remotes/", "refs/tags/"]
            .iter()
            .any(|prefix| reference.starts_with(prefix))
        {
            return Err("请选择现有引用。".into());
        }
        run(directory, &["check-ref-format", reference])?;
    }
    let oid = revision(directory, reference)?;
    if expected != Some(oid.as_str()) {
        return Err("目标引用已改变，请刷新后重试。".into());
    }
    Ok(oid)
}
fn validate_branch_name(directory: &str, name: &str) -> Result<(), String> {
    if name.is_empty() || name.starts_with('-') || name == "HEAD" {
        return Err("分支名无效。".into());
    }
    run(
        directory,
        &["check-ref-format", &format!("refs/heads/{name}")],
    )?;
    Ok(())
}
fn fetch_reference(directory: &str, remote: &str, branch: Option<&str>) -> Result<(), String> {
    validate_remote(directory, remote)?;
    let spec = if let Some(branch) = branch {
        validate_branch_name(directory, branch)?;
        format!("+refs/heads/{branch}:refs/remotes/{remote}/{branch}")
    } else {
        format!("+refs/heads/*:refs/remotes/{remote}/*")
    };
    run(
        directory,
        &[
            "fetch",
            "--no-tags",
            "--no-recurse-submodules",
            "--prune",
            "--",
            remote,
            &spec,
        ],
    )?;
    Ok(())
}
fn set_upstream(directory: &str, name: &str, remote: &str, branch: &str) -> Result<(), String> {
    validate_remote(directory, remote)?;
    validate_branch_name(directory, branch)?;
    let tracking = format!("refs/remotes/{remote}/{branch}");
    // Single-branch clones need an explicit fetch mapping before Git can resolve the upstream.
    // 单分支克隆需要显式获取映射，Git 才能解析上游关系。
    if text(run(
        directory,
        &[
            "for-each-ref",
            "--format=%(upstream)",
            &format!("refs/heads/{name}"),
        ],
    )?) != tracking
    {
        let mappings = run(
            directory,
            &["config", "--get-all", &format!("remote.{remote}.fetch")],
        )
        .map(text)
        .unwrap_or_default();
        let wildcard = format!("+refs/heads/*:refs/remotes/{remote}/*");
        let exact = format!("+refs/heads/{branch}:{tracking}");
        if !mappings.lines().any(|line| {
            line == wildcard || line == exact || line == &wildcard[1..] || line == &exact[1..]
        }) {
            run(
                directory,
                &["config", "--add", &format!("remote.{remote}.fetch"), &exact],
            )?;
        }
    }
    run(
        directory,
        &["config", &format!("branch.{name}.remote"), remote],
    )?;
    run(
        directory,
        &[
            "config",
            &format!("branch.{name}.merge"),
            &format!("refs/heads/{branch}"),
        ],
    )?;
    Ok(())
}
fn update_without_switch(directory: &str, reference: &str) -> Result<(), String> {
    let upstream = text(run(
        directory,
        &[
            "for-each-ref",
            "--format=%(upstream)%00%(upstream:remotename)%00%(upstream:remoteref)",
            reference,
        ],
    )?);
    let mut fields = upstream.split('\0');
    let (Some(tracking), Some(remote), Some(merge)) = (fields.next(), fields.next(), fields.next())
    else {
        return Err("请先设置上游分支。".into());
    };
    if tracking.is_empty() || remote.is_empty() || merge.is_empty() {
        return Err("请先设置上游分支。".into());
    }
    validate_remote(directory, remote)?;
    let branch = merge
        .strip_prefix("refs/heads/")
        .ok_or("上游分支配置无效。")?;
    validate_branch_name(directory, branch)?;

    // Fetch directly into the local ref so Git enforces fast-forward and Worktree ownership.
    // 直接获取到本地引用，由 Git 检查快进条件和 Worktree 占用。
    let local_spec = format!("{merge}:{reference}");
    let tracking_spec = format!("+{merge}:{tracking}");
    let mut args = vec![
        "fetch",
        "--atomic",
        "--no-tags",
        "--no-prune",
        "--no-prune-tags",
        "--no-recurse-submodules",
        "--no-write-fetch-head",
        "--refmap=",
        "--",
        remote,
        &local_spec,
    ];
    if tracking.starts_with("refs/remotes/") {
        run(directory, &["check-ref-format", tracking])?;
        args.push(&tracking_spec);
    }
    run(directory, &args)?;
    Ok(())
}
#[derive(Deserialize)]
pub struct ReferenceAction {
    action: String,
    reference: String,
    oid: Option<String>,
    current: Option<String>,
    head: Option<String>,
    name: Option<String>,
    remote: Option<String>,
    branch: Option<String>,
}
fn merge_in_progress(directory: &str) -> Result<bool, String> {
    let marker = text(run(
        directory,
        &[
            "rev-parse",
            "--path-format=absolute",
            "--git-path",
            "MERGE_HEAD",
        ],
    )?);
    Path::new(&marker)
        .try_exists()
        .map_err(|error| error.to_string())
}
fn merge_reference(directory: &str, target: &ReferenceAction, oid: &str) -> Result<(), String> {
    let source = target
        .reference
        .strip_prefix("refs/heads/")
        .or_else(|| target.reference.strip_prefix("refs/remotes/"))
        .ok_or("请选择要合入的分支。")?;
    let current = target
        .current
        .as_deref()
        .ok_or("请先切换到要接收合并的本地分支。")?;
    validate_branch_name(directory, current)?;
    let current_ref = format!("refs/heads/{current}");
    if target.reference == current_ref {
        return Err("请选择要合入的其他分支。".into());
    }
    rewrite::ensure_idle(directory)?;
    if !run(
        directory,
        &["status", "--porcelain=v1", "-z", "--untracked-files=no"],
    )?
    .is_empty()
    {
        return Err("请先提交或储藏当前检出中的改动，再合并分支。".into());
    }
    if run(directory, &["symbolic-ref", "--quiet", "HEAD"])
        .map(text)
        .as_deref()
        != Ok(current_ref.as_str())
        || Some(revision(directory, "HEAD")?.as_str()) != target.head.as_deref()
    {
        return Err("当前分支或提交已改变，请刷新后重试。".into());
    }
    let message = format!("Merge '{source}' into '{current}'");
    run(
        directory,
        &[
            "merge",
            "--no-edit",
            "--commit",
            "--no-squash",
            "--no-autostash",
            "--no-overwrite-ignore",
            "-m",
            &message,
            "--",
            oid,
        ],
    )?;
    Ok(())
}
const BRANCH_DELETE_UNMERGED: &str = "Branch deletion requires confirmation";

fn reference_action(directory: &str, target: &ReferenceAction) -> Result<(), String> {
    let directory = root(directory)?;
    if target.action == "fetch" {
        let remote = target.remote.as_deref().ok_or("请选择已配置的远程仓库。")?;
        if let Some(branch) = target.branch.as_deref() {
            if target.reference != format!("refs/remotes/{remote}/{branch}") {
                return Err("请选择现有引用。".into());
            }
        }
        return fetch_reference(&directory, remote, target.branch.as_deref());
    }
    if target.action == "switch" && target.reference.starts_with("refs/remotes/") {
        let remote = target.remote.as_deref().ok_or("请选择已配置的远程仓库。")?;
        let branch = target.branch.as_deref().ok_or("远程分支名无效。")?;
        if target.reference != format!("refs/remotes/{remote}/{branch}") {
            return Err("请选择现有引用。".into());
        }
        return switch_remote_branch(
            &directory,
            remote,
            branch,
            target
                .current
                .as_deref()
                .ok_or("当前分支已改变，请刷新后重试。")?,
        );
    }
    let oid = validate_reference(&directory, &target.reference, target.oid.as_deref())?;
    if target.action == "merge" {
        return merge_reference(&directory, target, &oid);
    }
    if target.action == "create" {
        let name = target.name.as_deref().ok_or("分支名无效。")?;
        validate_branch_name(&directory, name)?;
        run(&directory, &["branch", "--no-track", "--", name, &oid])?;
        return Ok(());
    }
    let name = target
        .reference
        .strip_prefix("refs/heads/")
        .ok_or("请选择现有的本地分支。")?;
    validate_branch_name(&directory, name)?;
    match target.action.as_str() {
        "switch" => switch_branch(
            &directory,
            name,
            target
                .current
                .as_deref()
                .ok_or("当前分支已改变，请刷新后重试。")?,
        ),
        "update" => {
            let expected = target
                .current
                .as_deref()
                .ok_or("当前分支已改变，请刷新后重试。")?;
            expect_branch(&directory, expected)?;
            if name != expected {
                switch_branch(&directory, name, expected)?;
            }
            branch_action(&directory, "pull", name).map_err(|error| {
                if name != expected {
                    format!("已切换到 {name}，但更新失败：{error}")
                } else {
                    error
                }
            })
        }
        "update_without_switch" => update_without_switch(&directory, &target.reference),
        "rename" => {
            let catalog = references(&directory)?;
            if catalog
                .references
                .iter()
                .any(|item| item.full_name == target.reference && item.worktree.is_some())
            {
                return Err("其他 Worktree 正在使用此分支，无法重命名。".into());
            }
            let new_name = target.name.as_deref().ok_or("分支名无效。")?;
            validate_branch_name(&directory, new_name)?;
            run(&directory, &["branch", "-m", "--", name, new_name])?;
            Ok(())
        }
        "delete" => run(&directory, &["branch", "--delete", "--", name])
            .map(|_| ())
            .map_err(|error| {
                if error.lines().any(|line| {
                    line.starts_with("error: ")
                        && line.trim_end_matches('.').ends_with(" is not fully merged")
                }) {
                    BRANCH_DELETE_UNMERGED.into()
                } else {
                    error
                }
            }),
        "force_delete" => {
            run(&directory, &["branch", "--delete", "--force", "--", name]).map(|_| ())
        }
        "upstream" => {
            if let Some(remote) = target.remote.as_deref() {
                let branch = target.branch.as_deref().ok_or("远程分支名无效。")?;
                fetch_reference(&directory, remote, Some(branch))?;
                validate_reference(&directory, &target.reference, target.oid.as_deref())?;
                set_upstream(&directory, name, remote, branch)
            } else {
                run(&directory, &["branch", "--unset-upstream", "--", name])?;
                Ok(())
            }
        }
        "push" => {
            let configured = target.remote.is_none();
            let remote = match target.remote.as_ref() {
                Some(remote) => remote.clone(),
                None => text(
                    run(
                        &directory,
                        &["config", "--get", &format!("branch.{name}.remote")],
                    )
                    .map_err(|_| "请先设置上游分支。")?,
                ),
            };
            let merge = if configured {
                text(run(
                    &directory,
                    &["config", "--get", &format!("branch.{name}.merge")],
                )?)
            } else {
                format!(
                    "refs/heads/{}",
                    target.branch.as_deref().ok_or("远程分支名无效。")?
                )
            };
            validate_remote(&directory, &remote)?;
            validate_branch_name(
                &directory,
                merge
                    .strip_prefix("refs/heads/")
                    .ok_or("上游分支配置无效。")?,
            )?;
            let tracking = format!("refs/remotes/{remote}/{}", &merge[11..]);
            let previous_tracking =
                revision(&directory, &tracking).unwrap_or_else(|_| "0".repeat(oid.len()));
            run(
                &directory,
                &[
                    "-c",
                    &format!("remote.{remote}.mirror=false"),
                    "push",
                    "--no-force",
                    "--no-follow-tags",
                    "--recurse-submodules=no",
                    "--",
                    &remote,
                    &format!("{oid}:{merge}"),
                ],
            )?;
            if !configured {
                set_upstream(&directory, name, &remote, &merge[11..])?;
                // A narrow clone may lack this mapping during push; never overwrite a concurrent fetch.
                // 单分支克隆在推送时可能尚无此映射，不能覆盖并发获取的引用。
                if let Err(error) = run(
                    &directory,
                    &["update-ref", &tracking, &oid, &previous_tracking],
                ) {
                    if revision(&directory, &tracking).as_deref() != Ok(oid.as_str()) {
                        return Err(error);
                    }
                }
            }
            Ok(())
        }
        _ => Err("未知的 Git 操作。".into()),
    }
}
#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ReferenceActionFollowUp {
    BranchUnmerged,
}

#[tauri::command]
pub async fn git_reference_action(
    directory: String,
    target: ReferenceAction,
) -> Result<Option<ReferenceActionFollowUp>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BRANCH_OPERATION.lock().map_err(|error| error.to_string())?;
        match reference_action(&directory, &target) {
            Err(error) if target.action == "delete" && error == BRANCH_DELETE_UNMERGED => {
                Ok(Some(ReferenceActionFollowUp::BranchUnmerged))
            }
            result => result.map(|()| None),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}
fn working_comparison(directory: &str, reference: &str) -> Result<Vec<Change>, String> {
    let reference = revision(directory, reference)?;
    let output = run(
        directory,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--name-status",
            "--no-renames",
            "-z",
            &reference,
            "--",
        ],
    )?;
    if output.len() > LIMIT {
        return Err("文件列表过大，请在终端中查看。".into());
    }
    let raw = std::str::from_utf8(&output).map_err(|_| "Git 路径包含无法显示的字符。")?;
    let parts: Vec<_> = raw.split('\0').filter(|part| !part.is_empty()).collect();
    let mut changes: Vec<_> = parts
        .as_chunks::<2>()
        .0
        .iter()
        .map(|parts| Change {
            path: parts[1].into(),
            original: None,
            index: parts[0].into(),
            working: " ".into(),
        })
        .collect();
    changes.extend(
        snapshot(directory)?
            .changes
            .into_iter()
            .filter(|change| change.index == "?"),
    );
    Ok(changes)
}
#[tauri::command]
pub async fn git_working_comparison(
    directory: String,
    reference: String,
) -> Result<Vec<Change>, String> {
    tauri::async_runtime::spawn_blocking(move || working_comparison(&directory, &reference))
        .await
        .map_err(|error| error.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn file_status_scopes_changes_to_the_selected_subdirectory_without_writing_index() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        std::fs::create_dir_all(temp.path().join("src/nested")).unwrap();
        std::fs::write(temp.path().join("src/modified.txt"), "before\n").unwrap();
        std::fs::write(temp.path().join("src/removed.txt"), "remove\n").unwrap();
        std::fs::write(temp.path().join(".gitignore"), "*.tmp\n").unwrap();
        run(directory, &["add", "."]).unwrap();
        fixture_commit(directory);
        std::fs::write(temp.path().join("file.txt"), "outside selected root\n").unwrap();
        std::fs::write(temp.path().join("src/modified.txt"), "staged\n").unwrap();
        run(directory, &["add", "src/modified.txt"]).unwrap();
        std::fs::write(temp.path().join("src/modified.txt"), "working\n").unwrap();
        std::fs::remove_file(temp.path().join("src/removed.txt")).unwrap();
        std::fs::write(temp.path().join("src/nested/中文 & %.txt"), "new\n").unwrap();
        std::fs::write(temp.path().join("src/ignored.tmp"), "ignored\n").unwrap();
        let before = std::fs::read(temp.path().join(".git/index")).unwrap();
        let selected = temp.path().join("src");
        let selected = selected.to_str().unwrap();
        let result = file_status(selected, None).unwrap().unwrap();
        let exact = file_status(selected, Some("nested/中文 & %.txt"))
            .unwrap()
            .unwrap();
        assert_eq!(exact.changes.len(), 1);
        assert_eq!(exact.changes[0].path, "src/nested/中文 & %.txt");
        assert!(file_status(selected, Some("../file.txt")).is_err());
        assert!(file_status(selected, Some("ignored.tmp"))
            .unwrap()
            .unwrap()
            .changes
            .is_empty());
        assert!(!result.truncated);
        assert_eq!(result.changes.len(), 3);
        assert!(result
            .changes
            .iter()
            .all(|change| change.path.starts_with("src/")));
        let modified = result
            .changes
            .iter()
            .find(|change| change.path == "src/modified.txt")
            .unwrap();
        assert_eq!((&*modified.index, &*modified.working), ("M", "M"));
        assert!(result
            .changes
            .iter()
            .any(|change| change.path == "src/removed.txt" && change.working == "D"));
        assert!(result
            .changes
            .iter()
            .any(|change| change.path == "src/nested/中文 & %.txt" && change.index == "?"));
        assert_eq!(
            std::fs::read(temp.path().join(".git/index")).unwrap(),
            before
        );
    }
    #[test]
    fn file_status_handles_non_repositories_and_repositories_without_commits() {
        let temp = tempfile::tempdir().unwrap();
        let directory = temp.path().to_str().unwrap();
        std::fs::create_dir(temp.path().join(".git")).unwrap();
        assert!(file_status(directory, None).unwrap().is_none());
        assert!(current_branch(directory).unwrap().is_none());
        assert!(file_status(temp.path().join("missing").to_str().unwrap(), None).is_err());
        run(directory, &["init", "--initial-branch=main"]).unwrap();
        std::fs::write(temp.path().join("new.txt"), "new\n").unwrap();
        let result = file_status(directory, None).unwrap().unwrap();
        assert_eq!(result.changes.len(), 1);
        assert_eq!(result.changes[0].path, "new.txt");
        assert_eq!(result.changes[0].index, "?");
    }
    #[test]
    fn file_status_reports_embedded_untracked_repositories_as_directory_entries() {
        let temp = branch_fixture();
        let nested = temp.path().join("vendor/nested");
        std::fs::create_dir_all(&nested).unwrap();
        run(nested.to_str().unwrap(), &["init", "--initial-branch=main"]).unwrap();
        std::fs::write(nested.join("new.txt"), "nested fixture\n").unwrap();
        for selected in [temp.path().to_path_buf(), temp.path().join("vendor")] {
            let result = file_status(selected.to_str().unwrap(), None)
                .unwrap()
                .unwrap();
            let entry = result
                .changes
                .iter()
                .find(|change| change.path == "vendor/nested/")
                .unwrap();
            assert_eq!((&*entry.index, &*entry.working), ("?", "?"));
        }
    }
    fn target(directory: &str, action: &str, reference: &str) -> ReferenceAction {
        ReferenceAction {
            action: action.into(),
            reference: reference.into(),
            oid: revision(directory, reference).ok(),
            current: current_branch(directory).unwrap(),
            head: revision(directory, "HEAD").ok(),
            name: None,
            remote: None,
            branch: None,
        }
    }
    #[test]
    fn merges_fetched_and_local_branches_into_the_current_checkout() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        for (key, value) in [
            ("user.name", "Test"),
            ("user.email", "test@example.com"),
            ("merge.ff", "true"),
            ("commit.gpgsign", "false"),
        ] {
            run(directory, &["config", key, value]).unwrap();
        }
        let local = "refs/heads/feature/中文";
        let remote = "refs/remotes/origin/feature/中文";
        run(directory, &["switch", "feature/中文"]).unwrap();
        std::fs::write(temp.path().join("file.txt"), "source\n").unwrap();
        fixture_commit(directory);
        let source = revision(directory, "HEAD").unwrap();
        run(directory, &["update-ref", remote, &source]).unwrap();
        run(directory, &["switch", "main"]).unwrap();
        let first = target(directory, "merge", remote);
        std::fs::write(temp.path().join("file.txt"), "working\n").unwrap();
        assert!(reference_action(directory, &first)
            .unwrap_err()
            .contains("储藏"));
        assert_eq!(
            std::fs::read_to_string(temp.path().join("file.txt")).unwrap(),
            "working\n"
        );
        run(directory, &["restore", "file.txt"]).unwrap();
        reference_action(directory, &first).unwrap();
        assert_eq!(revision(directory, "HEAD").unwrap(), source);
        assert_eq!(current_branch(directory).unwrap().as_deref(), Some("main"));

        std::fs::write(temp.path().join("main.txt"), "main change\n").unwrap();
        run(directory, &["add", "main.txt"]).unwrap();
        fixture_commit(directory);
        let previous_head = revision(directory, "HEAD").unwrap();
        run(directory, &["switch", "feature/中文"]).unwrap();
        std::fs::write(temp.path().join("file.txt"), "follow-up\n").unwrap();
        fixture_commit(directory);
        let source = revision(directory, "HEAD").unwrap();
        run(directory, &["switch", "main"]).unwrap();
        assert!(reference_action(directory, &first)
            .unwrap_err()
            .contains("当前分支或提交已改变"));
        reference_action(directory, &target(directory, "merge", local)).unwrap();
        assert_eq!(revision(directory, "HEAD^1").unwrap(), previous_head);
        assert_eq!(revision(directory, "HEAD^2").unwrap(), source);
        assert_eq!(revision(directory, local).unwrap(), source);

        std::fs::write(temp.path().join("file.txt"), "main conflict\n").unwrap();
        fixture_commit(directory);
        let before_conflict = revision(directory, "HEAD").unwrap();
        run(directory, &["switch", "feature/中文"]).unwrap();
        std::fs::write(temp.path().join("file.txt"), "source conflict\n").unwrap();
        fixture_commit(directory);
        run(directory, &["switch", "main"]).unwrap();
        let conflicting = target(directory, "merge", local);
        assert!(reference_action(directory, &conflicting).is_err());
        assert!(references(directory).unwrap().merge_in_progress);
        assert!(!run(directory, &["ls-files", "--unmerged"])
            .unwrap()
            .is_empty());
        assert_eq!(revision(directory, "HEAD").unwrap(), before_conflict);
        assert!(reference_action(directory, &conflicting)
            .unwrap_err()
            .contains("当前 Git 操作"));
        run(directory, &["merge", "--abort"]).unwrap();
        assert!(!references(directory).unwrap().merge_in_progress);
    }
    #[test]
    fn reference_catalog_and_history_separate_heads_tags_and_occupied_branches() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let _remote = remote_fixture(directory);
        run(directory, &["tag", "版本/一"]).unwrap();
        let worktree = temp.path().join("other tree");
        run(
            directory,
            &[
                "worktree",
                "add",
                "--",
                worktree.to_str().unwrap(),
                "feature/中文",
            ],
        )
        .unwrap();
        std::fs::write(temp.path().join("file.txt"), "new main\n").unwrap();
        fixture_commit(directory);
        let catalog = references(directory).unwrap();
        assert_eq!(catalog.current.as_deref(), Some("main"));
        let main = catalog
            .references
            .iter()
            .find(|item| item.full_name == "refs/heads/main")
            .unwrap();
        assert!(main.current);
        assert_eq!(main.ahead, Some(1));
        assert_eq!(main.behind, Some(0));
        let occupied = catalog
            .references
            .iter()
            .find(|item| item.full_name == "refs/heads/feature/中文")
            .unwrap();
        assert!(occupied.worktree.is_some());
        assert_eq!(
            history_at(directory, 0, Some("refs/tags/版本/一"))
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            history_at(directory, 0, Some("refs/heads/main"))
                .unwrap()
                .len(),
            2
        );
        assert!(history_at(directory, 0, Some("--all")).is_err());
        let mut rename = target(directory, "rename", "refs/heads/feature/中文");
        rename.name = Some("renamed".into());
        assert!(reference_action(directory, &rename)
            .unwrap_err()
            .contains("Worktree"));
        assert_eq!(
            references(worktree.to_str().unwrap()).unwrap().repository,
            catalog.repository
        );
    }
    #[test]
    fn reference_creation_rename_and_tracking_preserve_checkout_and_reject_stale_targets() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let _remote = remote_fixture(directory);
        let mut create = target(directory, "create", "HEAD");
        create.name = Some("feature/new/中文".into());
        reference_action(directory, &create).unwrap();
        assert_eq!(current_branch(directory).unwrap().as_deref(), Some("main"));
        assert!(reference_action(directory, &create).is_err());
        create.name = Some("--force".into());
        assert!(reference_action(directory, &create).is_err());
        let mut upstream = target(directory, "upstream", "refs/heads/feature/new/中文");
        upstream.remote = Some("origin".into());
        upstream.branch = Some("main".into());
        reference_action(directory, &upstream).unwrap();
        let mut rename = target(directory, "rename", &upstream.reference);
        rename.name = Some("renamed/中文".into());
        reference_action(directory, &rename).unwrap();
        assert_eq!(
            text(run(directory, &["config", "branch.renamed/中文.merge"]).unwrap()),
            "refs/heads/main"
        );
        let unset = target(directory, "upstream", "refs/heads/renamed/中文");
        reference_action(directory, &unset).unwrap();
        assert!(run(
            directory,
            &["config", "--get", "branch.renamed/中文.remote"]
        )
        .is_err());
        let mut stale = target(directory, "create", "HEAD");
        stale.name = Some("stale".into());
        std::fs::write(temp.path().join("file.txt"), "advance\n").unwrap();
        fixture_commit(directory);
        assert!(reference_action(directory, &stale)
            .unwrap_err()
            .contains("目标引用已改变"));
    }
    #[test]
    fn deletes_merged_local_branch_without_changing_checkout_index_or_remote_refs() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let remote = remote_fixture(directory);
        run(
            directory,
            &["branch", "--set-upstream-to=origin/main", "feature/中文"],
        )
        .unwrap();
        std::fs::write(temp.path().join("file.txt"), "staged edit\n").unwrap();
        run(directory, &["add", "file.txt"]).unwrap();
        std::fs::write(temp.path().join("file.txt"), "working edit\n").unwrap();
        let before = run(directory, &["status", "--porcelain=v1", "-z"]).unwrap();
        let initial_head = revision(directory, "HEAD").unwrap();
        let local = "refs/heads/feature/中文";
        let remote_ref = "refs/remotes/origin/main";
        let remote_oid = revision(directory, remote_ref).unwrap();

        reference_action(directory, &target(directory, "delete", local)).unwrap();

        assert!(revision(directory, local).is_err());
        assert!(run(
            directory,
            &["config", "--get", "branch.feature/中文.remote"]
        )
        .is_err());
        assert!(reference_action(directory, &target(directory, "delete", remote_ref)).is_err());
        assert!(
            reference_action(directory, &target(directory, "force_delete", remote_ref)).is_err()
        );
        assert_eq!(revision(directory, remote_ref).unwrap(), remote_oid);
        assert_eq!(
            revision(remote.path().to_str().unwrap(), "refs/heads/main").unwrap(),
            remote_oid
        );
        assert_eq!(current_branch(directory).unwrap().as_deref(), Some("main"));
        assert_eq!(revision(directory, "HEAD").unwrap(), initial_head);
        assert_eq!(
            run(directory, &["status", "--porcelain=v1", "-z"]).unwrap(),
            before
        );
    }

    #[test]
    fn branch_deletion_protects_checked_out_and_stale_refs_even_when_forced() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let worktree = temp.path().join("linked worktree");
        let local = "refs/heads/feature/中文";
        let current = "refs/heads/main";
        let unchanged_head = revision(directory, current).unwrap();
        let stale = target(directory, "delete", local);
        let worktree = worktree.to_str().unwrap();
        run(
            directory,
            &["worktree", "add", "--", worktree, "feature/中文"],
        )
        .unwrap();
        assert!(reference_action(directory, &stale).is_err());
        assert!(reference_action(directory, &target(directory, "delete", current)).is_err());
        let forced = target(directory, "force_delete", local);
        assert!(reference_action(directory, &forced).is_err());
        assert!(reference_action(directory, &target(directory, "force_delete", current)).is_err());

        std::fs::write(Path::new(worktree).join("file.txt"), "unmerged change\n").unwrap();
        fixture_commit(worktree);
        run(directory, &["worktree", "remove", "--", worktree]).unwrap();
        let unmerged = revision(directory, local).unwrap();
        assert!(reference_action(directory, &stale)
            .unwrap_err()
            .contains("目标引用已改变"));
        assert!(reference_action(directory, &forced)
            .unwrap_err()
            .contains("目标引用已改变"));
        let follow_up = tauri::async_runtime::block_on(git_reference_action(
            directory.into(),
            target(directory, "delete", local),
        ))
        .unwrap();
        assert!(matches!(
            follow_up,
            Some(ReferenceActionFollowUp::BranchUnmerged)
        ));
        assert_eq!(revision(directory, local).unwrap(), unmerged);
        reference_action(directory, &target(directory, "force_delete", local)).unwrap();
        assert!(revision(directory, local).is_err());
        assert_eq!(revision(directory, current).unwrap(), unchanged_head);
    }

    #[test]
    fn selected_branch_push_establishes_upstream_without_switching_or_forcing() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let remote = remote_fixture(directory);
        run(
            directory,
            &[
                "config",
                "remote.origin.fetch",
                "+refs/heads/main:refs/remotes/origin/main",
            ],
        )
        .unwrap();
        let mut push = target(directory, "push", "refs/heads/feature/中文");
        push.remote = Some("origin".into());
        push.branch = Some("published/中文".into());
        reference_action(directory, &push).unwrap();
        let catalog = references(directory).unwrap();
        let published = catalog
            .references
            .iter()
            .find(|item| item.full_name == "refs/heads/feature/中文")
            .unwrap();
        assert_eq!(published.ahead, Some(0));
        assert_eq!(published.behind, Some(0));
        assert_eq!(current_branch(directory).unwrap().as_deref(), Some("main"));
        assert_eq!(
            revision(remote.path().to_str().unwrap(), "refs/heads/published/中文").unwrap(),
            push.oid.clone().unwrap()
        );
        assert_eq!(
            text(run(directory, &["config", "branch.feature/中文.merge"]).unwrap()),
            "refs/heads/published/中文"
        );
        std::fs::write(temp.path().join("file.txt"), "advance main\n").unwrap();
        fixture_commit(directory);
        run(
            directory,
            &["push", "origin", "HEAD:refs/heads/published/中文"],
        )
        .unwrap();
        let push = target(directory, "push", "refs/heads/feature/中文");
        assert!(reference_action(directory, &push).is_err());
        assert_eq!(
            revision(remote.path().to_str().unwrap(), "refs/heads/published/中文").unwrap(),
            revision(directory, "HEAD").unwrap()
        );
    }
    #[test]
    fn selected_update_fast_forwards_and_reports_switch_after_divergence() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let remote = remote_fixture(directory);
        let other = tempfile::tempdir().unwrap();
        let other_dir = other.path().to_str().unwrap();
        run(other_dir, &["clone", remote.path().to_str().unwrap(), "."]).unwrap();
        set_upstream(directory, "feature/中文", "origin", "main").unwrap();
        std::fs::write(other.path().join("file.txt"), "remote\n").unwrap();
        fixture_commit(other_dir);
        branch_action(other_dir, "push", "main").unwrap();
        reference_action(
            directory,
            &target(directory, "update", "refs/heads/feature/中文"),
        )
        .unwrap();
        assert_eq!(
            current_branch(directory).unwrap().as_deref(),
            Some("feature/中文")
        );
        assert_eq!(
            revision(directory, "HEAD").unwrap(),
            revision(other_dir, "HEAD").unwrap()
        );
        std::fs::write(temp.path().join("file.txt"), "local fork\n").unwrap();
        fixture_commit(directory);
        std::fs::write(other.path().join("file.txt"), "remote fork\n").unwrap();
        fixture_commit(other_dir);
        branch_action(other_dir, "push", "main").unwrap();
        switch_branch(directory, "main", "feature/中文").unwrap();
        let update = target(directory, "update", "refs/heads/feature/中文");
        assert!(reference_action(directory, &update)
            .unwrap_err()
            .starts_with("已切换到 feature/中文，但更新失败："));
        assert_eq!(
            current_branch(directory).unwrap().as_deref(),
            Some("feature/中文")
        );
        assert_eq!(revision(directory, "HEAD").unwrap(), update.oid.unwrap());
    }
    #[test]
    fn non_current_update_fast_forwards_without_touching_the_working_tree() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let remote = remote_fixture(directory);
        let publisher = tempfile::tempdir().unwrap();
        let publisher_dir = publisher.path().to_str().unwrap();
        run(
            publisher_dir,
            &["clone", remote.path().to_str().unwrap(), "."],
        )
        .unwrap();
        let branch = "refs/heads/feature/中文";
        let update = target(directory, "update_without_switch", branch);
        assert!(reference_action(directory, &update)
            .unwrap_err()
            .contains("设置上游"));
        set_upstream(directory, "feature/中文", "origin", "main").unwrap();
        std::fs::write(publisher.path().join("file.txt"), "remote change\n").unwrap();
        fixture_commit(publisher_dir);
        branch_action(publisher_dir, "push", "main").unwrap();

        let file = temp.path().join("file.txt");
        std::fs::write(&file, "staged\n").unwrap();
        run(directory, &["add", "file.txt"]).unwrap();
        std::fs::write(&file, "working\n").unwrap();
        let before = run(directory, &["status", "--porcelain=v1"]).unwrap();
        let head = revision(directory, "HEAD").unwrap();
        reference_action(directory, &update).unwrap();
        let updated = revision(directory, branch).unwrap();
        assert_eq!(updated, revision(publisher_dir, "HEAD").unwrap());
        assert_eq!(
            updated,
            revision(directory, "refs/remotes/origin/main").unwrap()
        );
        assert_eq!(current_branch(directory).unwrap().as_deref(), Some("main"));
        assert_eq!(revision(directory, "HEAD").unwrap(), head);
        assert_eq!(
            text(run(directory, &["show", ":file.txt"]).unwrap()),
            "staged"
        );
        assert_eq!(std::fs::read_to_string(file).unwrap(), "working\n");
        assert_eq!(
            run(directory, &["status", "--porcelain=v1"]).unwrap(),
            before
        );
        assert!(reference_action(directory, &update)
            .unwrap_err()
            .contains("目标引用已改变"));
        reference_action(
            directory,
            &target(directory, "update_without_switch", branch),
        )
        .unwrap();
    }
    #[test]
    fn non_current_update_rejects_checked_out_and_diverged_branches() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let _remote = remote_fixture(directory);
        let branch = "refs/heads/feature/中文";
        set_upstream(directory, "feature/中文", "origin", "main").unwrap();
        let linked = tempfile::tempdir().unwrap();
        let linked_dir = linked.path().to_str().unwrap();
        run(directory, &["worktree", "add", linked_dir, "feature/中文"]).unwrap();
        let update = target(directory, "update_without_switch", branch);
        std::fs::write(temp.path().join("file.txt"), "remote change\n").unwrap();
        fixture_commit(directory);
        branch_action(directory, "push", "main").unwrap();
        assert!(reference_action(directory, &update)
            .unwrap_err()
            .contains("checked out"));
        assert_eq!(revision(linked_dir, "HEAD").unwrap(), update.oid.unwrap());
        let current = target(directory, "update_without_switch", "refs/heads/main");
        assert!(reference_action(directory, &current)
            .unwrap_err()
            .contains("checked out"));

        std::fs::write(linked.path().join("file.txt"), "local fork\n").unwrap();
        fixture_commit(linked_dir);
        run(directory, &["worktree", "remove", linked_dir]).unwrap();
        let diverged = target(directory, "update_without_switch", branch);
        assert!(reference_action(directory, &diverged)
            .unwrap_err()
            .contains("non-fast-forward"));
        assert_eq!(revision(directory, branch).unwrap(), diverged.oid.unwrap());
        assert_eq!(current_branch(directory).unwrap().as_deref(), Some("main"));
    }
    #[test]
    fn direct_comparison_combines_index_working_deletions_untracked_and_binary_files() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        std::fs::write(temp.path().join("deleted.txt"), "remove me\n").unwrap();
        std::fs::write(temp.path().join("binary.dat"), b"old\0bytes").unwrap();
        run(directory, &["add", "."]).unwrap();
        fixture_commit(directory);
        run(directory, &["tag", "comparison/base"]).unwrap();
        std::fs::write(temp.path().join("file.txt"), "staged\n").unwrap();
        run(directory, &["add", "file.txt"]).unwrap();
        std::fs::write(temp.path().join("file.txt"), "working\n").unwrap();
        std::fs::remove_file(temp.path().join("deleted.txt")).unwrap();
        std::fs::write(temp.path().join("binary.dat"), b"new\0bytes").unwrap();
        std::fs::write(temp.path().join("untracked 中文.txt"), "new text\n").unwrap();
        let before = run(directory, &["diff", "--cached"]).unwrap();
        let changes = working_comparison(directory, "refs/tags/comparison/base").unwrap();
        assert_eq!(changes.len(), 4);
        assert!(changes
            .iter()
            .any(|item| item.path == "deleted.txt" && item.index == "D"));
        assert!(changes.iter().any(|item| item.index == "?"));
        let patch = diff(
            directory,
            "file.txt",
            "reference-working",
            Some("refs/tags/comparison/base"),
            None,
            false,
        )
        .unwrap()
        .text;
        assert!(
            patch.contains("-main") && patch.contains("+working") && !patch.contains("+staged")
        );
        assert!(diff(
            directory,
            "binary.dat",
            "reference-working",
            Some("refs/tags/comparison/base"),
            None,
            false,
        )
        .unwrap()
        .text
        .contains("Binary files"));
        assert!(diff(
            directory,
            "untracked 中文.txt",
            "working",
            None,
            None,
            false
        )
        .unwrap()
        .text
        .contains("+new text"));
        assert_eq!(run(directory, &["diff", "--cached"]).unwrap(), before);
    }
    #[test]
    fn full_file_diff_includes_first_and_last_lines_and_falls_back_for_large_files() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let path = temp.path().join("file.txt");
        run(directory, &["config", "diff.context", "3"]).unwrap();
        let numbered = |count| {
            (1..=count)
                .map(|line| format!("Line {line}\n"))
                .collect::<String>()
        };
        let small = numbered(80);
        let large = numbered(DIFF_LINE_LIMIT + 30);
        std::fs::write(&path, &small).unwrap();
        std::fs::write(temp.path().join("large.txt"), &large).unwrap();
        run(directory, &["add", "--", "file.txt", "large.txt"]).unwrap();
        fixture_commit(directory);
        run(directory, &["tag", "base/full-file"]).unwrap();
        std::fs::write(&path, small.replace("Line 40\n", "New line 40\n")).unwrap();

        let result = diff(directory, "file.txt", "working", None, None, true).unwrap();
        assert!(result.full_file && !result.truncated);
        assert!(result.text.contains("@@ -1,80 +1,80 @@"));
        assert!(result.text.contains("\n Line 1\n") && result.text.ends_with("\n Line 80"));
        let compact = diff(directory, "file.txt", "working", None, None, false).unwrap();
        assert!(!compact.full_file && !compact.text.contains("\n Line 1\n"));
        run(directory, &["add", "--", "file.txt"]).unwrap();
        for (mode, reference) in [
            ("staged", None),
            ("reference-working", Some("base/full-file")),
        ] {
            let result = diff(directory, "file.txt", mode, reference, None, true).unwrap();
            assert!(result.full_file && result.text.ends_with("\n Line 80"));
        }
        fixture_commit(directory);
        for (mode, reference) in [("commit", "HEAD"), ("compare", "base/full-file")] {
            let result = diff(directory, "file.txt", mode, Some(reference), None, true).unwrap();
            assert!(result.full_file && result.text.ends_with("\n Line 80"));
        }

        let final_line = format!("Line {}\n", DIFF_LINE_LIMIT + 30);
        std::fs::write(
            temp.path().join("large.txt"),
            large.replace(&final_line, "New end\n"),
        )
        .unwrap();
        let result = diff(directory, "large.txt", "working", None, None, true).unwrap();
        assert!(!result.full_file && !result.truncated);
        assert!(result.text.ends_with("\n+New end"));
    }

    #[test]
    fn commit_files_preserve_rename_paths_and_open_a_single_rename_diff() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let first = files_at(directory, "HEAD", false).unwrap();
        assert_eq!(first[0].path, "file.txt");
        assert_eq!(first[0].index, "A");
        std::fs::write(temp.path().join("before.js"), "export const value = 1;\n").unwrap();
        run(directory, &["add", "before.js"]).unwrap();
        fixture_commit(directory);
        run(directory, &["config", "diff.renames", "false"]).unwrap();
        run(directory, &["config", "core.quotePath", "false"]).unwrap();
        run(directory, &["mv", "--", "before.js", "新文档.md"]).unwrap();
        run(directory, &["rm", "--", "file.txt"]).unwrap();
        fixture_commit(directory);
        let changes = files_at(directory, "HEAD", false).unwrap();
        assert_eq!(changes.len(), 2);
        assert!(changes
            .iter()
            .any(|change| change.path == "file.txt" && change.index == "D"));
        let renamed = changes
            .iter()
            .find(|change| change.path == "新文档.md")
            .unwrap();
        assert_eq!(renamed.index, "R");
        assert_eq!(renamed.original.as_deref(), Some("before.js"));
        let patch = diff(
            directory,
            &renamed.path,
            "commit",
            Some("HEAD"),
            renamed.original.as_deref(),
            false,
        )
        .unwrap()
        .text;
        assert!(patch.contains("rename from before.js\nrename to 新文档.md"));
        assert_eq!(patch.matches("diff --git ").count(), 1);
        assert!(
            diff(directory, "file.txt", "commit", Some("HEAD"), None, false)
                .unwrap()
                .text
                .contains("deleted file mode")
        );
    }
    #[test]
    fn history_retains_multiline_messages_metadata_and_page_offsets() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let parent = revision(directory, "HEAD").unwrap();
        let message = "feat: show commit details\n\nShow full messages and changed files.\n显示完整提交信息和变动文件。\n\n- Preserve paragraphs, <tags> and \u{1f} separators.";
        std::fs::write(temp.path().join("file.txt"), "changed\n").unwrap();
        run(
            directory,
            &[
                "-c",
                "user.name=Test Author",
                "-c",
                "user.email=test@example.com",
                "commit",
                "--no-gpg-sign",
                "--cleanup=verbatim",
                "-am",
                message,
            ],
        )
        .unwrap();
        let id = revision(directory, "HEAD").unwrap();
        let commits = history(directory, 0).unwrap();
        assert_eq!(commits.len(), 2);
        assert_eq!(commits[0].id, id);
        assert_eq!(commits[0].subject, "feat: show commit details");
        assert_eq!(commits[0].message, message);
        assert_eq!(commits[0].author, "Test Author");
        assert!(!commits[0].timestamp.is_empty());
        assert_eq!(commits[0].parents, vec![parent.clone()]);
        assert!(commits[1].parents.is_empty());
        assert_eq!(commits[1].message, "fixture");
        let older = history(directory, 1).unwrap();
        assert_eq!(older.len(), 1);
        assert_eq!(older[0].id, parent);
        assert!(history(directory, 2).unwrap().is_empty());
    }

    #[test]
    fn branch_history_marks_commits_reachable_from_the_current_checkout() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let common = revision(directory, "HEAD").unwrap();
        run(directory, &["switch", "feature/中文"]).unwrap();
        std::fs::write(temp.path().join("file.txt"), "merged change\n").unwrap();
        fixture_commit(directory);
        let merged = revision(directory, "HEAD").unwrap();
        run(directory, &["switch", "main"]).unwrap();
        run(
            directory,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "merge",
                "--no-ff",
                "--no-edit",
                "--no-gpg-sign",
                "feature/中文",
            ],
        )
        .unwrap();
        run(directory, &["switch", "feature/中文"]).unwrap();
        std::fs::write(temp.path().join("file.txt"), "pending change\n").unwrap();
        fixture_commit(directory);
        let pending = revision(directory, "HEAD").unwrap();
        run(
            directory,
            &["update-ref", "refs/remotes/origin/topic", &pending],
        )
        .unwrap();
        run(directory, &["switch", "main"]).unwrap();

        for branch in ["refs/heads/feature/中文", "refs/remotes/origin/topic"] {
            let commits = history_at(directory, 0, Some(branch)).unwrap();
            assert_eq!(
                commits
                    .iter()
                    .map(|item| (&item.id, item.in_current_branch))
                    .collect::<Vec<_>>(),
                [
                    (&pending, Some(false)),
                    (&merged, Some(true)),
                    (&common, Some(true))
                ],
            );
            let older = history_at(directory, 1, Some(branch)).unwrap();
            assert_eq!(older[0].id, merged);
            assert_eq!(older[0].in_current_branch, Some(true));
        }
        assert!(history_at(directory, 0, Some("refs/heads/main"))
            .unwrap()
            .iter()
            .all(|commit| commit.in_current_branch.is_none()));
        run(directory, &["switch", "--detach", &common]).unwrap();
        assert!(history_at(directory, 0, Some("refs/heads/feature/中文"))
            .unwrap()
            .iter()
            .all(|commit| commit.in_current_branch.is_none()));
    }

    #[test]
    fn history_reports_oversized_messages_instead_of_partial_records() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let path = temp.path().join(".git/large-message.txt");
        std::fs::write(&path, "x".repeat(LIMIT + 1)).unwrap();
        run(
            directory,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "--no-gpg-sign",
                "--allow-empty",
                "-F",
                path.to_str().unwrap(),
            ],
        )
        .unwrap();
        assert_eq!(
            history(directory, 0).err().unwrap(),
            "提交信息过大，请在终端中查看 git log。"
        );
    }

    fn branch_fixture() -> tempfile::TempDir {
        let temp = tempfile::tempdir().unwrap();
        let directory = temp.path().to_str().unwrap();
        run(directory, &["init", "--initial-branch=main"]).unwrap();
        run(directory, &["config", "core.autocrlf", "false"]).unwrap();
        std::fs::write(temp.path().join("file.txt"), "main\n").unwrap();
        run(directory, &["add", "."]).unwrap();
        fixture_commit(directory);
        run(directory, &["branch", "feature/中文"]).unwrap();
        temp
    }

    #[test]
    fn changes_respect_project_ignores_before_paging_and_keep_raw_status() {
        let temp = branch_fixture();
        let root = temp.path();
        let repo = root.to_str().unwrap();
        let sub = root.join("sub");
        let target = sub.join("target/classes");
        std::fs::create_dir_all(&target).unwrap();
        for i in 0..=status::PAGE_SIZE {
            std::fs::write(target.join(format!("{i}.class")), "data").unwrap();
        }
        for name in [
            "changed.log",
            "keep.log",
            "已删除 文件.log",
            "global.txt",
            "visible.txt",
        ] {
            std::fs::write(sub.join(name), name).unwrap();
        }
        run(repo, &["add", "sub"]).unwrap();
        fixture_commit(repo);
        std::fs::remove_dir_all(sub.join("target")).unwrap();
        std::fs::write(root.join(".gitignore"), "target/\n").unwrap();
        std::fs::write(root.join(".git/info/exclude"), "global.txt\n").unwrap();
        std::fs::write(sub.join(".gitignore"), "*.log\n!keep.log\n").unwrap();
        for name in ["changed.log", "keep.log", "global.txt", "ignored.log"] {
            std::fs::write(sub.join(name), "new").unwrap();
        }
        run(repo, &["rm", "sub/已删除 文件.log"]).unwrap();
        run(repo, &["mv", "sub/visible.txt", "sub/renamed.log"]).unwrap();
        let dir = sub.to_str().unwrap();
        let view = read_snapshot(dir, true, 1, true).unwrap();
        assert_eq!(view.hidden_ignored, status::PAGE_SIZE + 3);
        assert!(view.page.is_none());
        assert_eq!(view.changes.len(), 4, "{:?}", view.changes);
        for name in [".gitignore", "keep.log", "global.txt", "renamed.log"] {
            assert!(view.changes.iter().any(|c| c.path == format!("sub/{name}")));
        }
        let full = snapshot_page(dir, true, 0).unwrap();
        assert_eq!(full.page.unwrap().total, view.hidden_ignored + 4);
        assert!(snapshot(repo).unwrap().truncated);
        assert_eq!(
            text(
                run(
                    repo,
                    &["diff", "--cached", "--name-only", "--", "sub/target"]
                )
                .unwrap()
            ),
            ""
        );
    }

    #[test]
    fn changes_respect_ignores_without_head() {
        let temp = tempfile::tempdir().unwrap();
        let repo = temp.path().to_str().unwrap();
        run(repo, &["init"]).unwrap();
        std::fs::write(temp.path().join(".gitignore"), "*.log\n").unwrap();
        std::fs::write(temp.path().join("a.log"), "tracked").unwrap();
        run(repo, &["add", "-f", "a.log"]).unwrap();
        let view = read_snapshot(repo, true, 0, true).unwrap();
        assert_eq!(view.hidden_ignored, 1);
        assert_eq!(view.changes.len(), 1);
        assert_eq!(view.changes[0].path, ".gitignore");
    }

    #[test]
    fn selected_snapshot_scopes_changes_before_the_limit() {
        let repository = branch_fixture();
        let project = repository.path().join("selected");
        std::fs::create_dir(&project).unwrap();
        std::fs::write(project.join("new.txt"), "selected\n").unwrap();
        for n in 0..2001 {
            std::fs::write(repository.path().join(format!("outside-{n:04}.txt")), "").unwrap();
        }
        let all = snapshot(repository.path().to_str().unwrap()).unwrap();
        let selected = snapshot_in(project.to_str().unwrap(), true).unwrap();
        assert!(all.truncated);
        assert!(!selected.truncated);
        assert_eq!(selected.root, all.root);
        assert_eq!(selected.head, all.head);
        assert_eq!(selected.changes.len(), 1);
        assert_eq!(selected.changes[0].path, "selected/new.txt");
    }
    fn fixture_commit(directory: &str) {
        run(
            directory,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "--no-gpg-sign",
                "-am",
                "fixture",
            ],
        )
        .unwrap();
    }
    fn rollback_target(directory: &str, path: &str) -> (Change, Option<String>) {
        let mut snapshot = snapshot(directory).unwrap();
        let change = snapshot.changes.remove(
            snapshot
                .changes
                .iter()
                .position(|change| change.path == path)
                .unwrap(),
        );
        (change, snapshot.head)
    }
    #[test]
    fn rollback_restores_staged_and_working_content_without_touching_other_files() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        std::fs::write(temp.path().join("file.txt"), "staged\n").unwrap();
        run(directory, &["add", "file.txt"]).unwrap();
        std::fs::write(temp.path().join("file.txt"), "working\n").unwrap();
        std::fs::write(temp.path().join("keep.txt"), "keep\n").unwrap();
        let (change, head) = rollback_target(directory, "file.txt");
        rollback_file(directory, &change, head.as_deref()).unwrap();
        assert_eq!(
            std::fs::read_to_string(temp.path().join("file.txt")).unwrap(),
            "main\n"
        );
        assert_eq!(
            text(run(directory, &["show", ":file.txt"]).unwrap()),
            "main"
        );
        assert_eq!(snapshot(directory).unwrap().changes.len(), 1);
        assert_eq!(
            std::fs::read_to_string(temp.path().join("keep.txt")).unwrap(),
            "keep\n"
        );
        std::fs::remove_file(temp.path().join("file.txt")).unwrap();
        run(directory, &["add", "file.txt"]).unwrap();
        let (change, head) = rollback_target(directory, "file.txt");
        rollback_file(directory, &change, head.as_deref()).unwrap();
        assert_eq!(
            std::fs::read_to_string(temp.path().join("file.txt")).unwrap(),
            "main\n"
        );
    }
    #[test]
    fn rollback_removes_added_files_with_literal_names_and_supports_unborn_repositories() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        for staged in [false, true] {
            let name = "-中文 [file].txt";
            std::fs::write(temp.path().join(name), "new\n").unwrap();
            if staged {
                run(directory, &["add", "--", name]).unwrap();
            }
            let (change, head) = rollback_target(directory, name);
            rollback_file(directory, &change, head.as_deref()).unwrap();
            assert!(!temp.path().join(name).exists());
            assert!(snapshot(directory).unwrap().changes.is_empty());
        }
        let unborn = tempfile::tempdir().unwrap();
        let directory = unborn.path().to_str().unwrap();
        run(directory, &["init", "--initial-branch=main"]).unwrap();
        std::fs::write(unborn.path().join("new.txt"), "new").unwrap();
        run(directory, &["add", "new.txt"]).unwrap();
        let (change, head) = rollback_target(directory, "new.txt");
        assert!(head.is_none());
        rollback_file(directory, &change, None).unwrap();
        assert!(!unborn.path().join("new.txt").exists());
        assert!(snapshot(directory).unwrap().changes.is_empty());
    }
    #[test]
    fn rollback_restores_renames_and_rejects_stale_state_or_commits() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        run(directory, &["mv", "file.txt", "renamed 中文.txt"]).unwrap();
        let (change, head) = rollback_target(directory, "renamed 中文.txt");
        assert_eq!(change.original.as_deref(), Some("file.txt"));
        rollback_file(directory, &change, head.as_deref()).unwrap();
        assert!(!temp.path().join("renamed 中文.txt").exists());
        assert_eq!(
            std::fs::read_to_string(temp.path().join("file.txt")).unwrap(),
            "main\n"
        );
        std::fs::write(temp.path().join("file.txt"), "keep\n").unwrap();
        let (change, head) = rollback_target(directory, "file.txt");
        run(directory, &["add", "file.txt"]).unwrap();
        assert!(rollback_file(directory, &change, head.as_deref())
            .unwrap_err()
            .contains("文件状态已改变"));
        let (change, head) = rollback_target(directory, "file.txt");
        fixture_commit(directory);
        assert!(rollback_file(directory, &change, head.as_deref())
            .unwrap_err()
            .contains("当前提交已改变"));
        assert_eq!(
            std::fs::read_to_string(temp.path().join("file.txt")).unwrap(),
            "keep\n"
        );
    }
    #[test]
    fn rollback_rejects_paths_outside_selected_directory_and_directory_targets() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let selected = temp.path().join("selected");
        std::fs::create_dir(&selected).unwrap();
        std::fs::write(temp.path().join("file.txt"), "keep\n").unwrap();
        let (change, head) = rollback_target(directory, "file.txt");
        assert!(
            rollback_file(selected.to_str().unwrap(), &change, head.as_deref())
                .unwrap_err()
                .contains("所选目录")
        );
        for path in ["../escape", ".git/config", "", directory] {
            assert!(rollback_path(temp.path(), temp.path(), path).is_err());
        }
        run(directory, &["rm", "--force", "file.txt"]).unwrap();
        std::fs::create_dir(temp.path().join("file.txt")).unwrap();
        std::fs::write(temp.path().join("file.txt/keep.txt"), "keep").unwrap();
        let (change, head) = rollback_target(directory, "file.txt");
        assert!(rollback_file(directory, &change, head.as_deref()).is_err());
        assert!(temp.path().join("file.txt/keep.txt").exists());
    }
    #[test]
    fn rollback_rejects_links_submodules_and_rename_collisions() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        run(directory, &["mv", "file.txt", "new.txt"]).unwrap();
        std::fs::write(temp.path().join("file.txt"), "keep new original\n").unwrap();
        let (change, head) = rollback_target(directory, "new.txt");
        assert!(rollback_file(directory, &change, head.as_deref()).is_err());
        assert_eq!(
            std::fs::read_to_string(temp.path().join("file.txt")).unwrap(),
            "keep new original\n"
        );
        let commit = revision(directory, "HEAD").unwrap();
        let blob = text(run(directory, &["rev-parse", "HEAD:file.txt"]).unwrap());
        for (mode, object) in [("120000", blob.as_str()), ("160000", commit.as_str())] {
            run(
                directory,
                &[
                    "update-index",
                    "--add",
                    "--cacheinfo",
                    mode,
                    object,
                    "special",
                ],
            )
            .unwrap();
            let (change, head) = rollback_target(directory, "special");
            assert!(rollback_file(directory, &change, head.as_deref())
                .unwrap_err()
                .contains("链接和子模块"));
        }
    }
    #[test]
    fn rollback_requires_unchanged_bytes_and_index_even_when_status_matches() {
        for scenario in ["tracked", "untracked", "index"] {
            let temp = branch_fixture();
            let directory = temp.path().to_str().unwrap();
            let tracked = temp.path().join("file.txt");
            let untracked = temp.path().join("scratch.txt");
            std::fs::write(&tracked, "stage A").unwrap();
            run(directory, &["add", "--", "file.txt"]).unwrap();
            for path in [&tracked, &untracked] {
                std::fs::write(path, "shown").unwrap();
            }
            let shown = snapshot(directory).unwrap();
            let check =
                |token| checked_rollback(directory, &shown.changes, shown.head.as_deref(), token);
            let token = check(None).unwrap();
            if scenario == "index" {
                std::fs::write(&tracked, "stage B").unwrap();
                run(directory, &["add", "--", "file.txt"]).unwrap();
                std::fs::write(&tracked, "shown").unwrap();
            } else {
                std::fs::write(
                    if scenario == "tracked" {
                        &tracked
                    } else {
                        &untracked
                    },
                    "later",
                )
                .unwrap();
            }
            assert_eq!(snapshot(directory).unwrap().changes, shown.changes);
            assert!(check(Some(&token)).is_err());
            assert_eq!(
                std::fs::read_to_string(&tracked).unwrap(),
                if scenario == "tracked" {
                    "later"
                } else {
                    "shown"
                }
            );
            assert_eq!(
                std::fs::read_to_string(&untracked).unwrap(),
                if scenario == "untracked" {
                    "later"
                } else {
                    "shown"
                }
            );
        }
    }

    #[test]
    fn rollback_batch_restores_only_selected_changes() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let file = temp.path().join("file.txt");
        let renamed = "renamed 中文.txt";
        let staged = "-new [staged].txt";
        let untracked = "-新增 [untracked].txt";
        run(directory, &["mv", "file.txt", renamed]).unwrap();
        for path in [staged, untracked, "keep.txt"] {
            std::fs::write(temp.path().join(path), "fixture\n").unwrap();
        }
        run(directory, &["add", "--", staged]).unwrap();
        let current = snapshot(directory).unwrap();
        let selected: Vec<_> = current
            .changes
            .into_iter()
            .filter(|change| change.path != "keep.txt")
            .collect();
        assert_eq!(selected.len(), 3);
        rollback_files(directory, &selected, current.head.as_deref()).unwrap();
        assert_eq!(std::fs::read_to_string(file).unwrap(), "main\n");
        for path in [renamed, staged, untracked] {
            assert!(!temp.path().join(path).exists(), "{path}");
        }
        assert_eq!(
            text(run(directory, &["status", "--porcelain=v1"]).unwrap()),
            "?? keep.txt"
        );
    }
    #[test]
    fn rollback_batch_preflights_every_path_before_writes() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let nested = temp.path().join("nested");
        std::fs::create_dir(&nested).unwrap();
        let selected_file = nested.join("selected.txt");
        std::fs::write(&selected_file, "selected\n").unwrap();
        std::fs::write(temp.path().join("file.txt"), "keep existing edit\n").unwrap();
        let (untracked, head) = rollback_target(directory, "nested/selected.txt");
        let (tracked, _) = rollback_target(directory, "file.txt");
        let targets = [untracked.clone(), tracked.clone()];
        assert!(
            rollback_files(nested.to_str().unwrap(), &targets, head.as_deref())
                .unwrap_err()
                .contains("所选目录")
        );
        assert!(selected_file.exists());
        run(directory, &["add", "file.txt"]).unwrap();
        assert!(rollback_files(directory, &targets, head.as_deref())
            .unwrap_err()
            .contains("文件状态已改变"));
        assert!(selected_file.exists());
        assert!(
            rollback_files(directory, &[untracked.clone(), untracked], head.as_deref()).is_err()
        );
        assert!(selected_file.exists());
        assert_eq!(
            text(run(directory, &["show", ":file.txt"]).unwrap()),
            "keep existing edit"
        );
    }
    #[test]
    fn branch_picker_lists_only_local_branches_and_switches_from_detached_head() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        run(directory, &["tag", "tag-only"]).unwrap();
        run(
            directory,
            &["update-ref", "refs/remotes/origin/remote-only", "HEAD"],
        )
        .unwrap();
        assert_eq!(
            branches(directory).unwrap().local,
            vec!["feature/中文", "main"]
        );
        switch_branch(directory, "feature/中文", "main").unwrap();
        assert_eq!(
            current_branch(directory).unwrap().as_deref(),
            Some("feature/中文")
        );
        run(directory, &["checkout", "--detach"]).unwrap();
        let detached = current_branch(directory).unwrap().unwrap();
        switch_branch(directory, "main", &detached).unwrap();
        assert_eq!(current_branch(directory).unwrap().as_deref(), Some("main"));
    }
    #[test]
    fn branch_switch_preserves_conflicting_changes_and_rejects_stale_or_nonlocal_targets() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        switch_branch(directory, "feature/中文", "main").unwrap();
        std::fs::write(temp.path().join("file.txt"), "feature\n").unwrap();
        fixture_commit(directory);
        switch_branch(directory, "main", "feature/中文").unwrap();
        for target in ["--discard-changes", "HEAD~1", "missing", "origin/main"] {
            assert!(switch_branch(directory, target, "main").is_err());
        }
        assert!(switch_branch(directory, "feature/中文", "stale").is_err());
        std::fs::write(temp.path().join("file.txt"), "unsaved work\n").unwrap();
        assert!(switch_branch(directory, "feature/中文", "main").is_err());
        assert_eq!(
            std::fs::read_to_string(temp.path().join("file.txt")).unwrap(),
            "unsaved work\n"
        );
        assert_eq!(current_branch(directory).unwrap().as_deref(), Some("main"));
    }
    #[test]
    fn branch_switch_respects_worktree_ownership_and_unborn_repositories() {
        let empty = tempfile::tempdir().unwrap();
        let directory = empty.path().to_str().unwrap();
        assert!(branches(directory).unwrap().current.is_none());
        run(directory, &["init", "--initial-branch=main"]).unwrap();
        let unborn = branches(directory).unwrap();
        assert_eq!(unborn.current.as_deref(), Some("main"));
        assert!(unborn.local.is_empty());
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let worktree = temp.path().join("linked");
        run(
            directory,
            &[
                "worktree",
                "add",
                worktree.to_str().unwrap(),
                "feature/中文",
            ],
        )
        .unwrap();
        assert!(switch_branch(directory, "feature/中文", "main").is_err());
        run(directory, &["branch", "other"]).unwrap();
        switch_branch(worktree.to_str().unwrap(), "other", "feature/中文").unwrap();
        assert_eq!(current_branch(directory).unwrap().as_deref(), Some("main"));
        assert_eq!(
            current_branch(worktree.to_str().unwrap())
                .unwrap()
                .as_deref(),
            Some("other")
        );
    }
    #[test]
    fn remote_url_prefers_origin_fetch_and_handles_missing_remotes() {
        let temp = tempfile::tempdir().unwrap();
        let directory = temp.path().to_str().unwrap();
        assert_eq!(
            remote_url(directory).unwrap_err(),
            "当前目录不是 Git 仓库。"
        );
        run(directory, &["init", "-q"]).unwrap();
        assert_eq!(
            remote_url(directory).unwrap_err(),
            "此工作目录没有配置 Git 远程仓库。"
        );
        let mirror = "git@code.example:team/mirror.git";
        run(directory, &["remote", "add", "mirror", mirror]).unwrap();
        assert_eq!(remote_url(directory).unwrap(), mirror);
        run(
            directory,
            &[
                "remote",
                "add",
                "origin",
                "https://user:key@code.example:8443/team/repo.git?token=secret",
            ],
        )
        .unwrap();
        run(
            directory,
            &["remote", "set-url", "--push", "origin", mirror],
        )
        .unwrap();
        let child = temp.path().join("sub directory");
        std::fs::create_dir(&child).unwrap();
        assert_eq!(
            remote_url(child.to_str().unwrap()).unwrap(),
            "https://code.example:8443/team/repo.git"
        );
        run(directory, &["config", "--unset", "remote.origin.url"]).unwrap();
        assert!(remote_url(directory).is_err());
    }

    #[test]
    fn remote_url_omits_secrets_and_preserves_ssh_logins() {
        for (input, expected) in [
            (
                "ssh://git:secret@host:2222/team/a.git#key",
                "ssh://git@host:2222/team/a.git",
            ),
            ("https://token@host/org/a.git", "https://host/org/a.git"),
            ("git@host:group/sub/repo.git", "git@host:group/sub/repo.git"),
            ("git@[::1]:team/repo.git", "git@[::1]:team/repo.git"),
            ("/tmp/local repo.git", "/tmp/local repo.git"),
        ] {
            assert_eq!(copyable_remote_url(input).as_deref(), Some(expected));
        }
        for input in [
            "",
            "https://token@",
            "https:/user:token@host/repo.git",
            "user:password@host:team/repo.git",
            "   --remote",
            "  ",
            "ext::command",
            "git@host:a.git\nsecret",
        ] {
            assert!(copyable_remote_url(input).is_none());
        }
    }

    fn remote_fixture(directory: &str) -> tempfile::TempDir {
        let remote = tempfile::tempdir().unwrap();
        run(
            remote.path().to_str().unwrap(),
            &["init", "--bare", "--initial-branch=main"],
        )
        .unwrap();
        run(
            directory,
            &["remote", "add", "origin", remote.path().to_str().unwrap()],
        )
        .unwrap();
        run(directory, &["push", "--set-upstream", "origin", "main"]).unwrap();
        remote
    }
    #[test]
    fn remote_listing_reads_unfetched_heads_and_keeps_partial_failures_visible() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let _remote = remote_fixture(directory);
        run(
            directory,
            &["push", "origin", "feature/中文:refs/heads/remote/中文"],
        )
        .unwrap();
        run(
            directory,
            &["update-ref", "-d", "refs/remotes/origin/remote/中文"],
        )
        .unwrap();
        run(
            directory,
            &[
                "remote",
                "add",
                "unavailable",
                temp.path().join("missing").to_str().unwrap(),
            ],
        )
        .unwrap();
        let listed = remote_branches(directory).unwrap();
        assert_eq!(
            listed
                .branches
                .iter()
                .map(|b| b.branch.as_str())
                .collect::<Vec<_>>(),
            vec!["main", "remote/中文"]
        );
        assert_eq!(listed.errors.len(), 1);
        assert!(listed.errors[0].starts_with("unavailable:"));
        assert!(run(
            directory,
            &["show-ref", "--verify", "refs/remotes/origin/remote/中文"]
        )
        .is_err());
        assert!(!branches(directory)
            .unwrap()
            .local
            .contains(&"remote/中文".into()));
    }
    #[test]
    fn remote_switch_creates_tracking_and_rejects_collisions_stale_targets_and_conflicts() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        let _remote = remote_fixture(directory);
        switch_branch(directory, "feature/中文", "main").unwrap();
        std::fs::write(temp.path().join("file.txt"), "remote change\n").unwrap();
        fixture_commit(directory);
        run(
            directory,
            &["push", "origin", "HEAD:refs/heads/remote/中文"],
        )
        .unwrap();
        switch_branch(directory, "main", "feature/中文").unwrap();
        assert!(switch_remote_branch(directory, "origin", "remote/中文", "stale").is_err());
        assert!(switch_remote_branch(directory, "--force", "main", "main").is_err());
        assert!(switch_remote_branch(directory, "origin", "--force", "main").is_err());
        std::fs::write(temp.path().join("file.txt"), "keep draft\n").unwrap();
        assert!(switch_remote_branch(directory, "origin", "remote/中文", "main").is_err());
        assert_eq!(
            std::fs::read_to_string(temp.path().join("file.txt")).unwrap(),
            "keep draft\n"
        );
        assert!(!branches(directory)
            .unwrap()
            .local
            .contains(&"remote/中文".into()));
        run(directory, &["restore", "file.txt"]).unwrap();
        run(
            directory,
            &[
                "config",
                "remote.origin.fetch",
                "+refs/heads/main:refs/remotes/origin/main",
            ],
        )
        .unwrap();
        switch_remote_branch(directory, "origin", "remote/中文", "main").unwrap();
        assert_eq!(
            current_branch(directory).unwrap().as_deref(),
            Some("remote/中文")
        );
        assert_eq!(
            text(run(directory, &["config", "branch.remote/中文.merge"]).unwrap()),
            "refs/heads/remote/中文"
        );
        switch_branch(directory, "main", "remote/中文").unwrap();
        switch_remote_branch(directory, "origin", "remote/中文", "main").unwrap();
        switch_branch(directory, "main", "remote/中文").unwrap();
        run(
            directory,
            &["config", "branch.remote/中文.merge", "refs/heads/other"],
        )
        .unwrap();
        assert!(switch_remote_branch(directory, "origin", "remote/中文", "main").is_err());
    }
    #[test]
    fn pull_preserves_unrelated_staged_working_and_untracked_changes() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        std::fs::write(temp.path().join("local.txt"), "original\n").unwrap();
        run(directory, &["add", "local.txt"]).unwrap();
        fixture_commit(directory);
        let remote = remote_fixture(directory);
        let other = tempfile::tempdir().unwrap();
        let other_dir = other.path().to_str().unwrap();
        run(other_dir, &["clone", remote.path().to_str().unwrap(), "."]).unwrap();
        std::fs::write(temp.path().join("local.txt"), "staged\n").unwrap();
        run(directory, &["add", "local.txt"]).unwrap();
        std::fs::write(temp.path().join("local.txt"), "working\n").unwrap();
        std::fs::write(temp.path().join("untracked.txt"), "untracked\n").unwrap();
        let index = run(directory, &["diff", "--cached"]).unwrap();
        let before = revision(directory, "HEAD").unwrap();
        branch_action(directory, "pull", "main").unwrap();
        assert_eq!(revision(directory, "HEAD").unwrap(), before);
        std::fs::write(other.path().join("file.txt"), "remote change\n").unwrap();
        fixture_commit(other_dir);
        branch_action(other_dir, "push", "main").unwrap();
        branch_action(directory, "pull", "main").unwrap();
        assert_eq!(
            revision(directory, "HEAD").unwrap(),
            revision(other_dir, "HEAD").unwrap()
        );
        assert_eq!(
            std::fs::read_to_string(temp.path().join("file.txt")).unwrap(),
            "remote change\n"
        );
        assert_eq!(run(directory, &["diff", "--cached"]).unwrap(), index);
        assert_eq!(
            std::fs::read_to_string(temp.path().join("local.txt")).unwrap(),
            "working\n"
        );
        assert_eq!(
            std::fs::read_to_string(temp.path().join("untracked.txt")).unwrap(),
            "untracked\n"
        );
    }
    #[test]
    fn pull_rejects_overwriting_staged_working_or_untracked_files_without_autostash() {
        for kind in ["staged", "working", "untracked"] {
            let temp = branch_fixture();
            let directory = temp.path().to_str().unwrap();
            let remote = remote_fixture(directory);
            let other = tempfile::tempdir().unwrap();
            let other_dir = other.path().to_str().unwrap();
            run(other_dir, &["clone", remote.path().to_str().unwrap(), "."]).unwrap();
            std::fs::write(other.path().join("file.txt"), "remote change\n").unwrap();
            std::fs::write(other.path().join("new.txt"), "remote addition\n").unwrap();
            run(other_dir, &["add", "new.txt"]).unwrap();
            fixture_commit(other_dir);
            branch_action(other_dir, "push", "main").unwrap();
            let path = if kind == "untracked" {
                "new.txt"
            } else {
                "file.txt"
            };
            std::fs::write(temp.path().join(path), "local change\n").unwrap();
            if kind == "staged" {
                run(directory, &["add", path]).unwrap();
            }
            run(directory, &["config", "merge.autostash", "true"]).unwrap();
            let index = run(directory, &["diff", "--cached"]).unwrap();
            let before = revision(directory, "HEAD").unwrap();
            assert!(branch_action(directory, "pull", "main").is_err());
            assert_eq!(revision(directory, "HEAD").unwrap(), before);
            assert_eq!(run(directory, &["diff", "--cached"]).unwrap(), index);
            assert_eq!(
                std::fs::read_to_string(temp.path().join(path)).unwrap(),
                "local change\n"
            );
            assert!(run(directory, &["stash", "list"]).unwrap().is_empty());
        }
    }
    #[test]
    fn sync_uses_explicit_upstream_rejects_diverged_pull_and_never_force_pushes() {
        let temp = branch_fixture();
        let directory = temp.path().to_str().unwrap();
        assert!(branch_action(directory, "push", "main").is_err());
        let remote = remote_fixture(directory);
        let other = tempfile::tempdir().unwrap();
        let other_dir = other.path().to_str().unwrap();
        run(other_dir, &["clone", remote.path().to_str().unwrap(), "."]).unwrap();
        std::fs::write(temp.path().join("file.txt"), "local change\n").unwrap();
        branch_action(directory, "pull", "main").unwrap();
        assert_eq!(
            std::fs::read_to_string(temp.path().join("file.txt")).unwrap(),
            "local change\n"
        );
        fixture_commit(directory);
        branch_action(directory, "push", "main").unwrap();
        branch_action(other_dir, "pull", "main").unwrap();
        assert_eq!(
            revision(directory, "HEAD").unwrap(),
            revision(other_dir, "HEAD").unwrap()
        );
        std::fs::write(other.path().join("file.txt"), "remote change\n").unwrap();
        fixture_commit(other_dir);
        branch_action(other_dir, "push", "main").unwrap();
        branch_action(directory, "pull", "main").unwrap();
        assert_eq!(
            revision(directory, "HEAD").unwrap(),
            revision(other_dir, "HEAD").unwrap()
        );
        std::fs::write(other.path().join("file.txt"), "diverged remote\n").unwrap();
        fixture_commit(other_dir);
        branch_action(other_dir, "push", "main").unwrap();
        std::fs::write(temp.path().join("file.txt"), "diverged local\n").unwrap();
        fixture_commit(directory);
        let before = revision(directory, "HEAD").unwrap();
        assert!(branch_action(directory, "pull", "main").is_err());
        assert_eq!(revision(directory, "HEAD").unwrap(), before);
        run(
            directory,
            &["config", "remote.origin.push", "+refs/heads/*:refs/heads/*"],
        )
        .unwrap();
        assert!(branch_action(directory, "push", "main").is_err());
        assert_eq!(
            revision(remote.path().to_str().unwrap(), "main").unwrap(),
            revision(other_dir, "HEAD").unwrap()
        );
        branch_action(directory, "fetch", "main").unwrap();
        assert_eq!(revision(directory, "HEAD").unwrap(), before);
        assert!(branch_action(directory, "reset", "main").is_err());
        assert!(branch_action(directory, "pull", "stale").is_err());
    }
    #[test]
    fn branch_label_handles_unborn_switches_and_detached_head() {
        let temp = tempfile::tempdir().unwrap();
        let directory = temp.path().to_str().unwrap();
        assert_eq!(current_branch(directory).unwrap(), None);
        run(directory, &["init", "--initial-branch=main"]).unwrap();
        assert_eq!(current_branch(directory).unwrap().as_deref(), Some("main"));
        run(
            directory,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "--allow-empty",
                "-m",
                "initial",
            ],
        )
        .unwrap();
        run(directory, &["switch", "-c", "feature/header"]).unwrap();
        assert_eq!(
            current_branch(directory).unwrap().as_deref(),
            Some("feature/header")
        );
        run(directory, &["checkout", "--detach"]).unwrap();
        assert!(current_branch(directory)
            .unwrap()
            .unwrap()
            .starts_with("HEAD · "));
    }
    #[test]
    fn status_retains_renames_unicode_and_newlines() {
        let files = status(b" M a b\0R  new\nname\0old name\0?? \xe4\xb8\xad\xe6\x96\x87\0")
            .expect("status");
        assert_eq!(files.len(), 3);
        assert_eq!(files[1].original.as_deref(), Some("old name"));
        assert_eq!(files[1].path, "new\nname");
        assert_eq!(files[2].path, "中文");
    }
    #[test]
    fn working_and_staged_diff_are_separate_and_do_not_modify_index() {
        let root = std::env::temp_dir().join(format!(
            "uterm-git-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("time")
                .as_nanos()
        ));
        std::fs::create_dir_all(&root).expect("fixture");
        let directory = root.to_str().expect("directory");
        run(directory, &["init", "-b", "main"]).expect("init");
        std::fs::write(root.join("file name"), "base\n").expect("file");
        run(directory, &["add", "."]).expect("add");
        run(
            directory,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgsign=false",
                "-c",
                "core.hooksPath=",
                "commit",
                "-m",
                "fixture",
            ],
        )
        .expect("commit");
        std::fs::write(root.join("file name"), "staged\n").expect("file");
        run(directory, &["add", "."]).expect("stage");
        std::fs::write(root.join("file name"), "working\n").expect("file");
        let before = run(directory, &["ls-files", "--stage"]).expect("index");
        assert!(diff(directory, "file name", "staged", None, None, false)
            .expect("staged")
            .text
            .contains("+staged"));
        assert!(diff(directory, "file name", "working", None, None, false)
            .expect("working")
            .text
            .contains("+working"));
        assert_eq!(
            before,
            run(directory, &["ls-files", "--stage"]).expect("index")
        );
        assert!(diff(directory, "../outside", "working", None, None, false).is_err());
        assert!(revision(directory, "--output=/tmp/no").is_err());
        std::fs::write(root.join("new file"), "first\nlast").expect("untracked file");
        let added =
            diff(directory, "new file", "working", None, None, false).expect("untracked diff");
        assert!(added
            .text
            .contains("@@ -0,0 +1,2 @@\n+first\n+last\n\\ No newline at end of file"));
        std::fs::remove_dir_all(root).expect("cleanup");
    }
}

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::ErrorKind;
use std::path::Path;
use std::process::Command;

#[derive(Debug, Serialize)]
pub struct Worktree {
    path: String,
    branch: String,
    missing: bool,
    #[serde(skip)]
    head: String,
    #[serde(skip)]
    lock_reason: Option<String>,
}
fn git(directory: &str, arguments: &[&str]) -> Result<Vec<u8>, String> {
    let mut command = Command::new("git");
    command
        .arg("--no-optional-locks")
        .arg("-C")
        .arg(directory)
        .args(arguments);
    for variable in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_INDEX_FILE",
        "GIT_CONFIG_COUNT",
    ] {
        command.env_remove(variable);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let output = command
        .output()
        .map_err(|error| format!("无法运行 Git：{error}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().into());
    }
    Ok(output.stdout)
}
fn discover(directory: &str) -> Result<Vec<Worktree>, String> {
    let output = git(directory, &["worktree", "list", "--porcelain", "-z"])?;
    let root = Path::new(directory)
        .canonicalize()
        .map_err(|error| error.to_string())?;
    parse_worktrees(&output).map(|worktrees| {
        worktrees
            .into_iter()
            .filter(|worktree| {
                Path::new(&worktree.path).canonicalize().ok().as_ref() != Some(&root)
            })
            .collect()
    })
}
fn parse_worktrees(bytes: &[u8]) -> Result<Vec<Worktree>, String> {
    let text = std::str::from_utf8(bytes).map_err(|_| "Worktree 路径包含无法显示的字符。")?;
    let mut result = Vec::new();
    let mut current: Option<Worktree> = None;
    for field in text.split('\0') {
        if let Some(path) = field.strip_prefix("worktree ") {
            if let Some(worktree) = current.take() {
                result.push(worktree);
            }
            current = Some(Worktree {
                path: path.into(),
                branch: String::new(),
                missing: !Path::new(path).is_dir(),
                head: String::new(),
                lock_reason: None,
            });
        } else if let Some(worktree) = &mut current {
            if let Some(branch) = field.strip_prefix("branch refs/heads/") {
                worktree.branch = branch.into();
            } else if let Some(head) = field.strip_prefix("HEAD ") {
                worktree.head = head.into();
            } else if field == "locked" || field.starts_with("locked ") {
                worktree.lock_reason = Some(field.strip_prefix("locked ").unwrap_or("").into());
            }
        }
    }
    if let Some(worktree) = current {
        result.push(worktree);
    }
    Ok(result)
}
#[tauri::command]
pub async fn project_worktrees(directory: String) -> Result<Vec<Worktree>, String> {
    tauri::async_runtime::spawn_blocking(move || discover(&directory))
        .await
        .map_err(|error| error.to_string())?
}
#[tauri::command]
pub async fn create_worktree(
    directory: String,
    reference: Option<String>,
    branch: Option<String>,
    path: Option<String>,
    oid: Option<String>,
) -> Result<Vec<Worktree>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = crate::git::BRANCH_OPERATION
            .lock()
            .map_err(|error| error.to_string())?;
        match (reference, branch, path) {
            (None, None, None) => create_worktree_in(&directory, &worktree_root()),
            (Some(reference), Some(branch), Some(path)) => {
                create_worktree_at(&directory, &reference, &branch, &path, oid.as_deref())
            }
            _ => Err("请填写 Worktree 基点、分支和绝对路径。".into()),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}
#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum WorktreeDeletion {
    Updated {
        worktrees: Vec<Worktree>,
    },
    ConfirmRemoval {
        token: String,
    },
    ConfirmUnlock {
        token: String,
        path: String,
        orca: bool,
    },
}

#[tauri::command]
pub async fn delete_worktree(
    app: tauri::AppHandle,
    jobs: tauri::State<'_, crate::workbench::jobs::Jobs>,
    directory: String,
    path: String,
    missing_only: bool,
    confirmation: Option<String>,
) -> Result<WorktreeDeletion, String> {
    let jobs = jobs.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        // The normal Worktree menu shares the same exclusion as task execution and review.
        // 普通 Worktree 菜单与任务执行、审查操作共享同一互斥保护。
        let root = crate::workbench::storage(&app)?.join("checkouts");
        let checkout = std::path::Path::new(&path).canonicalize().ok();
        let _ticket = if let (Some(tree), Ok(folder)) = (checkout, root.canonicalize()) {
            if tree.parent() == Some(&folder) {
                let id = tree
                    .file_name()
                    .and_then(|name| name.to_str())
                    .ok_or("Invalid worktree")?;
                Some(jobs.reserve(&uuid::Uuid::new_v4().to_string(), Some(id))?)
            } else {
                None
            }
        } else {
            None
        };
        let _guard = crate::git::BRANCH_OPERATION
            .lock()
            .map_err(|error| error.to_string())?;
        request_worktree_deletion(&directory, &path, missing_only, confirmation.as_deref())
    })
    .await
    .map_err(|error| error.to_string())?
}

fn worktree_root() -> std::path::PathBuf {
    std::env::temp_dir().join("ubench-worktrees")
}
#[derive(Serialize)]
pub struct WorktreeSuggestion {
    branch: String,
    path: String,
}
#[tauri::command]
pub async fn worktree_suggestion(
    directory: String,
    reference: String,
) -> Result<WorktreeSuggestion, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::git::revision(&directory, &reference)?;
        let source = reference
            .strip_prefix("refs/heads/")
            .or_else(|| reference.strip_prefix("refs/tags/"))
            .or_else(|| reference.strip_prefix("refs/remotes/"))
            .unwrap_or("HEAD");
        let root = worktree_root();
        for number in 1.. {
            let branch = format!("{source}-worktree-{number}");
            let path = root.join(format!("{}-worktree-{number}", directory_name(source)));
            if !path.exists()
                && git(
                    &directory,
                    &[
                        "show-ref",
                        "--verify",
                        "--quiet",
                        &format!("refs/heads/{branch}"),
                    ],
                )
                .is_err()
            {
                return Ok(WorktreeSuggestion {
                    branch,
                    path: path.to_string_lossy().into(),
                });
            }
        }
        unreachable!()
    })
    .await
    .map_err(|error| error.to_string())?
}
fn create_worktree_at(
    directory: &str,
    reference: &str,
    branch: &str,
    path: &str,
    expected: Option<&str>,
) -> Result<Vec<Worktree>, String> {
    let oid = crate::git::validate_reference(directory, reference, expected)?;
    if branch.is_empty() || branch.starts_with('-') || branch == "HEAD" {
        return Err("分支名无效。".into());
    }
    git(
        directory,
        &["check-ref-format", &format!("refs/heads/{branch}")],
    )?;
    let target = Path::new(path);
    if !target.is_absolute() || target.exists() {
        return Err("Worktree 路径必须是尚不存在的绝对路径。".into());
    }
    crate::git::run(
        directory,
        &[
            "worktree",
            "add",
            "--no-track",
            "-b",
            branch,
            "--",
            path,
            &oid,
        ],
    )?;
    discover(directory)
}

fn current_branch(directory: &str) -> Result<String, String> {
    let branch = String::from_utf8(git(directory, &["branch", "--show-current"])?)
        .map_err(|error| format!("Git 返回了无法显示的当前分支名：{error}"))?;
    let branch = branch.trim();
    if branch.is_empty() {
        return Err("当前检出为 detached HEAD，无法从当前分支创建 Worktree。".into());
    }
    Ok(branch.into())
}

fn directory_name(branch: &str) -> String {
    let name: String = branch
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '-') {
                character
            } else {
                '-'
            }
        })
        .collect();
    let name = name.trim_matches('-');
    if name.is_empty() {
        "worktree".into()
    } else {
        name.into()
    }
}

fn next_worktree(directory: &str, root: &Path) -> Result<(String, std::path::PathBuf), String> {
    let source = current_branch(directory)?;
    std::fs::create_dir_all(root)
        .map_err(|error| format!("无法创建临时 Worktree 目录：{error}"))?;
    let registered = discover(directory)?;
    for number in 1.. {
        let branch = format!("{source}-worktree-{number}");
        let path = root.join(format!("{}-worktree-{number}", directory_name(&source)));
        if !path.exists()
            && !registered
                .iter()
                .any(|worktree| Path::new(&worktree.path) == path)
            && git(
                directory,
                &[
                    "show-ref",
                    "--verify",
                    "--quiet",
                    &format!("refs/heads/{branch}"),
                ],
            )
            .is_err()
        {
            return Ok((branch, path));
        }
    }
    unreachable!("an unbounded worktree suffix search always finds a free name")
}

fn create_worktree_in(directory: &str, root: &Path) -> Result<Vec<Worktree>, String> {
    let (branch, path) = next_worktree(directory, root)?;
    let path = path
        .to_str()
        .ok_or_else(|| "临时 Worktree 路径包含无法传给 Git 的字符。".to_string())?;
    let source = current_branch(directory)?;
    git(
        directory,
        &["worktree", "add", "-b", &branch, "--", path, &source],
    )?;
    discover(directory)
}

fn windows_worktree_key(path: &str) -> String {
    let path = path.replace('\\', "/").to_lowercase();
    let path = path.trim_end_matches('/');
    if let Some(share) = path.strip_prefix("//?/unc/") {
        format!("//{share}")
    } else {
        path.strip_prefix("//?/").unwrap_or(path).to_owned()
    }
}

fn checkout_without_links(path: &Path) -> Option<std::path::PathBuf> {
    let canonical = path.canonicalize().ok()?;
    for ancestor in path.ancestors() {
        let metadata = ancestor.symlink_metadata().ok()?;
        if crate::files::unsafe_copy_entry(&metadata) {
            return None;
        }
    }
    Some(canonical)
}

fn registered_worktree<'a>(
    worktrees: &'a [Worktree],
    path: &str,
    windows: bool,
) -> Option<&'a Worktree> {
    if let Some(exact) = worktrees.iter().find(|tree| tree.path == path) {
        return Some(exact);
    }
    if !windows {
        return None;
    }
    let key = windows_worktree_key(path);
    let mut matches = worktrees
        .iter()
        .filter(|tree| windows_worktree_key(&tree.path) == key);
    if let Some(first) = matches.next() {
        return matches.next().is_none().then_some(first);
    }
    // Git can expand Windows short names in the temp directory. Never follow a stale link or junction to another checkout.
    // Git 可能展开 Windows 临时目录中的短文件名。不能经由失效的符号链接或目录联接删除其他工作树。
    let canonical = checkout_without_links(Path::new(path))?;
    let mut matches = worktrees.iter().filter(|tree| {
        !tree.missing && checkout_without_links(Path::new(&tree.path)).as_ref() == Some(&canonical)
    });
    let first = matches.next()?;
    matches.next().is_none().then_some(first)
}

const WORKTREE_CHANGED: &str = "Worktree 登记或锁已变更，请重新检查后再试。";
const DIRECTORY_CHANGED: &str = "Worktree 目录已变更，请重新检查路径。";
const WORKTREE_LOCKED: &str = "此 Worktree 已锁定且目录仍存在，请先在锁定它的工具中解锁。";

impl Worktree {
    // Bind the prompt to the checkout and lock without exposing machine IDs to the WebView.
    // 将确认操作绑定到工作树和锁，不向 WebView 暴露机器标识。
    fn confirmation(&self, directory: &str) -> String {
        let mut hash = Sha256::new();
        for field in [directory, &self.path, &self.branch, &self.head] {
            hash.update(field.as_bytes());
            hash.update([0]);
        }
        hash.update([self.missing as u8, self.lock_reason.is_some() as u8]);
        if let Some(reason) = &self.lock_reason {
            hash.update(reason.as_bytes());
        }
        format!("{:x}", hash.finalize())
    }

    fn same_checkout(&self, other: &Self) -> bool {
        self.path == other.path && self.branch == other.branch && self.head == other.head
    }
}

fn require_missing_directory(path: &Path) -> Result<(), String> {
    // An offline drive can report NotFound even for its root. Require a readable ancestor.
    // 离线磁盘的根目录也可能报告不存在，因此必须找到可读取的上级目录。
    for entry in path.ancestors().take_while(|entry| entry.is_absolute()) {
        match entry.symlink_metadata() {
            Err(error) if error.kind() == ErrorKind::NotFound => continue,
            Ok(metadata) if entry == path || crate::files::unsafe_copy_entry(&metadata) => {
                return Err(DIRECTORY_CHANGED.into());
            }
            Ok(metadata) if metadata.is_dir() && entry.read_dir().is_ok() => return Ok(()),
            _ => break,
        }
    }
    Err("无法确认 Worktree 目录已删除，请检查磁盘连接和访问权限。".into())
}

fn with_unlocked_worktree(
    directory: &str,
    tree: &Worktree,
    reason: &str,
    remove: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    git(directory, &["worktree", "unlock", "--", &tree.path])
        .map_err(|_| "无法解锁 Worktree，请检查锁定状态和访问权限。")?;
    let result = (|| {
        let fresh = discover(directory)?;
        let Some(current) = fresh.iter().find(|item| item.path == tree.path) else {
            return Ok(());
        };
        if !tree.same_checkout(current) || current.lock_reason.is_some() {
            return Err(WORKTREE_CHANGED.into());
        }
        require_missing_directory(Path::new(&tree.path))?;
        remove()
    })();
    if result.is_ok() {
        return result;
    }

    // Never restore the old lock over another checkout or a newly acquired lock.
    // 不能将原锁恢复到另一工作树，也不能覆盖新加的锁。
    let fresh = discover(directory).map_err(|_| "清理未完成，请检查 Worktree 登记和锁定状态。")?;
    let Some(current) = fresh.iter().find(|item| item.path == tree.path) else {
        return Ok(());
    };
    if !tree.same_checkout(current) || current.lock_reason.is_some() {
        return Err(WORKTREE_CHANGED.into());
    }
    let mut args = vec!["worktree", "lock"];
    if !reason.is_empty() {
        args.extend(["--reason", reason]);
    }
    args.extend(["--", &tree.path]);
    if git(directory, &args).is_ok() {
        Err("清理未完成，已恢复原 Worktree 锁。".into())
    } else {
        Err("清理未完成，无法恢复原锁，请检查 Worktree 锁定状态。".into())
    }
}

fn request_worktree_deletion(
    directory: &str,
    path: &str,
    missing_only: bool,
    confirmation: Option<&str>,
) -> Result<WorktreeDeletion, String> {
    use WorktreeDeletion::*;
    let target = Path::new(path);
    if !target.is_absolute() {
        return Err("Worktree 路径必须是绝对路径。".into());
    }
    let worktrees = discover(directory)?;
    let Some(tree) = registered_worktree(&worktrees, path, cfg!(windows)) else {
        return Ok(Updated { worktrees });
    };
    let registered = Path::new(&tree.path);
    if !registered.is_absolute()
        || worktrees
            .iter()
            .filter(|item| item.path == tree.path)
            .count()
            != 1
    {
        return Err(WORKTREE_CHANGED.into());
    }
    if missing_only && !tree.missing {
        return Ok(Updated { worktrees });
    }
    let token = tree.confirmation(directory);
    if confirmation.is_some_and(|given| given != token) {
        return Err(WORKTREE_CHANGED.into());
    }
    if tree.missing {
        require_missing_directory(registered)?;
        if registered != target {
            require_missing_directory(target)?;
        }
        if let Some(reason) = &tree.lock_reason {
            if confirmation.is_none() {
                return Ok(ConfirmUnlock {
                    token,
                    path: tree.path.clone(),
                    orca: reason.starts_with("orca-create-preparation:"),
                });
            }
        }
    } else {
        if tree.lock_reason.is_some() {
            return Err(WORKTREE_LOCKED.into());
        }
        let canonical = target.canonicalize().map_err(|_| DIRECTORY_CHANGED)?;
        if target.is_symlink() || registered.canonicalize().ok() != Some(canonical) {
            return Err(DIRECTORY_CHANGED.into());
        }
        if confirmation.is_none() {
            return Ok(ConfirmRemoval { token });
        }
    }
    let remove = || git(directory, &["worktree", "remove", "--", &tree.path]).map(|_| ());
    if let Some(reason) = &tree.lock_reason {
        with_unlocked_worktree(directory, tree, reason, remove)?;
    } else if let Err(error) = remove() {
        if discover(directory)?
            .iter()
            .any(|item| item.path == tree.path && item.lock_reason.is_some())
        {
            return Err(WORKTREE_CHANGED.into());
        }
        return Err(error);
    }
    if registered.exists() {
        return Err("Git 未能移除 Worktree 目录。".into());
    }
    Ok(Updated {
        worktrees: discover(directory)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn delete_worktree_at(
        directory: &str,
        path: &str,
        remove_directory: bool,
    ) -> Result<Vec<Worktree>, String> {
        let mut result = request_worktree_deletion(directory, path, !remove_directory, None)?;
        if let WorktreeDeletion::ConfirmRemoval { token } = result {
            assert!(remove_directory);
            result = request_worktree_deletion(directory, path, false, Some(&token))?;
        }
        match result {
            WorktreeDeletion::Updated { worktrees } => Ok(worktrees),
            _ => panic!("unexpected confirmation: {result:?}"),
        }
    }

    fn worktree_repository() -> tempfile::TempDir {
        let root = tempfile::tempdir().unwrap();
        let directory = root.path().to_str().unwrap();
        git(directory, &["init", "-b", "main"]).unwrap();
        git(
            directory,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "commit",
                "--no-gpg-sign",
                "--allow-empty",
                "-m",
                "base",
            ],
        )
        .unwrap();
        root
    }

    #[test]
    fn selected_reference_worktree_uses_new_branch_and_checks_base_and_destination() {
        let root = worktree_repository();
        let directory = root.path().to_str().unwrap();
        git(directory, &["tag", "base/tag"]).unwrap();
        let oid = crate::git::revision(directory, "HEAD").unwrap();
        let path = root.path().join("new tree 中文");
        let items = create_worktree_at(
            directory,
            "refs/tags/base/tag",
            "feature/tree",
            path.to_str().unwrap(),
            Some(&oid),
        )
        .unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].branch, "feature/tree");
        assert_eq!(current_branch(directory).unwrap(), "main");
        assert_eq!(
            crate::git::revision(path.to_str().unwrap(), "HEAD").unwrap(),
            oid
        );
        assert!(create_worktree_at(
            directory,
            "refs/tags/base/tag",
            "other",
            path.to_str().unwrap(),
            Some(&oid)
        )
        .is_err());
        assert!(create_worktree_at(directory, "HEAD", "other", "relative", Some(&oid)).is_err());
        let other = root.path().join("stale");
        assert!(create_worktree_at(
            directory,
            "HEAD",
            "other",
            other.to_str().unwrap(),
            Some("stale")
        )
        .is_err());
        assert!(!other.exists());
    }

    #[test]
    fn gitlab_remotes_support_web_ssh_and_nested_groups() {
        for remote in [
            "https://gitlab.com/team/subgroup/repo.git",
            "git@gitlab.com:team/subgroup/repo.git",
            "ssh://git@gitlab.com/team/subgroup/repo.git",
        ] {
            assert_eq!(
                gitlab_remote_url(remote).as_deref(),
                Some("https://gitlab.com/team/subgroup/repo")
            );
        }
        for (remote, expected) in [
            (
                "https://user:token@gitlab.example.com:8443/team/repo.git/",
                "https://gitlab.example.com:8443/team/repo",
            ),
            (
                "http://code-gitlab.example.com/team/repo",
                "http://code-gitlab.example.com/team/repo",
            ),
            (
                "ssh://git@GITLAB.example.com:2222/team/repo.git",
                "https://gitlab.example.com/team/repo",
            ),
            (
                "git@company-gitlab.example.com:team/repo.git",
                "https://company-gitlab.example.com/team/repo",
            ),
        ] {
            assert_eq!(gitlab_remote_url(remote).as_deref(), Some(expected));
        }
    }

    #[test]
    fn gitlab_remotes_require_a_matching_host_and_repository_path() {
        for remote in [
            "https://github.com/team/gitlab",
            "https://gitlab.com@github.com/team/repo",
            "https://example.com/gitlab/team/repo",
            "file:///tmp/gitlab/team/repo",
            "/tmp/gitlab/team/repo",
            "https://gitlab.com/team",
            "https://gitlab.com/team//repo",
            "https://gitlab.com/team/-repo",
            "https://gitlab.com/team/repo?token=secret",
            "https://gitlab.com/team/repo#fragment",
            "https://gitlab.com/team/repo with spaces",
        ] {
            assert!(gitlab_remote_url(remote).is_none(), "{remote}");
        }
    }

    #[test]
    fn directory_links_prefer_origin_for_the_requested_provider() {
        let remotes = "upstream git@gitlab.com:upstream/repo.git (fetch)\n\
            origin https://gitlab.example.com/team/repo.git (fetch)\n\
            mirror git@gitlab.com:mirror/repo.git (push)\n\
            github git@github.com:team/repo.git (fetch)\n";
        assert_eq!(
            directory_remote_url(remotes, "gitlab").as_deref(),
            Some("https://gitlab.example.com/team/repo")
        );
        assert_eq!(
            directory_remote_url(remotes, "github").as_deref(),
            Some("https://github.com/team/repo")
        );
        let fallback = "origin git@github.com:team/repo.git (fetch)\n\
            upstream git@gitlab.com:team/repo.git (fetch)";
        assert_eq!(
            directory_remote_url(fallback, "gitlab").as_deref(),
            Some("https://gitlab.com/team/repo")
        );
        assert!(directory_remote_url("origin /tmp/repo (fetch)", "gitlab").is_none());
    }

    #[test]
    fn parses_paths_with_spaces_newlines_and_detached_branches() {
        let items = parse_worktrees(b"worktree /tmp/a b\nrepo\0HEAD abc\0branch refs/heads/feature/foo\0\0worktree C:/tree\0HEAD def\0detached\0\0").expect("parse");
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].path, "/tmp/a b\nrepo");
        assert_eq!(items[0].branch, "feature/foo");
        assert_eq!(items[1].branch, "");
    }

    #[test]
    fn missing_worktree_matching_respects_windows_paths_and_ambiguity() {
        let missing = |path: &str| Worktree {
            path: path.into(),
            branch: String::new(),
            missing: true,
            head: String::new(),
            lock_reason: None,
        };
        let trees = [
            missing("D:/worktrees/win-icon/uTerm"),
            missing("//server/share/uTerm"),
        ];
        let drive = r"\\?\d:\Worktrees\win-icon\uTerm\";
        assert_eq!(
            registered_worktree(&trees, drive, true).unwrap().path,
            trees[0].path
        );
        assert_eq!(
            registered_worktree(&trees, r"\\?\UNC\Server\share\uTerm", true)
                .unwrap()
                .path,
            trees[1].path
        );
        assert!(registered_worktree(&trees, drive, false).is_none());
        assert!(registered_worktree(&trees, "E:/worktrees/win-icon/uTerm", true).is_none());
        assert!(registered_worktree(&trees, "D:/other/uTerm", true).is_none());
        let long = format!("D:/worktrees/{}/测试 项目", "long-path/".repeat(30));
        let extended = format!(r"\\?\{}", long.replace('/', "\\"));
        assert_eq!(
            registered_worktree(&[missing(&long)], &extended, true)
                .unwrap()
                .path,
            long
        );

        let trees = [missing("D:/Tree"), missing("D:/tree")];
        assert!(registered_worktree(&trees, "d:/TREE", true).is_none());
        assert_eq!(
            registered_worktree(&trees, "D:/tree", true).unwrap().path,
            "D:/tree"
        );
    }

    #[cfg(unix)]
    #[test]
    fn inaccessible_worktree_parent_cannot_authorize_cleanup() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().unwrap();
        let parent = root.path().join("restricted");
        std::fs::create_dir(&parent).unwrap();
        let missing = parent.join("missing");
        std::fs::set_permissions(&parent, std::fs::Permissions::from_mode(0o000)).unwrap();
        let restricted = parent.read_dir().is_err();
        let result = require_missing_directory(&missing);
        std::fs::set_permissions(&parent, std::fs::Permissions::from_mode(0o700)).unwrap();
        if restricted {
            assert!(result.is_err());
        }
        assert!(require_missing_directory(&missing).is_ok());
        let link = parent.join("dangling");
        std::os::unix::fs::symlink(&missing, &link).unwrap();
        assert!(require_missing_directory(&link.join("checkout")).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn worktree_aliases_require_a_unique_existing_checkout_without_links() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let checkout = root.join("checkout");
        std::fs::create_dir(&checkout).unwrap();
        let tree = || Worktree {
            path: checkout.to_str().unwrap().to_owned(),
            branch: "feature".into(),
            missing: false,
            head: String::new(),
            lock_reason: None,
        };
        let alias = format!("{}/./checkout", root.display());
        assert!(registered_worktree(&[tree()], &alias, true).is_some());
        assert!(registered_worktree(&[tree(), tree()], &alias, true).is_none());
        let link = root.join("alias");
        std::os::unix::fs::symlink(&checkout, &link).unwrap();
        assert!(registered_worktree(&[tree()], link.to_str().unwrap(), true).is_none());
    }

    #[test]
    fn removing_an_externally_deleted_worktree_refreshes_only_the_sidebar() {
        let root = worktree_repository();
        let directory = root.path().to_str().unwrap();
        let trees = root.path().join("worktrees");
        let stale = create_worktree_in(directory, &trees).unwrap().remove(0);
        let other = create_worktree_in(directory, &trees)
            .unwrap()
            .into_iter()
            .find(|item| item.path != stale.path)
            .unwrap();
        git(directory, &["worktree", "remove", "--", &stale.path]).unwrap();
        let remaining = delete_worktree_at(directory, &stale.path, false).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].path, other.path);
        assert!(Path::new(&other.path).join(".git").is_file());
        git(
            directory,
            &[
                "show-ref",
                "--verify",
                &format!("refs/heads/{}", stale.branch),
            ],
        )
        .unwrap();

        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&other.path, &stale.path).unwrap();
            assert_eq!(
                delete_worktree_at(directory, &stale.path, true)
                    .unwrap()
                    .len(),
                1
            );
            assert!(Path::new(&other.path).join(".git").is_file());
            std::fs::remove_file(&stale.path).unwrap();
            let alias = root.path().join("alias");
            std::os::unix::fs::symlink(&trees, &alias).unwrap();
            let checkout = alias.join(Path::new(&other.path).file_name().unwrap());
            assert_eq!(
                delete_worktree_at(directory, checkout.to_str().unwrap(), true)
                    .unwrap()
                    .len(),
                1
            );
            assert!(Path::new(&other.path).join(".git").is_file());
        }
        std::fs::create_dir(&stale.path).unwrap();
        let file = Path::new(&stale.path).join("keep.txt");
        std::fs::write(&file, "unrelated").unwrap();
        let remaining = delete_worktree_at(directory, &stale.path, true).unwrap();
        assert_eq!(remaining[0].path, other.path);
        assert_eq!(std::fs::read_to_string(file).unwrap(), "unrelated");
        git(directory, &["worktree", "lock", "--", &other.path]).unwrap();
        assert!(delete_worktree_at(directory, &other.path, true).is_err());
        assert!(Path::new(&other.path).join(".git").is_file());
        assert!(delete_worktree_at(directory, "relative", false).is_err());
        let unrelated = tempfile::tempdir().unwrap();
        assert!(
            delete_worktree_at(unrelated.path().to_str().unwrap(), &stale.path, false).is_err()
        );
    }

    #[test]
    fn missing_worktree_cleanup_preserves_restored_directories_links_and_locks() {
        let root = worktree_repository();
        let directory = root.path().to_str().unwrap();
        let trees = root.path().join("worktrees");
        let tree = create_worktree_in(directory, &trees).unwrap().remove(0);
        let path = Path::new(&tree.path);
        let moved = root.path().join("moved");
        std::fs::rename(path, &moved).unwrap();
        assert!(discover(directory).unwrap()[0].missing);
        std::fs::rename(&moved, path).unwrap();
        let refreshed = delete_worktree_at(directory, &tree.path, false).unwrap();
        assert!(!refreshed[0].missing);
        assert!(path.join(".git").is_file());

        git(directory, &["worktree", "lock", "--", &tree.path]).unwrap();
        std::fs::rename(path, &moved).unwrap();
        assert!(matches!(
            request_worktree_deletion(directory, &tree.path, true, None),
            Ok(WorktreeDeletion::ConfirmUnlock { orca: false, .. })
        ));
        assert!(discover(directory).unwrap()[0].missing);
        git(directory, &["worktree", "unlock", "--", &tree.path]).unwrap();
        std::fs::write(path, "unrelated").unwrap();
        assert!(delete_worktree_at(directory, &tree.path, false).is_err());
        assert_eq!(std::fs::read_to_string(path).unwrap(), "unrelated");
        std::fs::remove_file(path).unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.path().join("absent"), path).unwrap();
            assert!(delete_worktree_at(directory, &tree.path, false).is_err());
            assert!(path.is_symlink());
            std::fs::remove_file(path).unwrap();
        }
        assert!(delete_worktree_at(directory, &tree.path, false)
            .unwrap()
            .is_empty());
        assert!(moved.join(".git").is_file());
    }
    #[test]
    fn locked_missing_worktree_requires_current_confirmation_and_preserves_other_checkouts() {
        let root = worktree_repository();
        let directory = root.path().to_str().unwrap();
        let trees = root.path().join("中文 worktrees");
        let tree = create_worktree_in(directory, &trees).unwrap().remove(0);
        let other = create_worktree_in(directory, &trees)
            .unwrap()
            .into_iter()
            .find(|t| t.path != tree.path)
            .unwrap();
        let reason = "orca-create-preparation:v1:1234:test:machine=private-id";
        git(
            directory,
            &["worktree", "lock", "--reason", reason, "--", &tree.path],
        )
        .unwrap();
        let request =
            |token: Option<&str>| request_worktree_deletion(directory, &tree.path, true, token);
        assert_eq!(
            request_worktree_deletion(directory, &tree.path, false, None).unwrap_err(),
            WORKTREE_LOCKED
        );
        let moved = root.path().join("moved");
        std::fs::rename(&tree.path, &moved).unwrap();
        let prompt = request(None).unwrap();
        assert!(!serde_json::to_string(&prompt)
            .unwrap()
            .contains("private-id"));
        let WorktreeDeletion::ConfirmUnlock {
            token,
            orca: true,
            path,
        } = prompt
        else {
            panic!("expected unlock confirmation");
        };
        assert_eq!(path, tree.path);
        let lookup = || {
            discover(directory)
                .unwrap()
                .into_iter()
                .find(|t| t.path == tree.path)
                .unwrap()
        };
        assert_eq!(lookup().lock_reason.as_deref(), Some(reason));
        assert!(!serde_json::to_string(&lookup())
            .unwrap()
            .contains("private-id"));
        std::fs::rename(&moved, &tree.path).unwrap();
        assert!(matches!(
            request(Some(&token)),
            Ok(WorktreeDeletion::Updated { .. })
        ));
        assert!(Path::new(&tree.path).join(".git").is_file());
        assert_eq!(lookup().lock_reason.as_deref(), Some(reason));
        std::fs::rename(&tree.path, &moved).unwrap();
        git(directory, &["worktree", "unlock", "--", &tree.path]).unwrap();
        assert_eq!(request(Some(&token)).unwrap_err(), WORKTREE_CHANGED);
        git(
            directory,
            &["worktree", "lock", "--reason", "external", "--", &tree.path],
        )
        .unwrap();
        assert_eq!(request(Some(&token)).unwrap_err(), WORKTREE_CHANGED);
        assert_eq!(lookup().lock_reason.as_deref(), Some("external"));
        let WorktreeDeletion::ConfirmUnlock {
            token, orca: false, ..
        } = request(None).unwrap()
        else {
            panic!("expected new confirmation");
        };
        let WorktreeDeletion::Updated { worktrees } = request(Some(&token)).unwrap() else {
            panic!("expected removal");
        };
        assert_eq!(worktrees.len(), 1);
        assert_eq!(worktrees[0].path, other.path);
        assert!(Path::new(&other.path).join(".git").is_file());
        assert!(moved.join(".git").is_file());
        git(
            directory,
            &[
                "show-ref",
                "--verify",
                &format!("refs/heads/{}", tree.branch),
            ],
        )
        .unwrap();
    }

    #[test]
    fn failed_worktree_cleanup_restores_the_reason_without_overwriting_a_new_lock() {
        let root = worktree_repository();
        let directory = root.path().to_str().unwrap();
        let tree = create_worktree_in(directory, &root.path().join("trees"))
            .unwrap()
            .remove(0);
        let reason = "orca-create-preparation:v1:private-id";
        let lock = |reason| {
            git(
                directory,
                &["worktree", "lock", "--reason", reason, "--", &tree.path],
            )
            .unwrap()
        };
        lock(reason);
        std::fs::rename(&tree.path, root.path().join("moved")).unwrap();
        let original = discover(directory).unwrap().remove(0);
        let failure = with_unlocked_worktree(directory, &original, reason, || {
            assert!(discover(directory).unwrap()[0].lock_reason.is_none());
            Err("failed".into())
        });
        assert_eq!(failure.unwrap_err(), "清理未完成，已恢复原 Worktree 锁。");
        assert_eq!(
            discover(directory).unwrap()[0].lock_reason.as_deref(),
            Some(reason)
        );
        let failure = with_unlocked_worktree(directory, &original, reason, || {
            lock("new lock");
            Err("failed".into())
        });
        assert_eq!(failure.unwrap_err(), WORKTREE_CHANGED);
        assert_eq!(
            discover(directory).unwrap()[0].lock_reason.as_deref(),
            Some("new lock")
        );
    }

    #[test]
    fn creates_and_removes_temporary_worktrees_without_changing_the_original_checkout() {
        let root = std::env::temp_dir().join(format!(
            "uterm-worktree-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("clock")
                .as_nanos()
        ));
        std::fs::create_dir_all(&root).expect("temporary directory");
        #[cfg(unix)]
        let root = root.canonicalize().unwrap();
        let directory = root.to_str().expect("path");
        git(directory, &["init", "-b", "main"]).expect("init");
        git(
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
                "--allow-empty",
                "-m",
                "test: initialize fixture",
            ],
        )
        .expect("seed commit");
        git(directory, &["checkout", "-b", "feature/sidebar"]).expect("source branch");
        let worktree_root = root.join("worktrees");
        let items = create_worktree_in(directory, &worktree_root).expect("create Worktree");
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].branch, "feature/sidebar-worktree-1");
        assert!(!items[0].missing);
        let first = worktree_root.join("feature-sidebar-worktree-1");
        assert!(first.is_dir());
        assert_eq!(
            git(directory, &["branch", "--show-current"]).expect("branch"),
            b"feature/sidebar\n"
        );
        let items = create_worktree_in(directory, &worktree_root).expect("create another Worktree");
        assert_eq!(items.len(), 2);
        assert!(items
            .iter()
            .any(|item| item.branch == "feature/sidebar-worktree-2"));
        let second = worktree_root.join("feature-sidebar-worktree-2");
        let items = delete_worktree_at(directory, first.to_str().expect("path"), true)
            .expect("delete Worktree");
        assert!(!first.exists(), "requested {first:?}, remaining {items:?}");
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].branch, "feature/sidebar-worktree-2");
        std::fs::write(second.join("draft.txt"), "uncommitted").expect("dirty file");
        assert!(delete_worktree_at(directory, second.to_str().expect("path"), true).is_err());
        assert!(second.is_dir());
        let moved = root.join("moved");
        std::fs::rename(&second, &moved).expect("simulate missing checkout");
        let registered = &items[0].path;
        #[cfg(windows)]
        let registered = &registered.replace('/', "\\");
        assert!(delete_worktree_at(directory, registered, false)
            .unwrap()
            .is_empty());
        assert!(moved.join("draft.txt").exists());
        git(
            directory,
            &[
                "rev-parse",
                "--verify",
                "refs/heads/feature/sidebar-worktree-2",
            ],
        )
        .unwrap();
        std::fs::remove_dir_all(&root).expect("remove fixture");
    }
}

#[derive(Serialize)]
pub struct DirectoryTool {
    id: String,
    name: String,
}
fn editor_path(id: &str) -> Option<std::path::PathBuf> {
    let (app, executable) = match id {
        "cursor" => ("Cursor", "cursor"),
        "vscode" => ("Visual Studio Code", "code"),
        "xcode" => ("Xcode", "xed"),
        "idea" => ("IntelliJ IDEA", "idea"),
        "pycharm" => ("PyCharm", "pycharm"),
        _ => return None,
    };
    if cfg!(target_os = "macos") {
        let mut roots = vec![std::path::PathBuf::from("/Applications")];
        if let Some(home) = std::env::var_os("HOME") {
            roots.push(std::path::PathBuf::from(home).join("Applications"));
        }
        for root in roots {
            for name in [format!("{app}.app"), format!("{app} CE.app")] {
                let path = root.join(name);
                if path.is_dir() {
                    return Some(path);
                }
            }
        }
        return None;
    }
    if id == "xcode" {
        return None;
    }
    let mut candidates = Vec::new();
    if cfg!(windows) {
        for variable in ["LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"] {
            if let Some(root) = std::env::var_os(variable) {
                let root = std::path::PathBuf::from(root);
                let relative = match id {
                    "cursor" => "Programs/cursor/Cursor.exe",
                    "vscode" => "Programs/Microsoft VS Code/Code.exe",
                    "pycharm" => "JetBrains/PyCharm/bin/pycharm64.exe",
                    _ => "JetBrains/IntelliJ IDEA/bin/idea64.exe",
                };
                candidates.push(root.join(relative));
                if matches!(id, "idea" | "pycharm") {
                    let (locations, binary): (&[&str], _) = if id == "pycharm" {
                        (&["JetBrains", "Programs"], "bin/pycharm64.exe")
                    } else {
                        (&["JetBrains"], "bin/idea64.exe")
                    };
                    for location in locations {
                        if let Ok(entries) = std::fs::read_dir(root.join(location)) {
                            for entry in entries.take(100).flatten() {
                                if entry.file_name().to_string_lossy().starts_with(app) {
                                    candidates.push(entry.path().join(binary));
                                }
                            }
                        }
                    }
                }

                if id == "vscode" {
                    candidates.push(root.join("Microsoft VS Code/Code.exe"));
                }
                if id == "cursor" {
                    candidates.push(root.join("Cursor/Cursor.exe"));
                }
            }
        }
    }
    if let Some(paths) = std::env::var_os("PATH") {
        let alternatives: &[&str] = match id {
            "pycharm" if cfg!(windows) => &["pycharm64.exe"],
            "pycharm" => &["pycharm.sh", "pycharm-community", "pycharm-professional"],
            _ => &[],
        };
        for root in std::env::split_paths(&paths) {
            candidates.push(root.join(if cfg!(windows) {
                format!("{executable}.exe")
            } else {
                executable.into()
            }));
            candidates.extend(alternatives.iter().map(|name| root.join(name)));
        }
    }
    candidates.into_iter().find(|path| path.is_file())
}
#[tauri::command]
pub async fn directory_tools() -> Result<Vec<DirectoryTool>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        [
            ("cursor", "Cursor"),
            ("vscode", "VS Code"),
            ("xcode", "Xcode"),
            ("idea", "IntelliJ IDEA"),
            ("pycharm", "PyCharm"),
        ]
        .into_iter()
        .filter(|(id, _)| editor_path(id).is_some())
        .map(|(id, name)| DirectoryTool {
            id: id.into(),
            name: name.into(),
        })
        .collect()
    })
    .await
    .map_err(|error| error.to_string())
}

pub(crate) fn gitlab_remote_url(value: &str) -> Option<String> {
    let value = value.trim();
    let remote = if value.contains("://") {
        tauri::Url::parse(value).ok()?
    } else {
        let (host, path) = value.split_once(':')?;
        tauri::Url::parse(&format!("ssh://{host}/{path}")).ok()?
    };
    let host = remote.host_str()?.to_ascii_lowercase();
    if !host.contains("gitlab") || remote.query().is_some() || remote.fragment().is_some() {
        return None;
    }
    let (scheme, port) = match remote.scheme() {
        "http" | "https" => (remote.scheme(), remote.port()),
        "ssh" => ("https", None),
        _ => return None,
    };
    let repository = remote.path().trim_matches('/');
    let repository = repository.strip_suffix(".git").unwrap_or(repository);
    let parts: Vec<_> = repository.split('/').collect();
    (parts.len() >= 2
        && parts.iter().all(|part| {
            !part.is_empty()
                && ![".", ".."].contains(part)
                && !part.starts_with('-')
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte))
        }))
    .then(|| {
        let port = port.map(|port| format!(":{port}")).unwrap_or_default();
        format!("{scheme}://{host}{port}/{repository}")
    })
}

fn directory_remote_url(remotes: &str, target: &str) -> Option<String> {
    remotes
        .lines()
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let name = parts.next()?;
            let remote = parts.next()?;
            let url = match target {
                "github" => crate::github::remote_slug(remote)
                    .map(|repository| format!("https://github.com/{repository}")),
                "gitlab" => gitlab_remote_url(remote),
                _ => None,
            }?;
            Some((name == "origin", url))
        })
        .max_by_key(|(origin, _)| *origin)
        .map(|(_, url)| url)
}

#[tauri::command]
pub async fn directory_open(
    app: tauri::AppHandle,
    directory: String,
    target: String,
    file: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_opener::OpenerExt;
        let path = Path::new(&directory)
            .canonicalize()
            .map_err(|error| error.to_string())?;
        if !path.is_dir() {
            return Err("工作目录不存在。".into());
        }
        if target == "reveal" {
            return app
                .opener()
                .open_path(path.to_string_lossy(), None::<&str>)
                .map_err(|error| error.to_string());
        }
        if target == "github" || target == "gitlab" {
            let remotes = crate::git::run(&directory, &["remote", "-v"])?;
            let url = directory_remote_url(&String::from_utf8_lossy(&remotes), &target).ok_or(
                if target == "github" {
                    "此工作目录没有 GitHub 远程仓库。"
                } else {
                    "此工作目录没有 GitLab 远程仓库。"
                },
            )?;
            return app
                .opener()
                .open_url(url, None::<&str>)
                .map_err(|error| error.to_string());
        }
        let editor = editor_path(&target).ok_or("编辑器未安装或无法找到。")?;
        let path = if let Some(file) = file {
            let (_, file) = crate::files::resolve(&directory, &file)?;
            if !file.is_file() {
                return Err("仅支持普通文件。".into());
            }
            file
        } else {
            path
        };
        let mut command = if cfg!(target_os = "macos") {
            let mut command = Command::new("/usr/bin/open");
            command.arg("-a").arg(editor).arg(&path);
            command
        } else {
            let mut command = Command::new(editor);
            command.arg(&path);
            command
        };
        command
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        if cfg!(target_os = "macos") {
            let status = command.status().map_err(|error| error.to_string())?;
            return if status.success() {
                Ok(())
            } else {
                Err("无法打开编辑器，请检查应用是否可用。".into())
            };
        }
        let mut child = command
            .spawn()
            .map_err(|error| format!("无法打开编辑器：{error}"))?;
        // GUI editors can remain running until the user closes them.
        std::thread::spawn(move || {
            if let Err(error) = child.wait() {
                eprintln!("Editor process: {error}");
            }
        });
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

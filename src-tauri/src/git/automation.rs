use super::{commit, revision, root, run, snapshot, text, Change, BRANCH_OPERATION, LIMIT};
use crate::workbench::{background, id, project, storage, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub(crate) mod cleanup;
mod preview;
mod worktree;
use crate::workbench::jobs::Jobs;

const STALE: &str = "任务目录或分支已改变。请刷新后重新检查。";
const DIRTY: &str = "工作目录存在未提交的变更，请先创建检查点或在 Git 中处理。";
const INVALID: &str = "任务工作目录已失效，无法执行此操作。";
pub(super) const TOO_LARGE: &str = "变更超出任务审查范围。请在 Git 面板中逐项处理。";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Checkout {
    id: String,
    pub(crate) path: String,
    branch: String,
    source_branch: String,
    base: String,
    source: PathBuf,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Review {
    pub(crate) checkout: Option<Checkout>,
    recovered: bool,
    branch: String,
    head: String,
    base: String,
    tip: String,
    token: String,
    pub(crate) files: Vec<Change>,
    pub(super) pending: Vec<Change>,
    detached: bool,
    merge: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    integration: Option<Integration>,
    #[serde(skip_serializing_if = "Option::is_none")]
    proposal: Option<preview::Proposal>,
    #[serde(skip_serializing_if = "Option::is_none")]
    integrated_head: Option<String>,
}
#[derive(Debug, Serialize)]
struct Integration {
    target: String,
    pending: bool,
    included: bool,
}
fn integration(dir: &str, tip: &str) -> Result<Integration> {
    let target = branch(dir)?;
    let pending = super::merge_in_progress(dir)? && revision(dir, "MERGE_HEAD")? == tip;
    let included = !pending
        && !target.is_empty()
        && run(dir, &["merge-base", "--is-ancestor", tip, "HEAD"]).is_ok();
    Ok(Integration {
        target,
        pending,
        included,
    })
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub(crate) enum Operation {
    Create(worktree::Request),
    Review {
        id: Option<String>,
    },
    Commit {
        id: String,
        token: String,
        message: String,
    },
    Rollback {
        id: String,
        token: String,
    },
    Restore {
        id: String,
        token: String,
    },
    Prepare {
        id: String,
        token: String,
        expected: String,
        resolutions: Vec<String>,
        #[serde(default)]
        manual: bool,
    },
    Accept {
        id: String,
        token: String,
        expected: String,
        resolutions: Vec<String>,
        #[serde(default)]
        manual: bool,
        merged: String,
        message: String,
    },
    Integrate {
        id: String,
        token: String,
        target: String,
        expected: String,
    },
}

fn as_str(path: &Path) -> Result<&str> {
    path.to_str().ok_or_else(|| INVALID.into())
}

fn check_root(dir: &str) -> Result<PathBuf> {
    let canonical = project(dir)?;
    if canonical != project(&root(dir)?)? {
        return Err("请选择 Git 工作目录的根目录后再执行任务。".into());
    }
    Ok(canonical)
}

fn file_for(folder: &Path, key: &str) -> Result<PathBuf> {
    Ok(folder.join("bindings").join(format!("{}.json", id(key)?)))
}

fn common(dir: &str) -> Result<PathBuf> {
    project(&text(run(
        dir,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?))
}

fn branch(dir: &str) -> Result<String> {
    run(dir, &["branch", "--show-current"]).map(text)
}

fn verify_location(folder: &Path, tree: &Checkout, dir: &str) -> Result<()> {
    let work = folder.join("checkouts").join(id(&tree.id)?);
    let path = Path::new(&tree.path);
    if path != work
        || tree.source != check_root(dir)?
        || !work
            .symlink_metadata()
            .is_ok_and(|m| m.is_dir() && !crate::files::unsafe_copy_entry(&m))
        || check_root(&tree.path)? != project(as_str(&work)?)?
        || common(&tree.path)? != common(dir)?
    {
        return Err(INVALID.into());
    }
    // Reject reused folders, including a checkout pointing at the main repository's gitdir.
    // 拒绝复用的目录，包括指向主仓库 gitdir 的工作目录。
    let git_dir = project(&text(run(
        &tree.path,
        &["rev-parse", "--absolute-git-dir"],
    )?))?;
    let expected = common(dir)?.join("worktrees");
    if git_dir.parent() != Some(&expected)
        || std::fs::read_to_string(git_dir.join("gitdir"))
            .ok()
            .and_then(|p| Path::new(p.trim_end()).canonicalize().ok())
            != Some(project(&tree.path)?.join(".git"))
    {
        return Err(INVALID.into());
    }
    Ok(())
}

pub(crate) fn checkout(folder: &Path, dir: &str, key: &str) -> Result<Checkout> {
    let record = file_for(folder, key)?;
    let tree: Checkout = serde_json::from_slice(&crate::files::read_bytes(&record, 64 * 1024)?)
        .map_err(|_| INVALID.to_string())?;
    if tree.id != key || !tree.branch.starts_with("ai/") {
        return Err(INVALID.into());
    }
    verify_location(folder, &tree, dir)?;
    Ok(tree)
}

pub(crate) fn job_directory(folder: &Path, dir: &str, key: &str) -> Result<PathBuf> {
    let tree = checkout(folder, dir, key)?;
    super::rewrite::ensure_idle(&tree.path)?;
    if super::merge_in_progress(dir)?
        && revision(dir, "MERGE_HEAD")? == revision(&tree.path, "HEAD")?
    {
        return Err("请先完成或取消当前 Git 操作。".into());
    }
    if branch(&tree.path)? != tree.branch {
        return Err(STALE.into());
    }
    Ok(PathBuf::from(tree.path))
}

fn fingerprint(
    directory: &str,
    changes: &[Change],
    identity: &[&str],
    capture: Option<&Path>,
) -> Result<String> {
    let root = project(directory)?;
    let mut hash = Sha256::new();
    hash.update(serde_json::to_vec(&(identity, changes)).map_err(|e| e.to_string())?);
    let staged = run(
        directory,
        &[
            "diff",
            "--raw",
            "-z",
            "--no-abbrev",
            "--cached",
            "--no-ext-diff",
            "--no-textconv",
            "--",
        ],
    )?;
    if staged.len() > LIMIT {
        return Err(TOO_LARGE.into());
    }
    hash.update(staged);
    let mut total = 0u64;
    for change in changes {
        let relative = change.path.as_str();
        if !commit::in_scope(relative, &root, &root) {
            return Err(INVALID.into());
        }
        // An index deletion has no content. Its old spelling can still resolve to the renamed file.
        // 暂存删除没有文件内容。仅修改大小写时，旧路径仍可能指向重命名后的文件。
        if change.index == "D" && change.working == " " {
            hash.update(b"deleted");
            continue;
        }
        let path = root.join(relative);
        let meta = match path.symlink_metadata() {
            Ok(m) => m,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                hash.update(b"deleted");
                continue;
            }
            Err(error) => return Err(error.to_string()),
        };
        if !meta.is_file()
            || crate::files::unsafe_copy_entry(&meta)
            || path.canonicalize().map_err(|err| err.to_string())? != path
        {
            return Err("任务检查点不接受链接、子模块或嵌套仓库。".into());
        }
        total = total.saturating_add(meta.len());
        if total > 96 * 1024 * 1024 {
            return Err(TOO_LARGE.into());
        }
        hash.update(meta.len().to_le_bytes());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            hash.update(meta.permissions().mode().to_le_bytes());
        }
        let mut file = std::fs::File::open(path)
            .map_err(|e| e.to_string())?
            .take(meta.len() + 1);
        if let Some(folder) = capture {
            // Feed Git the same bytes we verify, even when an editor saves during staging.
            // 让 Git 暂存本次校验的原始内容，避免编辑器在暂存时写入其他版本。
            let dest = folder.join(relative);
            std::fs::create_dir_all(dest.parent().ok_or(INVALID)?).map_err(|e| e.to_string())?;
            let mut copy = std::fs::File::create_new(&dest).map_err(|e| e.to_string())?;
            let mut buf = [0; 32768];
            let mut copied = 0;
            loop {
                let n = file.read(&mut buf).map_err(|e| e.to_string())?;
                if n == 0 {
                    break;
                }
                hash.update(&buf[..n]);
                copy.write_all(&buf[..n]).map_err(|e| e.to_string())?;
                copied += n as u64;
            }
            if copied != meta.len() {
                return Err(STALE.into());
            }
            #[cfg(unix)]
            copy.set_permissions(meta.permissions())
                .map_err(|e| e.to_string())?;
        } else if std::io::copy(&mut file, &mut hash).map_err(|e| e.to_string())? != meta.len() {
            return Err(STALE.into());
        }
    }
    Ok(format!("{:x}", hash.finalize()))
}

impl Review {
    pub(super) fn verify_pending(
        &self,
        directory: &str,
        current: &[Change],
        capture: Option<&Path>,
    ) -> Result<()> {
        if self.pending != current
            || self.token
                != fingerprint(
                    directory,
                    current,
                    &[&self.base, &self.head, &self.tip, &self.branch],
                    capture,
                )?
        {
            return Err(STALE.into());
        }
        Ok(())
    }
}

pub(crate) fn review(folder: &Path, dir: &str, key: Option<&str>) -> Result<Review> {
    let tree = key.map(|id| checkout(folder, dir, id)).transpose()?;
    let location = tree.as_ref().map_or(dir, |t| &t.path);
    check_root(location)?;
    let state = snapshot(location)?;
    if state.truncated {
        return Err(TOO_LARGE.into());
    }
    let head = state.head.ok_or("请先在仓库创建初始提交。")?;
    let (base, tip, detached) = match &tree {
        Some(t) => {
            let tip = revision(location, &format!("refs/heads/{}", t.branch))?;
            let detached = branch(location)?.is_empty();
            if !(detached && head == t.base || state.branch == t.branch && tip == head) {
                return Err(STALE.into());
            }
            run(location, &["merge-base", "--is-ancestor", &t.base, &tip]).map_err(|_| STALE)?;
            (t.base.clone(), tip, detached)
        }
        None => (head.clone(), head.clone(), state.branch == "Detached HEAD"),
    };
    // Keep both paths visible when a rename is reviewed against the base without rename detection.
    // 对比起点时未启用重命名检测，列表需分别显示重命名前后的路径。
    let files = if base == head && !state.changes.iter().any(|c| c.original.is_some()) {
        state.changes.clone()
    } else {
        super::working_comparison(location, &base)?
    };
    if files.len() > 2000 {
        return Err(TOO_LARGE.into());
    }
    let token = fingerprint(
        location,
        &state.changes,
        &[&base, &head, &tip, &state.branch],
        None,
    )?;
    let merge = state.merge_in_progress || super::rewrite::operation_in_progress(location)?;
    let integration = if tree.is_some() && tip != base {
        Some(integration(dir, &tip)?)
    } else {
        None
    };
    Ok(Review {
        recovered: false,
        proposal: None,
        integrated_head: None,
        integration,
        checkout: tree,
        branch: if detached {
            String::new()
        } else {
            state.branch
        },
        head,
        base,
        tip,
        token,
        files,
        pending: state.changes,
        detached,
        merge,
    })
}

fn checked(
    folder: &Path,
    dir: &str,
    key: &str,
    token: &str,
    detached: bool,
) -> Result<(Checkout, Review)> {
    let state = review(folder, dir, Some(key))?;
    if state.detached != detached || state.token != token || state.merge {
        return Err(STALE.into());
    }
    if state
        .integration
        .as_ref()
        .is_some_and(|status| status.pending)
    {
        return Err("请先完成或取消当前 Git 操作。".into());
    }
    let tree = state.checkout.clone().ok_or(INVALID)?;
    if commit::status_for_commit(&tree.path)? != state.pending {
        return Err(STALE.into());
    }
    Ok((tree, state))
}

fn perform(
    folder: &Path,
    dir: &str,
    operation: Operation,
    jobs: &Jobs,
    progress: impl Fn(worktree::Progress),
) -> Result<Review> {
    if let Operation::Create(request) = operation {
        let ticket = jobs.reserve(&request.id, Some(&request.id))?;
        return worktree::start(
            folder,
            dir,
            request,
            &ticket,
            progress,
            worktree::CHECKOUT_TIMEOUT,
        );
    }
    let _ticket = match &operation {
        Operation::Review { .. } => None,
        Operation::Create(_) => unreachable!(),
        Operation::Commit { id, .. }
        | Operation::Prepare { id, .. }
        | Operation::Accept { id, .. }
        | Operation::Rollback { id, .. }
        | Operation::Restore { id, .. }
        | Operation::Integrate { id, .. } => {
            Some(jobs.reserve(&uuid::Uuid::new_v4().to_string(), Some(id))?)
        }
    };
    let _guard = BRANCH_OPERATION.lock().map_err(|e| e.to_string())?;
    let key = match operation {
        Operation::Create(_) => unreachable!(),
        Operation::Review { id } => return review(folder, dir, id.as_deref()),
        Operation::Prepare {
            id,
            token,
            expected,
            resolutions,
            manual,
        } => return preview::prepare(folder, dir, &id, &token, &expected, &resolutions, manual),
        Operation::Accept {
            id,
            token,
            expected,
            resolutions,
            manual,
            merged,
            message,
        } => {
            let prepared =
                preview::prepare(folder, dir, &id, &token, &expected, &resolutions, manual)?;
            let head = preview::accept(folder, dir, prepared, &expected, &merged, &message)?;
            let mut result = review(folder, dir, Some(&id))?;
            result.integrated_head = Some(head);
            return Ok(result);
        }
        Operation::Commit { id, token, message } => {
            let (tree, status) = checked(folder, dir, &id, &token, false)?;
            if status
                .pending
                .iter()
                .any(|change| change.working != " " && !matches!(change.index.as_str(), "?" | " "))
            {
                return Err(
                    "同一文件包含已暂存与未暂存的改动。请先在 Git 面板确认要保留的版本。".into(),
                );
            }
            commit::task_checkpoint(&tree.path, &tree.branch, &status.head, &status, &message)?;
            id
        }
        Operation::Rollback { id, token } => {
            let (tree, status) = checked(folder, dir, &id, &token, false)?;
            if !status.pending.is_empty() {
                return Err(DIRTY.into());
            }
            if status.tip == tree.base {
                return Err("尚无检查点可回滚。".into());
            }
            super::rewrite::guard_task_paths(&tree.path, &status.head, &tree.base)?;
            // Keep the branch as a restorable checkpoint. Never reset the user's project.
            // 保留任务分支作为可恢复的检查点，始终不重置用户项目。
            run(
                &tree.path,
                &["switch", "--no-overwrite-ignore", "--detach", &tree.base],
            )?;
            id
        }
        Operation::Restore { id, token } => {
            let (tree, status) = checked(folder, dir, &id, &token, true)?;
            if !status.pending.is_empty() {
                return Err(DIRTY.into());
            }
            super::rewrite::guard_task_paths(&tree.path, &status.head, &status.tip)?;
            run(
                &tree.path,
                &[
                    "switch",
                    "--no-overwrite-ignore",
                    "--no-guess",
                    &tree.branch,
                ],
            )?;
            id
        }
        Operation::Integrate {
            id,
            token,
            target,
            expected,
        } => {
            let (_, status) = checked(folder, dir, &id, &token, false)?;
            if target.is_empty()
                || branch(dir)? != target
                || revision(dir, "HEAD")? != expected
                || status.tip == status.base
            {
                return Err(STALE.into());
            }
            if !status.pending.is_empty() || !commit::status_for_commit(dir)?.is_empty() {
                return Err(DIRTY.into());
            }
            super::rewrite::guard_task_paths(dir, &status.base, &status.tip)?;
            if branch(dir)? != target || revision(dir, "HEAD")? != expected {
                return Err(STALE.into());
            }
            let result = run(
                dir,
                &[
                    "merge",
                    "--no-squash",
                    "--no-autostash",
                    "--no-edit",
                    "--no-overwrite-ignore",
                    &status.tip,
                ],
            );
            let merged = integration(dir, &status.tip)?;
            if merged.target != target {
                return Err(STALE.into());
            }
            if !merged.pending {
                result?;
                if !merged.included {
                    return Err(STALE.into());
                }
            }
            id
        }
    };
    review(folder, dir, Some(&key))
}

#[tauri::command]
pub async fn workbench_git(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::workbench::jobs::Jobs>,
    directory: String,
    operation: Operation,
    webview: tauri::Webview,
    progress: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Review> {
    let jobs = state.inner().clone();
    let progress = progress.map(|id| id.channel_on(webview));
    background(move || {
        perform(&storage(&app)?, &directory, operation, &jobs, |update| {
            if let Some(channel) = &progress {
                let _ = channel.send(update);
            }
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    struct Fixture {
        _area: tempfile::TempDir,
        folder: PathBuf,
        dir: String,
        key: String,
        base: String,
    }
    impl Fixture {
        fn new() -> Self {
            let area = tempfile::tempdir().unwrap();
            let folder = area.path().join("data");
            let repo = area.path().join("project space");
            fs::create_dir(&repo).unwrap();
            let dir = repo.to_str().unwrap().to_owned();
            run(&dir, &["init", "-b", "main"]).unwrap();
            run(&dir, &["config", "user.name", "Test"]).unwrap();
            run(&dir, &["config", "user.email", "test@example.invalid"]).unwrap();
            fs::write(repo.join("readme"), "base").unwrap();
            run(&dir, &["add", "readme"]).unwrap();
            run(&dir, &["commit", "-m", "initial"]).unwrap();
            let base = revision(&dir, "HEAD").unwrap();
            Self {
                _area: area,
                folder,
                dir,
                base,
                key: uuid::Uuid::new_v4().to_string(),
            }
        }
        fn op(&self, op: Operation) -> Result<Review> {
            perform(&self.folder, &self.dir, op, &Jobs::default(), |_| {})
        }
        fn request(&self, retry: bool) -> worktree::Request {
            worktree::Request {
                retry,
                id: self.key.clone(),
                branch: "ai/test-1".into(),
                source_branch: "main".into(),
                base: self.base.clone(),
            }
        }
        fn create(&self) -> Review {
            self.op(Operation::Create(self.request(false))).unwrap()
        }
        fn retry(&self) -> Result<Review> {
            self.op(Operation::Create(self.request(true)))
        }
        fn read(&self) -> Review {
            self.op(Operation::Review {
                id: Some(self.key.clone()),
            })
            .unwrap()
        }
        fn commit(&self, token: String) -> Result<Review> {
            self.op(Operation::Commit {
                id: self.key.clone(),
                token,
                message: "task checkpoint".into(),
            })
        }
    }

    fn cleanup_book(tree: &Checkout) -> String {
        serde_json::json!({"tasks":[{"id":tree.id,"path":tree.path,"target":tree.source_branch,
            "branch":tree.branch,"base":tree.base,"phase":"failed"}]})
        .to_string()
    }

    #[test]
    fn task_cleanup_verifies_all_bindings_and_running_jobs_before_removal() {
        let f = Fixture::new();
        let tree = f.create().checkout.unwrap();
        let book = cleanup_book(&tree);
        let empty = r#"{"tasks":[]}"#;
        let jobs = Jobs::default();
        let ids = std::slice::from_ref(&tree.id);
        let remove =
            |prev: &str, next: &str| cleanup::remove(&f.folder, &f.dir, &jobs, prev, next, ids);
        let active = jobs
            .reserve(&uuid::Uuid::new_v4().to_string(), Some(&tree.id))
            .unwrap();
        assert!(remove(&book, empty).is_err());
        drop(active);
        assert!(remove(&book, &book).is_err());
        assert!(remove(&book.replace("ai/test-1", "ai/other"), empty).is_err());
        assert!(cleanup::remove(
            &f.folder,
            &f.dir,
            &jobs,
            &book,
            empty,
            &[tree.id.clone(), uuid::Uuid::new_v4().to_string()]
        )
        .is_err());
        run(&f.dir, &["worktree", "lock", &tree.path]).unwrap();
        assert!(remove(&book, empty).is_err());
        run(&f.dir, &["worktree", "unlock", &tree.path]).unwrap();
        assert!(Path::new(&tree.path).join("readme").is_file());
        remove(&book, empty).unwrap();
        assert!(!Path::new(&tree.path).exists());
        assert!(!file_for(&f.folder, &tree.id).unwrap().exists());
        assert!(revision(&f.dir, "refs/heads/ai/test-1").is_err());
        assert_eq!(revision(&f.dir, "HEAD").unwrap(), f.base);
    }

    #[test]
    fn task_cleanup_preserves_ignored_untracked_hidden_and_unmerged_work() {
        let f = Fixture::new();
        let tree = f.create().checkout.unwrap();
        let book = cleanup_book(&tree);
        let remove = || {
            cleanup::remove(
                &f.folder,
                &f.dir,
                &Jobs::default(),
                &book,
                r#"{"tasks":[]}"#,
                std::slice::from_ref(&tree.id),
            )
        };
        let dir = Path::new(&tree.path);
        fs::write(dir.join("notes"), "mine").unwrap();
        assert!(remove().is_err());
        fs::write(common(&f.dir).unwrap().join("info/exclude"), "notes\n").unwrap();
        assert!(remove().is_err());
        assert_eq!(fs::read(dir.join("notes")).unwrap(), b"mine");
        fs::remove_file(dir.join("notes")).unwrap();
        run(
            &tree.path,
            &["update-index", "--assume-unchanged", "readme"],
        )
        .unwrap();
        fs::write(dir.join("readme"), "edit").unwrap();
        assert!(remove().is_err());
        run(
            &tree.path,
            &["update-index", "--no-assume-unchanged", "readme"],
        )
        .unwrap();
        run(&tree.path, &["add", "readme"]).unwrap();
        assert!(remove().is_err());
        run(&tree.path, &["commit", "-m", "task checkpoint"]).unwrap();
        assert!(remove().unwrap_err().contains("尚未合入"));
        assert_eq!(fs::read(dir.join("readme")).unwrap(), b"edit");
        run(&f.dir, &["merge", "--ff-only", "ai/test-1"]).unwrap();
        remove().unwrap();
        assert_eq!(fs::read(Path::new(&f.dir).join("readme")).unwrap(), b"edit");
    }

    fn preview(f: &Fixture, expected: &str, answers: &[String]) -> serde_json::Value {
        let r = f
            .op(Operation::Prepare {
                id: f.key.clone(),
                token: f.read().token,
                expected: expected.to_string(),
                resolutions: answers.to_vec(),
                manual: false,
            })
            .unwrap();
        serde_json::to_value(r).unwrap()
    }
    fn accept(
        f: &Fixture,
        expected: &str,
        plan: &serde_json::Value,
        answers: Vec<String>,
    ) -> Result<Review> {
        f.op(Operation::Accept {
            id: f.key.clone(),
            token: plan["token"].as_str().unwrap().into(),
            expected: expected.into(),
            merged: plan["proposal"]["merged"].as_str().unwrap().into(),
            resolutions: answers,
            manual: false,
            message: "feat: reviewed result".into(),
        })
    }

    #[test]
    fn local_approval_can_review_a_large_document_without_expanding_agent_input() {
        let f = Fixture::new();
        let task = f.create().checkout.unwrap();
        let file = Path::new(&task.path).join("analysis.md");
        let document = "Document a project component.\n".repeat(3500);
        fs::write(&file, &document).unwrap();
        let token = f.read().token;
        let prepare = |manual, resolutions| {
            f.op(Operation::Prepare {
                id: f.key.clone(),
                token: token.clone(),
                expected: f.base.clone(),
                resolutions,
                manual,
            })
        };
        assert!(prepare(false, vec![]).is_err());
        assert!(prepare(true, vec!["replacement".into()]).is_err());
        let plan = serde_json::to_value(prepare(true, vec![]).unwrap()).unwrap();
        assert!(plan["proposal"]["patch"].as_str().unwrap().len() > 80 * 1024);
        let apply = || {
            f.op(Operation::Accept {
                id: f.key.clone(),
                token: token.clone(),
                expected: f.base.clone(),
                manual: true,
                resolutions: vec![],
                merged: plan["proposal"]["merged"].as_str().unwrap().into(),
                message: "docs: review project".into(),
            })
        };
        fs::write(&file, "late edit\n").unwrap();
        assert!(apply().is_err());
        assert!(!Path::new(&f.dir).join("analysis.md").exists());
        fs::write(&file, &document).unwrap();
        assert!(apply().unwrap().integration.unwrap().included);
        assert_eq!(
            fs::read_to_string(Path::new(&f.dir).join("analysis.md"))
                .unwrap()
                .replace("\r\n", "\n"),
            document
        );
    }

    #[test]
    fn preview_is_isolated_and_accept_requires_exact_task_and_target() {
        let f = Fixture::new();
        let task = f.create().checkout.unwrap();
        let file = Path::new(&task.path).join("new.txt");
        fs::write(&file, "draft\n").unwrap();
        let plan = preview(&f, &f.base, &[]);
        assert!(plan["proposal"]["patch"]
            .as_str()
            .unwrap()
            .contains("+draft"));
        assert_eq!(revision(&task.path, "HEAD").unwrap(), f.base);
        assert_eq!(revision(&f.dir, "HEAD").unwrap(), f.base);
        assert!(run(&task.path, &["diff", "--cached", "--name-only"])
            .unwrap()
            .is_empty());
        fs::write(&file, "later\n").unwrap();
        assert!(accept(&f, &f.base, &plan, vec![]).is_err());
        fs::write(&file, "draft\n").unwrap();
        run(&f.dir, &["commit", "--allow-empty", "-m", "advance"]).unwrap();
        assert!(accept(&f, &f.base, &plan, vec![]).is_err());
        let expected = revision(&f.dir, "HEAD").unwrap();
        let current = preview(&f, &expected, &[]);
        let result = accept(&f, &expected, &current, vec![]).unwrap();
        assert!(result.integration.unwrap().included);
        assert_eq!(
            fs::read_to_string(Path::new(&f.dir).join("new.txt"))
                .unwrap()
                .replace("\r\n", "\n"),
            "draft\n"
        );
    }
    #[test]
    fn preview_only_applies_reviewed_text_resolutions_and_keeps_both_parents() {
        let f = Fixture::new();
        let task = f.create().checkout.unwrap();
        let file = Path::new(&f.dir).join("readme");
        fs::write(Path::new(&task.path).join("readme"), "task\n").unwrap();
        fs::write(&file, "target\n").unwrap();
        run(&f.dir, &["commit", "-am", "advance"]).unwrap();
        let expected = revision(&f.dir, "HEAD").unwrap();
        let first = preview(&f, &expected, &[]);
        assert_eq!(first["proposal"]["conflicts"][0]["target"], "target\n");
        assert!(accept(&f, &expected, &first, vec![]).is_err());
        let answers = vec!["target and task\n".into()];
        let plan = preview(&f, &expected, &answers);
        assert!(accept(&f, &expected, &plan, vec!["substituted".into()]).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "target\n");
        assert_eq!(revision(&task.path, "HEAD").unwrap(), f.base);
        let result = accept(&f, &expected, &plan, answers).unwrap();
        assert_eq!(
            fs::read_to_string(file).unwrap().replace("\r\n", "\n"),
            "target and task\n"
        );
        assert_eq!(revision(&f.dir, "HEAD^1").unwrap(), expected);
        assert_eq!(revision(&f.dir, "HEAD^2").unwrap(), result.tip);
    }
    #[test]
    fn checkpoints_stage_the_approved_bytes_and_reject_later_edits() {
        let f = Fixture::new();
        let tree = f.create().checkout.unwrap();
        let file = Path::new(&tree.path).join("readme");
        fs::write(&file, "reviewed").unwrap();
        let review = f.read();
        let captured = tempfile::tempdir().unwrap();
        review
            .verify_pending(&tree.path, &review.pending, Some(captured.path()))
            .unwrap();
        fs::write(&file, "autosave").unwrap();
        assert_eq!(
            fs::read_to_string(captured.path().join("readme")).unwrap(),
            "reviewed"
        );
        let previous_index =
            commit::fingerprint(&commit::git_path(&tree.path, "index").unwrap()).unwrap();
        assert!(commit::task_checkpoint(
            &tree.path,
            &tree.branch,
            &review.head,
            &review,
            "checkpoint"
        )
        .is_err());
        assert_eq!(revision(&tree.path, "HEAD").unwrap(), f.base);
        assert_eq!(
            commit::fingerprint(&commit::git_path(&tree.path, "index").unwrap()).unwrap(),
            previous_index
        );
        assert_eq!(fs::read_to_string(file).unwrap(), "autosave");
    }

    #[test]
    #[cfg(unix)]
    fn a_save_during_checkpoint_keeps_the_working_edit_and_original_head() {
        use std::os::unix::fs::PermissionsExt;

        let f = Fixture::new();
        let tree = f.create().checkout.unwrap();
        let file = Path::new(&tree.path).join("readme");
        fs::write(&file, "reviewed").unwrap();
        let review = f.read();
        let hook = Path::new(&f.dir).join(".git/hooks/pre-commit");
        fs::write(&hook, "#!/bin/sh\nprintf autosave > readme\n").unwrap();
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(f.commit(review.token).is_err());
        assert_eq!(revision(&tree.path, "HEAD").unwrap(), f.base);
        assert_eq!(fs::read_to_string(&file).unwrap(), "autosave");
        assert_eq!(run(&tree.path, &["show", ":readme"]).unwrap(), b"base");
        fs::remove_file(hook).unwrap();
        f.commit(f.read().token).unwrap();
        assert_eq!(
            run(&tree.path, &["show", "HEAD:readme"]).unwrap(),
            b"autosave"
        );
    }

    #[test]
    fn a_rename_is_reviewable_on_both_sides_and_keeps_the_index_operation() {
        let f = Fixture::new();
        let tree = f.create().checkout.unwrap();
        run(&tree.path, &["mv", "readme", "guide.txt"]).unwrap();
        let review = f.read();
        assert_eq!(review.pending.len(), 1);
        assert_eq!(review.pending[0].original.as_deref(), Some("readme"));
        for (path, status) in [("readme", "D"), ("guide.txt", "A")] {
            assert!(review
                .files
                .iter()
                .any(|c| c.path == path && c.index == status));
            let patch = super::super::diff(
                &tree.path,
                path,
                "reference-working",
                Some(&review.base),
                None,
                false,
            )
            .unwrap();
            assert!(patch.text.contains(path));
        }
        let saved = f.commit(review.token).unwrap();
        assert!(saved.pending.is_empty());
        assert_eq!(saved.files, review.files);
    }

    #[test]
    fn an_index_deletion_does_not_capture_the_replacement_file_twice() {
        let f = Fixture::new();
        let tree = f.create().checkout.unwrap();
        run(&tree.path, &["rm", "--cached", "--", "readme"]).unwrap();
        let file = Path::new(&tree.path).join("readme");
        fs::write(&file, "replacement").unwrap();
        let review = f.read();
        assert!(review.pending.iter().any(|c| c.index == "D"));
        assert!(review.pending.iter().any(|c| c.index == "?"));
        let captured = tempfile::tempdir().unwrap();
        review
            .verify_pending(&tree.path, &review.pending, Some(captured.path()))
            .unwrap();
        assert_eq!(
            fs::read(captured.path().join("readme")).unwrap(),
            b"replacement"
        );
        fs::write(&file, "new content").unwrap();
        assert!(review
            .verify_pending(&tree.path, &review.pending, None)
            .is_err());
        assert_eq!(revision(&tree.path, "HEAD").unwrap(), f.base);
    }

    #[test]
    fn renamed_files_keep_both_paths_after_edits_and_case_changes() {
        for name in ["README", "readme.toml"] {
            let f = Fixture::new();
            let tree = f.create().checkout.unwrap();
            run(&tree.path, &["mv", "-f", "readme", name]).unwrap();
            let path = Path::new(&tree.path).join(name);
            fs::write(&path, "updated\n").unwrap();
            let edited = f.read();
            assert!(edited
                .files
                .iter()
                .any(|c| c.path == "readme" && c.index == "D"));
            assert!(edited
                .files
                .iter()
                .any(|c| c.path == name && c.index == "A"));
            assert!(f.commit(edited.token).is_err());
            run(&tree.path, &["add", "--", name]).unwrap();
            let saved = f.commit(f.read().token).unwrap();
            assert_eq!(saved.files, edited.files);
            assert_eq!(
                run(&tree.path, &["show", &format!("HEAD:{name}")]).unwrap(),
                b"updated\n"
            );
            assert!(run(&tree.path, &["show", "HEAD:readme"]).is_err());
        }
    }

    #[test]
    fn retry_recovers_only_the_verified_worktree_and_preserves_local_changes() {
        let f = Fixture::new();
        let initial = f.create();
        assert!(!initial.recovered);
        let tree = initial.checkout.unwrap();
        let path = Path::new(&tree.path);
        let record = file_for(&f.folder, &tree.id).unwrap();
        let original = fs::read(&record).unwrap();
        fs::write(path.join("readme"), "staged").unwrap();
        run(&tree.path, &["add", "readme"]).unwrap();
        fs::write(path.join("readme"), "unstaged").unwrap();
        fs::write(path.join("report.md"), "draft").unwrap();
        assert!(f.op(Operation::Create(f.request(false))).is_err());
        let before = f.read();
        let bound = f.retry().unwrap();
        assert!(bound.recovered);
        assert_eq!(bound.token, before.token);
        assert_eq!(fs::read(&record).unwrap(), original);
        fs::remove_file(&record).unwrap();
        let orphan = f.retry().unwrap();
        assert!(orphan.recovered);
        assert_eq!(orphan.checkout, Some(tree.clone()));
        assert_eq!(orphan.token, before.token);
        assert_eq!(fs::read_to_string(path.join("report.md")).unwrap(), "draft");
        assert_eq!(fs::read_to_string(path.join("readme")).unwrap(), "unstaged");
        assert_eq!(
            text(run(&tree.path, &["show", ":readme"]).unwrap()),
            "staged"
        );
        assert_eq!(fs::read(&record).unwrap(), original);
        assert_eq!(revision(&f.dir, "HEAD").unwrap(), f.base);
        assert!(run(&f.dir, &["status", "--porcelain"]).unwrap().is_empty());
    }

    #[test]
    fn retry_rejects_foreign_locked_and_changed_checkouts_without_rebinding() {
        let f = Fixture::new();
        let tree = f.create().checkout.unwrap();
        let record = file_for(&f.folder, &tree.id).unwrap();
        let other = Fixture::new();
        let mut bad = tree.clone();
        bad.source = PathBuf::from(&other.dir);
        let bytes = serde_json::to_vec(&bad).unwrap();
        fs::write(&record, &bytes).unwrap();
        assert!(f.retry().is_err());
        assert_eq!(fs::read(&record).unwrap(), bytes);
        fs::remove_file(&record).unwrap();
        let admin = text(run(&tree.path, &["rev-parse", "--absolute-git-dir"]).unwrap());
        let lock = Path::new(&admin).join("index.lock");
        fs::write(&lock, "busy").unwrap();
        assert!(f.retry().unwrap_err().contains("被锁定"));
        assert_eq!(fs::read_to_string(&lock).unwrap(), "busy");
        fs::remove_file(lock).unwrap();
        run(&tree.path, &["switch", "-c", "ai/other"]).unwrap();
        assert!(f.retry().unwrap_err().contains("任务分支"));
        run(&tree.path, &["switch", &tree.branch]).unwrap();
        run(&tree.path, &["commit", "--allow-empty", "-m", "later"]).unwrap();
        assert!(f.retry().unwrap_err().contains("任务分支"));
        assert!(!record.exists());
        assert_eq!(
            text(run(&tree.path, &["log", "-1", "--format=%s"]).unwrap()),
            "later"
        );
    }

    #[test]
    fn retry_leaves_incomplete_directories_and_branch_collisions_intact() {
        let f = Fixture::new();
        run(&f.dir, &["branch", "ai/test-1"]).unwrap();
        assert!(f.retry().unwrap_err().contains("任务分支已存在"));
        let root = f.folder.join("checkouts").join(&f.key);
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("original.md"), "keep").unwrap();
        assert!(f.retry().unwrap_err().contains("不完整"));
        assert_eq!(
            fs::read_to_string(root.join("original.md")).unwrap(),
            "keep"
        );
        assert!(!file_for(&f.folder, &f.key).unwrap().exists());
    }

    #[cfg(unix)]
    #[test]
    fn checkout_timeout_leaves_a_recoverable_worktree_without_repeating_hooks() {
        use std::{cell::RefCell, os::unix::fs::PermissionsExt, time::Duration};
        let f = Fixture::new();
        let hook = Path::new(&f.dir).join(".git/hooks/post-checkout");
        fs::write(&hook,"#!/bin/sh\necho once >> report.md\nprintf 'Updating files:  45%% (9/20)\\r' >&2\nexec sleep 15\n").unwrap();
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
        let updates = RefCell::new(Vec::new());
        let jobs = Jobs::default();
        let failure = worktree::start(
            &f.folder,
            &f.dir,
            f.request(false),
            &jobs.reserve(&f.key, Some(&f.key)).unwrap(),
            |s| updates.borrow_mut().push(s),
            Duration::from_secs(2),
        )
        .unwrap_err();
        assert!(failure.contains("Git 检出超时"));
        assert!(!file_for(&f.folder, &f.key).unwrap().exists());
        assert!(updates
            .borrow()
            .contains(&worktree::Progress::Checkout { percent: Some(45) }));
        let recovered = perform(
            &f.folder,
            &f.dir,
            Operation::Create(f.request(true)),
            &jobs,
            |s| updates.borrow_mut().push(s),
        )
        .unwrap();
        let progress = updates.into_inner();
        assert!(progress.contains(&worktree::Progress::Recovering));
        assert_eq!(progress.last(), Some(&worktree::Progress::Verifying));
        assert!(recovered.recovered);
        assert_eq!(
            fs::read_to_string(Path::new(&recovered.checkout.unwrap().path).join("report.md"))
                .unwrap(),
            "once\n"
        );
    }

    #[test]
    fn create_checks_the_source_branch_even_when_head_is_unchanged() {
        let f = Fixture::new();
        run(&f.dir, &["switch", "-c", "other"]).unwrap();
        assert_eq!(revision(&f.dir, "HEAD").unwrap(), f.base);
        let create = || {
            serde_json::from_value(serde_json::json!({
                "action":"create", "id":f.key, "branch":"ai/sample",
                "base":f.base, "sourceBranch":"main",
            }))
            .unwrap()
        };
        assert!(f.op(create()).is_err());
        run(&f.dir, &["switch", "--detach", "main"]).unwrap();
        assert!(f.op(create()).is_err());
        run(&f.dir, &["switch", "main"]).unwrap();
        run(&f.dir, &["commit", "--allow-empty", "-m", "changed head"]).unwrap();
        assert!(f.op(create()).is_err());
        assert!(!file_for(&f.folder, &f.key).unwrap().exists());
        assert!(revision(&f.dir, "refs/heads/ai/sample").is_err());
    }

    #[test]
    fn only_the_isolated_checkout_rolls_back_and_restores_and_integration_is_guarded() {
        let f = Fixture::new();
        let repo = Path::new(&f.dir);
        fs::write(repo.join("readme"), "user edit").unwrap();
        let before = f.create();
        let tree = before.checkout.unwrap();
        let path = Path::new(&tree.path);
        assert_eq!(fs::read_to_string(path.join("readme")).unwrap(), "base");
        fs::write(path.join("readme"), "agent edit").unwrap();
        fs::write(path.join("new file"), "first").unwrap();
        let shown = f.read();
        assert_eq!(shown.files.len(), 2);
        fs::write(path.join("new file"), "other").unwrap();
        assert!(f.commit(shown.token).is_err());
        assert!(f
            .op(Operation::Rollback {
                id: f.key.clone(),
                token: f.read().token
            })
            .is_err());
        let seal = f.commit(f.read().token).unwrap();
        assert_ne!(seal.head, f.base);
        assert_eq!(seal.files.len(), 2);
        assert!(seal.pending.is_empty());
        let rollback = f
            .op(Operation::Rollback {
                id: f.key.clone(),
                token: seal.token,
            })
            .unwrap();
        assert!(rollback.detached);
        assert!(!path.join("new file").exists());
        assert!(job_directory(&f.folder, &f.dir, &f.key).is_err());
        assert_eq!(
            fs::read_to_string(repo.join("readme")).unwrap(),
            "user edit"
        );
        let restored = f
            .op(Operation::Restore {
                id: f.key.clone(),
                token: rollback.token,
            })
            .unwrap();
        assert!(!restored.detached);
        assert_eq!(restored.head, seal.head);
        assert_eq!(fs::read_to_string(path.join("new file")).unwrap(), "other");
        let integrate = || {
            f.op(Operation::Integrate {
                id: f.key.clone(),
                token: restored.token.clone(),
                target: "main".into(),
                expected: f.base.clone(),
            })
        };
        assert!(integrate().is_err());
        fs::write(repo.join("readme"), "base").unwrap();
        integrate().unwrap();
        assert_eq!(revision(&f.dir, "HEAD").unwrap(), seal.head);
        assert_eq!(fs::read_to_string(repo.join("new file")).unwrap(), "other");
        assert!(integrate().is_err());
    }

    #[test]
    fn integration_and_rollback_refuse_hidden_worktree_changes() {
        let f = Fixture::new();
        let tree = f.create().checkout.unwrap();
        let path = Path::new(&tree.path);
        fs::write(path.join("readme"), "task").unwrap();
        fs::write(path.join("ignored.txt"), "add").unwrap();
        let saved = f.commit(f.read().token).unwrap();
        let rollback = || {
            f.op(Operation::Rollback {
                id: f.key.clone(),
                token: saved.token.clone(),
            })
        };
        run(
            &tree.path,
            &["update-index", "--assume-unchanged", "readme"],
        )
        .unwrap();
        fs::write(path.join("readme"), "invisible").unwrap();
        assert!(rollback().is_err());
        assert_eq!(
            fs::read_to_string(path.join("readme")).unwrap(),
            "invisible"
        );
        fs::write(path.join("readme"), "task").unwrap();
        run(
            &tree.path,
            &["update-index", "--no-assume-unchanged", "readme"],
        )
        .unwrap();
        let root = Path::new(&f.dir);
        let merge = || {
            f.op(Operation::Integrate {
                id: f.key.clone(),
                token: saved.token.clone(),
                target: "main".into(),
                expected: f.base.clone(),
            })
        };
        run(&f.dir, &["update-index", "--skip-worktree", "readme"]).unwrap();
        fs::write(root.join("readme"), "local").unwrap();
        assert!(merge().is_err());
        assert_eq!(fs::read_to_string(root.join("readme")).unwrap(), "local");
        fs::write(root.join("readme"), "base").unwrap();
        run(&f.dir, &["update-index", "--no-skip-worktree", "readme"]).unwrap();
        fs::write(root.join(".git/info/exclude"), "ignored.txt\n").unwrap();
        fs::write(root.join("ignored.txt"), "keep").unwrap();
        assert!(merge().is_err());
        assert_eq!(
            fs::read_to_string(root.join("ignored.txt")).unwrap(),
            "keep"
        );
        assert_eq!(revision(&f.dir, "HEAD").unwrap(), f.base);
    }

    #[test]
    fn a_merge_conflict_is_pending_until_the_matching_commit_is_included() {
        let f = Fixture::new();
        let tree = f.create().checkout.unwrap();
        fs::write(Path::new(&tree.path).join("readme"), "agent\n").unwrap();
        let saved = f.commit(f.read().token).unwrap();
        let file = Path::new(&f.dir).join("readme");
        fs::write(&file, "local\n").unwrap();
        run(&f.dir, &["commit", "-am", "local"]).unwrap();
        let head = revision(&f.dir, "HEAD").unwrap();
        let integrate = || {
            f.op(Operation::Integrate {
                id: f.key.clone(),
                token: saved.token.clone(),
                target: "main".into(),
                expected: head.clone(),
            })
        };
        let state = integrate().unwrap().integration.unwrap();
        assert!(state.pending && !state.included);
        assert!(job_directory(&f.folder, &f.dir, &f.key).is_err());
        assert_eq!(state.target, "main");
        assert!(integrate().is_err());
        assert!(f
            .op(Operation::Rollback {
                id: f.key.clone(),
                token: saved.token.clone()
            })
            .is_err());
        run(&f.dir, &["merge", "--abort"]).unwrap();
        let aborted = f.read().integration.unwrap();
        assert!(!aborted.pending && !aborted.included);
        assert!(job_directory(&f.folder, &f.dir, &f.key).is_ok());
        assert!(integrate().unwrap().integration.unwrap().pending);
        fs::write(&file, "resolved\n").unwrap();
        run(&f.dir, &["add", "readme"]).unwrap();
        run(&f.dir, &["commit", "--no-edit"]).unwrap();
        let done = f.read().integration.unwrap();
        assert!(!done.pending && done.included);
    }

    #[test]
    fn refuses_wrong_repository_moved_tip_changed_branch_and_invalid_task_ids() {
        let f = Fixture::new();
        let create = |id: &str, name: &str, base: &str| {
            f.op(Operation::Create(worktree::Request {
                id: id.into(),
                branch: name.into(),
                source_branch: "main".into(),
                base: base.into(),
                retry: true,
            }))
        };
        assert!(create("../relative", "ai/a", &f.base).is_err());
        assert!(create(&f.key, "main", &f.base).is_err());
        assert!(create(&f.key, "ai/a", "HEAD").is_err());
        let tree = f.create().checkout.unwrap();
        let other = Fixture::new();
        assert!(checkout(&f.folder, &other.dir, &tree.id).is_err());
        run(&tree.path, &["switch", "-c", "different"]).unwrap();
        assert!(review(&f.folder, &f.dir, Some(&f.key)).is_err());
        assert!(job_directory(&f.folder, &f.dir, &tree.id).is_err());
        assert!(create(&f.key, "ai/b", &f.base).is_err());
    }
}

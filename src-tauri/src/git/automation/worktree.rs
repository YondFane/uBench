use super::{
    as_str, branch, check_root, checkout, file_for, review, revision, run, text, verify_location,
    Checkout, Result, Review, BRANCH_OPERATION, INVALID,
};
use crate::git::{git_command, rewrite::ensure_idle};
use crate::workbench::jobs::{execute, Ticket};
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::Path, time::Duration};

pub(super) const CHECKOUT_TIMEOUT: Duration = Duration::from_secs(300);
const TIMED_OUT: &str = "Git 检出超时。已保留现场，请重试以检查并恢复工作目录。";
const SOURCE_CHANGED: &str = "项目分支或起始提交已改变。请核对原分支和提交，或新建任务。";
const OCCUPIED: &str = "已存在其他任务目录或绑定记录。未覆盖文件，请检查后新建任务。";
const PARTIAL: &str = "任务目录不完整或仍被锁定。已保留文件，请检查 Git 工作目录后重试。";
const BRANCH_CHANGED: &str = "任务分支或提交与创建记录不符。请检查任务分支后重试。";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Request {
    pub id: String,
    pub branch: String,
    pub source_branch: String,
    pub base: String,
    #[serde(default)]
    pub retry: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(tag = "stage", rename_all = "camelCase")]
pub(crate) enum Progress {
    Checking,
    Checkout { percent: Option<u8> },
    Recovering,
    Verifying,
}

fn check_source(dir: &str, tree: &Checkout) -> Result<()> {
    ensure_idle(dir)?;
    if tree.source_branch.is_empty()
        || branch(dir)? != tree.source_branch
        || revision(dir, "HEAD")? != tree.base
        || check_root(dir)? != tree.source
    {
        return Err(SOURCE_CHANGED.into());
    }
    Ok(())
}

fn exists(path: &Path) -> Result<bool> {
    match path.symlink_metadata() {
        Ok(meta) if crate::files::unsafe_copy_entry(&meta) => Err(OCCUPIED.into()),
        Ok(_) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

pub(super) fn check_tree(folder: &Path, dir: &str, tree: &Checkout, bound: bool) -> Result<()> {
    let path = &tree.path;
    if !exists(&Path::new(path).join(".git"))? {
        return Err(PARTIAL.into());
    }
    verify_location(folder, tree, dir).map_err(|_| OCCUPIED)?;
    let admin = text(run(path, &["rev-parse", "--absolute-git-dir"])?);
    let admin = Path::new(&admin);
    if !admin.join("index").is_file()
        || exists(&admin.join("index.lock"))?
        || exists(&admin.join("locked"))?
    {
        return Err(PARTIAL.into());
    }
    ensure_idle(path)?;
    // An unbound checkout must still point to the exact starting commit.
    // 未绑定的工作目录必须仍然指向原始起点提交。
    if branch(path)? != tree.branch || (!bound && revision(path, "HEAD")? != tree.base) {
        return Err(BRANCH_CHANGED.into());
    }
    Ok(())
}

fn percent(line: &str) -> Option<u8> {
    let (number, _) = line
        .trim_start()
        .strip_prefix("Updating files:")?
        .split_once('%')?;
    number.trim().parse::<u8>().ok().filter(|n| *n <= 100)
}

fn add(
    tree: &Checkout,
    dir: &str,
    ticket: &Ticket,
    progress: &impl Fn(Progress),
    timeout: Duration,
) -> Result<()> {
    let mut command = git_command(
        dir,
        &[
            "worktree",
            "add",
            "--no-track",
            "-b",
            &tree.branch,
            "--",
            &tree.path,
            &tree.base,
        ],
    );
    progress(Progress::Checkout { percent: None });
    let mut partial = String::new();
    let mut last = None;
    let outcome = execute(ticket, &mut command, vec![], timeout, |frame| {
        if frame.stream != "stderr" {
            return;
        }
        // Only forward Git's numeric progress, never hook output or file names.
        // 仅转发 Git 的数字进度，不发送钩子输出或文件名。
        partial.push_str(&frame.text);
        let mut lines = partial.split(['\r', '\n']);
        let tail = lines.next_back().unwrap_or_default();
        if let Some(n) = lines.filter_map(percent).next_back() {
            if last.is_none_or(|prev| n > prev) {
                last = Some(n);
                progress(Progress::Checkout { percent: last });
            }
        }
        partial = if tail.len() <= 256 {
            tail.to_owned()
        } else {
            String::new()
        };
    })?;
    if outcome.timed_out {
        return Err(TIMED_OUT.into());
    }
    if ticket.cancelled() {
        return Err("已取消任务。".into());
    }
    if !outcome.success {
        let detail = outcome.stderr.trim();
        return Err(if detail.is_empty() {
            "Git 检出失败，请检查任务目录后重试。".into()
        } else {
            detail.into()
        });
    }
    Ok(())
}

pub(super) fn start(
    folder: &Path,
    dir: &str,
    request: Request,
    ticket: &Ticket,
    progress: impl Fn(Progress),
    timeout: Duration,
) -> Result<Review> {
    progress(Progress::Checking);
    let record = file_for(folder, &request.id)?;
    let location = folder.join("checkouts").join(&request.id);
    let tree = Checkout {
        id: request.id,
        branch: request.branch,
        base: request.base,
        source_branch: request.source_branch,
        source: check_root(dir)?,
        path: as_str(&location)?.into(),
    };
    if !tree.branch.starts_with("ai/") || tree.branch.len() > 120 || tree.branch.contains('@') {
        return Err("任务分支必须以 ai/ 开头，且不超过 120 字节。".into());
    }
    let reference = format!("refs/heads/{}", tree.branch);
    run(dir, &["check-ref-format", &reference])?;
    for parent in [
        record.parent().ok_or(INVALID)?,
        location.parent().ok_or(INVALID)?,
    ] {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        if crate::files::unsafe_copy_entry(&parent.symlink_metadata().map_err(|e| e.to_string())?)
            || parent
                .canonicalize()
                .map_err(|e| e.to_string())?
                .starts_with(&tree.source)
        {
            return Err(INVALID.into());
        }
    }
    check_source(dir, &tree)?;
    let bound = exists(&record)?;
    let recovered = exists(&location)?;
    if bound || recovered {
        if !request.retry {
            return Err(OCCUPIED.into());
        }
        progress(Progress::Recovering);
        if !recovered {
            return Err(PARTIAL.into());
        }
        if bound && checkout(folder, dir, &tree.id).map_err(|_| OCCUPIED)? != tree {
            return Err(OCCUPIED.into());
        }
    } else {
        if !run(dir, &["for-each-ref", "--format=%(refname)", &reference])?.is_empty() {
            return Err("任务分支已存在，但找不到对应的工作目录。请检查分支或新建任务。".into());
        }
        // Git creates a new ref from a fixed commit. Never hold the global branch lock across hooks.
        // Git 从指定提交创建新引用，运行钩子期间不占用全局分支锁。
        add(&tree, dir, ticket, &progress, timeout)?;
    }
    progress(Progress::Verifying);
    let _guard = BRANCH_OPERATION.lock().map_err(|e| e.to_string())?;
    check_source(dir, &tree)?;
    check_tree(folder, dir, &tree, bound)?;
    if ticket.cancelled() {
        return Err("已取消任务。".into());
    }
    if !bound {
        let mut file = tempfile::NamedTempFile::new_in(record.parent().ok_or(INVALID)?)
            .map_err(|e| e.to_string())?;
        file.write_all(&serde_json::to_vec(&tree).map_err(|e| e.to_string())?)
            .and_then(|_| file.as_file().sync_all())
            .map_err(|e| e.to_string())?;
        file.persist_noclobber(record).map_err(|e| e.to_string())?;
    }
    let mut state = review(folder, dir, Some(&tree.id))?;
    if state.checkout.as_ref() != Some(&tree)
        || state.detached
        || state.merge
        || state.integration.as_ref().is_some_and(|s| s.pending)
    {
        return Err(BRANCH_CHANGED.into());
    }
    state.recovered = recovered;
    Ok(state)
}

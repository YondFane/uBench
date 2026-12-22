use super::{
    branch, checkout, file_for, revision, run, worktree, Checkout, Jobs, Result, BRANCH_OPERATION,
    INVALID, STALE,
};
use crate::git::rewrite::ensure_idle;
use serde_json::Value;
use std::{collections::HashSet, path::Path};

const UNSAFE: &str =
    "工作目录含有改动、未跟踪或忽略的文件，或索引隐藏了文件。请先处理，或仅删除任务记录。";
const UNMERGED: &str = "任务分支尚未合入原目标分支。请先合入，或仅删除任务记录。";
const PARTIAL: &str = "Git 清理未全部完成，已保留任务记录。请核对工作目录和本地分支。";

fn validate(folder: &Path, dir: &str, tree: &Checkout) -> Result<String> {
    worktree::check_tree(folder, dir, tree, true)?;
    ensure_idle(dir)?;
    if tree.branch == tree.source_branch || branch(dir)? != tree.source_branch {
        return Err("请切回原目标分支后清理，或仅删除任务记录。".into());
    }
    let reference = format!("refs/heads/{}", tree.branch);
    run(dir, &["check-ref-format", &reference])?;
    let tip = revision(dir, &reference)?;
    if revision(&tree.path, "HEAD")? != tip
        || run(dir, &["merge-base", "--is-ancestor", &tree.base, &tip]).is_err()
    {
        return Err(STALE.into());
    }
    run(dir, &["merge-base", "--is-ancestor", &tip, "HEAD"]).map_err(|_| UNMERGED)?;
    // Git worktree remove can silently discard ignored files and trust hidden index entries.
    // Git 移除工作目录时可能丢弃忽略文件，并跳过索引中隐藏的改动。
    let flags = run(&tree.path, &["ls-files", "-v", "-z"])?;
    if flags
        .split(|b| *b == 0)
        .any(|row| !row.is_empty() && !row.starts_with(b"H "))
        || !run(
            &tree.path,
            &[
                "status",
                "--porcelain=v1",
                "-z",
                "--untracked-files=all",
                "--ignored",
                "--ignore-submodules=none",
            ],
        )?
        .is_empty()
    {
        return Err(UNSAFE.into());
    }
    Ok(tip)
}

fn remove_tree(folder: &Path, dir: &str, tree: &Checkout, tip: &str) -> Result<()> {
    if checkout(folder, dir, &tree.id)? != *tree || validate(folder, dir, tree)? != tip {
        return Err(STALE.into());
    }
    run(dir, &["worktree", "remove", "--", &tree.path])?;
    let reference = format!("refs/heads/{}", tree.branch);
    if revision(dir, &reference).as_deref() != Ok(tip)
        || branch(dir).as_deref() != Ok(tree.source_branch.as_str())
        || run(dir, &["branch", "-d", "--", &tree.branch]).is_err()
    {
        return Err(PARTIAL.into());
    }
    std::fs::remove_file(file_for(folder, &tree.id)?).map_err(|_| PARTIAL.into())
}

pub(crate) fn remove(
    folder: &Path,
    dir: &str,
    jobs: &Jobs,
    previous: &str,
    next: &str,
    ids: &[String],
) -> Result<()> {
    let tasks = |data: &str| -> Result<Vec<Value>> {
        let mut book: Value = serde_json::from_str(data).map_err(|_| INVALID)?;
        serde_json::from_value(book["tasks"].take()).map_err(|_| INVALID.into())
    };
    let old = tasks(previous)?;
    let remaining = tasks(next)?;
    let mut seen = HashSet::new();
    let mut checked = Vec::new();
    let _guard = BRANCH_OPERATION.lock().map_err(|e| e.to_string())?;
    // Only persisted bindings can supply deletion paths. Preflight the whole selection first.
    // 仅使用持久化绑定中记录的清理路径。先检查全部选中项，再开始清理。
    for id in ids {
        if !seen.insert(id) || remaining.iter().any(|task| task["id"] == *id) {
            return Err(INVALID.into());
        }
        let task = old.iter().find(|task| task["id"] == *id).ok_or(INVALID)?;
        let tree = checkout(folder, dir, id).map_err(|_| INVALID)?;
        if task["path"] != tree.path
            || task["branch"] != tree.branch
            || task["target"] != tree.source_branch
            || task["base"] != tree.base
            || task["merging"].as_str().is_some_and(|s| !s.is_empty())
            || matches!(
                task["phase"].as_str(),
                Some("running" | "checking" | "creating" | "stopping")
            )
        {
            return Err(STALE.into());
        }
        let _ticket = jobs.reserve(&uuid::Uuid::new_v4().to_string(), Some(id))?;
        crate::workbench::runtime::ensure_idle(folder, id)?;
        let tip = validate(folder, dir, &tree)?;
        checked.push((tree, tip));
    }
    for (i, (tree, tip)) in checked.iter().enumerate() {
        let result = jobs
            .reserve(&uuid::Uuid::new_v4().to_string(), Some(&tree.id))
            .and_then(|_ticket| {
                crate::workbench::runtime::ensure_idle(folder, &tree.id)?;
                remove_tree(folder, dir, tree, tip)
            });
        if let Err(err) = result {
            return Err(if i == 0 { err } else { PARTIAL.into() });
        }
    }
    Ok(())
}

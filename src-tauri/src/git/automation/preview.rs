use super::{
    branch, checked, commit, revision, run, text, Result, Review, DIRTY, STALE, TOO_LARGE,
};
use crate::git::{git_command, rewrite, run_command_with_input};
use serde::Serialize;
use std::path::Path;

const MANUAL: &str = "此变更需要手动审查，请在变更审查中处理。";
const MAX: usize = 80 * 1024;

#[derive(Debug, Serialize)]
pub(super) struct Proposal {
    tree: String,
    merged: String,
    patch: String,
    conflicts: Vec<Conflict>,
}

#[derive(Debug, Serialize)]
struct Conflict {
    path: String,
    target: String,
    task: String,
}

fn tree_at(dir: &str, head: &str) -> Result<String> {
    Ok(text(run(
        dir,
        &["rev-parse", "--verify", &format!("{head}^{{tree}}")],
    )?))
}
fn target(dir: &str, name: &str, expected: &str) -> Result<()> {
    if name.is_empty() || branch(dir)? != name || revision(dir, "HEAD")? != expected {
        return Err(STALE.into());
    }
    if !commit::status_for_commit(dir)?.is_empty() {
        return Err(DIRTY.into());
    }
    Ok(())
}

fn patch(dir: &str, from: &str, to: &str, limit: usize) -> Result<String> {
    let args = ["diff", "--no-ext-diff", "--no-textconv", "--no-renames"];
    let raw = run(dir, &[&args[..], &["--binary", from, to, "--"]].concat())?;
    if raw.len() > limit || raw.is_empty() {
        return Err(MANUAL.into());
    }
    let diff = String::from_utf8(raw).map_err(|_| MANUAL)?;
    if diff.lines().any(|s| {
        s == "GIT binary patch"
            || s.starts_with("new file mode 120")
            || s.starts_with("new file mode 160")
            || s.starts_with("new mode 120")
            || s.starts_with("new mode 160")
    }) {
        return Err(MANUAL.into());
    }
    Ok(diff)
}

// Resolve only complete conflict blocks from Git. The model never supplies paths or commands.
// 只替换 Git 标出的完整冲突块。模型不提供文件路径或命令。
fn resolve(
    dir: &str,
    tree: &str,
    paths: &[&str],
    answers: &[String],
) -> Result<(String, Vec<Conflict>)> {
    let temp = tempfile::tempdir().map_err(|e| e.to_string())?;
    let index = temp.path().join("index");
    let git = |args: &[&str]| commit::with_index(dir, &index, args, None);
    git(&["read-tree", tree])?;
    let mut conflicts = Vec::new();
    let mut total = 0;
    for path in paths {
        let raw = run(dir, &["cat-file", "blob", &format!("{tree}:{path}")])?;
        total += raw.len();
        if total > MAX || raw.contains(&0) {
            return Err(MANUAL.into());
        }
        let content = String::from_utf8(raw).map_err(|_| MANUAL)?;
        let mut out = String::new();
        let before = conflicts.len();
        let mut lines = content.split_inclusive('\n');
        while let Some(line) = lines.next() {
            if !line.starts_with("<<<<<<< ") {
                if marker(line) {
                    return Err(MANUAL.into());
                }
                out.push_str(line);
                continue;
            }
            let mut target = String::new();
            let mut task = String::new();
            let mut separator = false;
            loop {
                let item = lines.next().ok_or(MANUAL)?;
                if item.starts_with(">>>>>>> ") && separator {
                    break;
                }
                if item == "=======\n" && !separator {
                    separator = true;
                    continue;
                }
                if marker(item) {
                    return Err(MANUAL.into());
                }
                if separator {
                    task.push_str(item)
                } else {
                    target.push_str(item)
                }
            }
            if !answers.is_empty() {
                let replacement = answers.get(conflicts.len()).ok_or(STALE)?;
                if replacement.trim().is_empty()
                    || replacement.len() > MAX
                    || replacement.contains('\0')
                    || replacement.lines().any(marker)
                {
                    return Err(MANUAL.into());
                }
                out.push_str(replacement);
                if !replacement.ends_with('\n') {
                    out.push('\n');
                }
            }
            conflicts.push(Conflict {
                path: path.to_string(),
                target,
                task,
            });
        }
        if conflicts.len() == before || conflicts.len() > 16 {
            return Err(MANUAL.into());
        }
        if !answers.is_empty() {
            let blob = text(run_command_with_input(
                git_command(dir, &["hash-object", "-w", "--stdin"]),
                Some(out.into_bytes()),
            )?);
            git(&["update-index", "--cacheinfo", "100644", &blob, path])?;
        }
    }
    if answers.is_empty() {
        return Ok((String::new(), conflicts));
    }
    if answers.len() != conflicts.len() {
        return Err(STALE.into());
    }
    Ok((text(git(&["write-tree"])?), conflicts))
}
fn marker(line: &str) -> bool {
    ["<<<<<<<", "=======", ">>>>>>>", "|||||||"]
        .iter()
        .any(|m| line.starts_with(m))
}

// Build an unreferenced merge candidate. Neither checkout changes during review.
// 创建无分支引用的合入候选，审查期间两个工作目录均保持不变。
fn candidate(
    dir: &str,
    head: &str,
    tree: &str,
    expected: &str,
    answers: &[String],
) -> Result<(String, Vec<Conflict>)> {
    if run(dir, &["merge-base", "--is-ancestor", expected, head]).is_ok() {
        if !answers.is_empty() {
            return Err(STALE.into());
        }
        return Ok((tree.to_owned(), vec![]));
    }
    let tip = if tree_at(dir, head)? == tree {
        head.to_owned()
    } else {
        let mut draft = git_command(
            dir,
            &["commit-tree", tree, "-p", head, "-m", "uBench preview"],
        );
        draft
            .env("GIT_AUTHOR_DATE", "2000-01-01T00:00:00Z")
            .env("GIT_COMMITTER_DATE", "2000-01-01T00:00:00Z");
        text(run_command_with_input(draft, None)?)
    };
    let cmd = git_command(
        dir,
        &[
            "-c",
            "merge.conflictStyle=merge",
            "merge-tree",
            "--write-tree",
            "--stdin",
            "-z",
        ],
    );
    let raw = run_command_with_input(cmd, Some(format!("{expected} {tip}\n").into_bytes()))?;
    if raw.len() > MAX {
        return Err(TOO_LARGE.into());
    }
    let mut items = std::str::from_utf8(&raw).map_err(|_| MANUAL)?.split('\0');
    let status = items.next().ok_or(MANUAL)?;
    let merged = items
        .next()
        .filter(|v| v.len() == expected.len() && v.bytes().all(|c| c.is_ascii_hexdigit()))
        .ok_or(MANUAL)?;
    if status == "1" && answers.is_empty() {
        return Ok((merged.into(), vec![]));
    }
    if status != "0" {
        return Err(MANUAL.into());
    }
    let entries: Vec<_> = items.by_ref().take_while(|s| !s.is_empty()).collect();
    let (groups, remainder) = entries.as_chunks::<3>();
    if groups.is_empty() || !remainder.is_empty() || groups.len() > 16 {
        return Err(MANUAL.into());
    }
    let mut paths = vec![];
    for group in groups {
        let mut path = None;
        for (i, item) in group.iter().enumerate() {
            let (meta, file) = item.split_once('\t').ok_or(MANUAL)?;
            if !meta.starts_with("100644 ")
                || !meta.ends_with(&format!(" {}", i + 1))
                || path.is_some_and(|p| p != file)
            {
                return Err(MANUAL.into());
            }
            path = Some(file);
        }
        paths.push(path.ok_or(MANUAL)?);
    }
    resolve(dir, merged, &paths, answers)
}

pub(super) fn prepare(
    folder: &Path,
    dir: &str,
    id: &str,
    token: &str,
    expected: &str,
    answers: &[String],
    manual: bool,
) -> Result<Review> {
    // Larger diffs stay local and must never use generated conflict replacements.
    // 大差异仅限本地预览，禁止使用自动生成的冲突替换内容。
    if manual && !answers.is_empty() {
        return Err(MANUAL.into());
    }
    let limit = if manual { super::LIMIT } else { MAX };
    let (task, mut state) = checked(folder, dir, id, token, false)?;
    target(dir, &task.source_branch, expected)?;
    if state
        .pending
        .iter()
        .any(|c| c.working != " " && !matches!(c.index.as_str(), "?" | " "))
        || state.files.is_empty()
        || state
            .integration
            .as_ref()
            .is_some_and(|s| s.included && state.pending.is_empty())
    {
        return Err(MANUAL.into());
    }
    let tree = if state.pending.is_empty() {
        tree_at(dir, &state.head)?
    } else {
        commit::task_object(&task.path, &task.branch, &state.head, &state, None)?
    };
    rewrite::guard_task_paths(dir, &state.base, &tree)?;
    let (merged, conflicts) = candidate(dir, &state.head, &tree, expected, answers)?;
    let diff = if merged.is_empty() {
        patch(dir, &state.base, &tree, limit)?
    } else {
        rewrite::guard_task_paths(dir, expected, &merged)?;
        run(
            dir,
            &[
                "diff",
                "--check",
                "--no-ext-diff",
                "--no-textconv",
                expected,
                &merged,
                "--",
            ],
        )
        .map_err(|_| "合入预检未通过，请检查空白错误和冲突标记。")?;
        patch(dir, expected, &merged, limit)?
    };
    state.proposal = Some(Proposal {
        tree,
        merged,
        patch: diff,
        conflicts,
    });
    Ok(state)
}

pub(super) fn accept(
    folder: &Path,
    dir: &str,
    review: Review,
    expected: &str,
    merged: &str,
    message: &str,
) -> Result<String> {
    let proposal = review.proposal.as_ref().ok_or(STALE)?;
    let task = review.checkout.as_ref().ok_or(STALE)?;
    if merged.is_empty()
        || proposal.merged != merged
        || message.trim().is_empty()
        || message.len() > 2048
        || message.contains('\0')
    {
        return Err(STALE.into());
    }
    target(dir, &task.source_branch, expected)?;
    let tip = if review.pending.is_empty() {
        review.tip.clone()
    } else {
        commit::task_checkpoint(&task.path, &task.branch, &review.head, &review, message)?
    };
    if tree_at(dir, &tip)? != proposal.tree {
        return Err(STALE.into());
    }
    let new_head = if proposal.tree == merged
        && run(dir, &["merge-base", "--is-ancestor", expected, &tip]).is_ok()
    {
        tip.clone()
    } else {
        text(run_command_with_input(
            git_command(
                dir,
                &["commit-tree", merged, "-p", expected, "-p", &tip, "-F", "-"],
            ),
            Some(message.as_bytes().to_vec()),
        )?)
    };
    let latest = super::review(folder, dir, Some(&task.id))?;
    if latest.tip != tip
        || latest.detached
        || latest.merge
        || !commit::status_for_commit(&task.path)?.is_empty()
    {
        return Err(STALE.into());
    }
    rewrite::guard_task_paths(dir, expected, &new_head)?;
    target(dir, &task.source_branch, expected)?;
    run(
        dir,
        &[
            "merge",
            "--ff-only",
            "--no-squash",
            "--no-autostash",
            "--no-overwrite-ignore",
            &new_head,
        ],
    )?;
    if branch(dir)? != task.source_branch || revision(dir, "HEAD")? != new_head {
        return Err(STALE.into());
    }
    Ok(new_head)
}

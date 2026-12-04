use super::{
    revision, root, run, text, validate_branch_name, validate_reference, validate_remote,
    BRANCH_OPERATION, LIMIT,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::path::Path;
use uuid::Uuid;

#[derive(Clone, Deserialize, Serialize)]
pub struct ResetTarget {
    reference: String,
    head: String,
    commit: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ResetMode {
    Soft,
    Mixed,
    Hard,
}

#[derive(Serialize)]
pub struct ResetPreview {
    root: String,
    target: ResetTarget,
    removed: usize,
    hard_block: Option<String>,
    changed_paths: Vec<String>,
}

#[derive(Serialize)]
pub struct ResetResult {
    backup: String,
    upstream: bool,
}

fn full_commit(directory: &str, oid: &str) -> Result<String, String> {
    if !matches!(oid.len(), 40 | 64) || !oid.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("提交引用无效。".into());
    }
    let resolved = revision(directory, oid)?;
    if resolved != oid {
        return Err("提交引用无效。".into());
    }
    Ok(resolved)
}

fn commits_between(directory: &str, from: &str, to: &str) -> Result<usize, String> {
    text(run(
        directory,
        &["rev-list", "--count", &format!("{from}..{to}"), "--"],
    )?)
    .parse()
    .map_err(|_| "无法读取提交数量。".into())
}

fn validate_current(directory: &str, target: &ResetTarget) -> Result<(), String> {
    let current = run(directory, &["symbolic-ref", "--quiet", "HEAD"])
        .map(text)
        .map_err(|_| "请先检出一个本地分支。")?;
    if !current.starts_with("refs/heads/") {
        return Err("请先检出一个本地分支。".into());
    }
    if current != target.reference || revision(directory, "HEAD")? != target.head {
        return Err("当前分支或提交已改变，请重新预览。".into());
    }
    Ok(())
}

fn validate_reset(directory: &str, target: &ResetTarget) -> Result<(), String> {
    validate_current(directory, target)?;
    let commit = full_commit(directory, &target.commit)?;
    if commit == target.head
        || run(
            directory,
            &["merge-base", "--is-ancestor", &commit, &target.head],
        )
        .is_err()
    {
        return Err("请选择当前分支上的一条旧提交。".into());
    }
    ensure_idle(directory)
}

pub(super) fn ensure_idle(directory: &str) -> Result<(), String> {
    let git_dir = text(run(directory, &["rev-parse", "--absolute-git-dir"])?);
    let git_dir = Path::new(&git_dir);
    for marker in [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-apply",
        "rebase-merge",
        "sequencer",
        "BISECT_START",
    ] {
        if git_dir
            .join(marker)
            .try_exists()
            .map_err(|error| error.to_string())?
        {
            return Err("请先完成或取消当前 Git 操作。".into());
        }
    }
    if !run(directory, &["ls-files", "--unmerged", "-z"])?.is_empty() {
        return Err("请先完成或取消当前 Git 操作。".into());
    }
    Ok(())
}

fn paths(output: Vec<u8>) -> Result<Vec<String>, String> {
    if output.len() > LIMIT || (!output.is_empty() && output.last() != Some(&0)) {
        return Err("文件列表过大，无法验证硬重置。".into());
    }
    Ok(String::from_utf8(output)
        .map_err(|_| "Git 路径包含无法显示的字符。")?
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(str::to_owned)
        .collect())
}

fn path_keys(paths: &[String]) -> (HashSet<String>, HashSet<String>) {
    let mut exact = HashSet::new();
    let mut parents = HashSet::new();
    for path in paths {
        let key = path.trim_end_matches('/').to_lowercase();
        for (index, _) in key.match_indices('/') {
            parents.insert(key[..index].to_owned());
        }
        exact.insert(key);
    }
    (exact, parents)
}

fn hard_reset_paths(directory: &str, target: &ResetTarget) -> Result<Vec<String>, String> {
    if !run(
        directory,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=no",
            "--ignore-submodules=none",
        ],
    )?
    .is_empty()
    {
        return Err("暂存区或工作目录有未提交的改动，无法硬重置。".into());
    }
    let written = paths(run(
        directory,
        &[
            "diff",
            "--name-only",
            "-z",
            "--no-renames",
            "--diff-filter=AMT",
            &target.head,
            &target.commit,
            "--",
        ],
    )?)?;
    if !written.is_empty() {
        let (writes, write_parents) = path_keys(&written);
        let untracked = paths(run(directory, &["ls-files", "--others", "-z"])?)?;
        let (untracked, untracked_parents) = path_keys(&untracked);
        if !writes.is_disjoint(&untracked)
            || !writes.is_disjoint(&untracked_parents)
            || !write_parents.is_disjoint(&untracked)
        {
            return Err("硬重置会覆盖未跟踪或忽略的文件。".into());
        }
    }
    let changed = paths(run(
        directory,
        &[
            "diff",
            "--name-only",
            "-z",
            "--no-renames",
            &target.head,
            &target.commit,
            "--",
        ],
    )?)?;
    let affected: HashSet<_> = changed.iter().map(String::as_str).collect();
    for entry in paths(run(directory, &["ls-files", "-v", "-z"])?)? {
        let (flag, path) = entry.split_once(' ').ok_or("Git 状态格式无效。")?;
        if affected.contains(path)
            && (flag == "S" || flag.as_bytes().first().is_some_and(u8::is_ascii_lowercase))
        {
            return Err("受影响文件已被 Git 标记为跳过检查，无法硬重置。".into());
        }
    }
    Ok(changed)
}

fn reset_preview(directory: &str, target: ResetTarget) -> Result<ResetPreview, String> {
    let directory = root(directory)?;
    validate_reset(&directory, &target)?;
    let removed = commits_between(&directory, &target.commit, &target.head)?;
    let (changed_paths, hard_block) = match hard_reset_paths(&directory, &target) {
        Ok(paths) => (paths, None),
        Err(reason) => (vec![], Some(reason)),
    };
    Ok(ResetPreview {
        root: directory,
        target,
        removed,
        hard_block,
        changed_paths,
    })
}

fn reset_apply(
    directory: &str,
    expected_root: &str,
    target: &ResetTarget,
    mode: ResetMode,
) -> Result<ResetResult, String> {
    let directory = root(directory)?;
    if directory != expected_root {
        return Err("Git 工作目录已改变，请重新预览。".into());
    }
    validate_reset(&directory, target)?;
    let option = match mode {
        ResetMode::Soft => "--soft",
        ResetMode::Mixed => "--mixed",
        ResetMode::Hard => {
            hard_reset_paths(&directory, target)?;
            // On a clean checkout keep has the same result and protects files changed since the check.
            // 检出干净时 keep 的结果与硬重置相同，并保护检查后才发生变化的文件。
            "--keep"
        }
    };
    let backup = format!(
        "backup/before-reset/{}-{}",
        &target.head[..8],
        Uuid::new_v4().simple()
    );
    let upstream = upstream(&directory, &target.reference).is_ok();
    run(
        &directory,
        &["branch", "--no-track", "--", &backup, &target.head],
    )?;
    let apply = || {
        if matches!(mode, ResetMode::Hard) {
            hard_reset_paths(&directory, target)?;
        }
        validate_current(&directory, target)?;
        run(
            &directory,
            &[
                "reset",
                option,
                "--no-recurse-submodules",
                &target.commit,
                "--",
            ],
        )?;
        Ok::<_, String>(())
    };
    apply().map_err(|reason| format!("已保留本地备份分支 {backup}。 {reason}"))?;
    Ok(ResetResult { backup, upstream })
}

fn upstream(directory: &str, reference: &str) -> Result<(String, String), String> {
    let branch = reference
        .strip_prefix("refs/heads/")
        .ok_or("请选择现有的本地分支。")?;
    let get = |key: &str| -> Result<String, String> {
        let output = text(
            run(
                directory,
                &["config", "--get-all", &format!("branch.{branch}.{key}")],
            )
            .map_err(|_| "请先设置上游分支。")?,
        );
        if output.is_empty() || output.contains('\n') {
            return Err("上游分支配置无效。".into());
        }
        Ok(output)
    };
    let remote = get("remote")?;
    validate_remote(directory, &remote)?;
    let merge = get("merge")?;
    validate_branch_name(
        directory,
        merge
            .strip_prefix("refs/heads/")
            .ok_or("上游分支配置无效。")?,
    )?;
    Ok((remote, merge))
}

struct Destination {
    remote: String,
    reference: String,
    url: String,
    identity: String,
}

fn destination(directory: &str, local: &str) -> Result<Destination, String> {
    let (remote, reference) = upstream(directory, local)?;
    let url = text(run(
        directory,
        &["remote", "get-url", "--push", "--all", &remote],
    )?);
    if url.is_empty() || url.contains('\n') {
        return Err("请为远程仓库配置单一推送地址。".into());
    }
    let identity = format!("{:x}", Sha256::digest(url.as_bytes()));
    Ok(Destination {
        remote,
        reference,
        url,
        identity,
    })
}

#[derive(Deserialize, Serialize)]
pub struct PushTarget {
    root: String,
    local_reference: String,
    local_oid: String,
    remote: String,
    remote_reference: String,
    remote_oid: String,
    destination_id: String,
}

#[derive(Serialize)]
pub struct PushPreview {
    target: PushTarget,
    removed: usize,
    commits: Vec<String>,
}

fn push_preview(
    directory: &str,
    reference: &str,
    expected: Option<&str>,
) -> Result<PushPreview, String> {
    let directory = root(directory)?;
    if !reference.starts_with("refs/heads/") {
        return Err("请选择现有的本地分支。".into());
    }
    let local_oid = match expected {
        Some(oid) => validate_reference(&directory, reference, Some(oid))?,
        None => {
            run(&directory, &["check-ref-format", reference])?;
            revision(&directory, reference)?
        }
    };
    let dest = destination(&directory, reference)?;
    let temp = format!("refs/ubench/push-preview/{}", Uuid::new_v4().simple());
    let fetch = run(
        &directory,
        &[
            "fetch",
            "--no-tags",
            "--no-prune",
            "--no-recurse-submodules",
            "--no-write-fetch-head",
            "--refmap=",
            "--",
            &dest.url,
            &format!("{}:{temp}", dest.reference),
        ],
    )
    .map_err(|_| "无法读取推送目标。请检查远端分支和访问权限。");
    let result = (|| {
        fetch?;
        let remote_oid = revision(&directory, &temp)?;
        let removed = commits_between(&directory, &local_oid, &remote_oid)?;
        let commits = if removed > 0 {
            text(run(
                &directory,
                &[
                    "log",
                    "-8",
                    "--format=%h %s",
                    &format!("{local_oid}..{remote_oid}"),
                    "--",
                ],
            )?)
            .lines()
            .map(|line| line.chars().take(240).collect())
            .collect()
        } else {
            vec![]
        };
        validate_reference(&directory, reference, Some(&local_oid))?;
        Ok(PushPreview {
            target: PushTarget {
                root: directory.clone(),
                local_reference: reference.into(),
                local_oid,
                remote: dest.remote,
                remote_reference: dest.reference,
                remote_oid,
                destination_id: dest.identity,
            },
            removed,
            commits,
        })
    })();
    let cleanup = run(&directory, &["update-ref", "-d", &temp]);
    result.and_then(|preview| cleanup.map(|_| preview))
}

fn push_apply(directory: &str, target: &PushTarget, force: bool) -> Result<(), String> {
    let directory = root(directory)?;
    if directory != target.root {
        return Err("Git 工作目录已改变，请重新预览。".into());
    }
    let dest = destination(&directory, &target.local_reference)?;
    if dest.remote != target.remote
        || dest.reference != target.remote_reference
        || dest.identity != target.destination_id
    {
        return Err("推送目标已改变，请重新预览。".into());
    }
    full_commit(&directory, &target.remote_oid)?;
    let current = text(
        run(
            &directory,
            &["ls-remote", "--refs", "--", &dest.url, &dest.reference],
        )
        .map_err(|_| "无法读取推送目标。请检查远端分支和访问权限。")?,
    );
    if current != format!("{}\t{}", target.remote_oid, dest.reference) {
        return Err("远端分支已更新，请重新预览。".into());
    }
    let oid = validate_reference(&directory, &target.local_reference, Some(&target.local_oid))?;
    let tracking = (|| {
        let fetch_url = text(run(&directory, &["remote", "get-url", &dest.remote]).ok()?);
        if fetch_url != dest.url {
            return None;
        }
        let reference = text(
            run(
                &directory,
                &[
                    "for-each-ref",
                    "--format=%(upstream)",
                    &target.local_reference,
                ],
            )
            .ok()?,
        );
        if !reference.starts_with("refs/remotes/") || reference.contains('\n') {
            return None;
        }
        let previous = revision(&directory, &reference).unwrap_or_else(|_| "0".repeat(oid.len()));
        Some((reference, previous))
    })();
    let lease = format!(
        "--force-with-lease={}:{}",
        dest.reference, target.remote_oid
    );
    let option = if force { &lease } else { "--no-force" };
    let pushed = run(
        &directory,
        &[
            "-c",
            &format!("remote.{}.mirror=false", dest.remote),
            "push",
            option,
            "--no-follow-tags",
            "--recurse-submodules=no",
            "--",
            &dest.url,
            &format!("{}:{}", oid, dest.reference),
        ],
    );
    match pushed {
        Err(error) if error.contains("stale info") => Err("远端分支已更新，请重新预览。".into()),
        Err(error) => Err(error.replace(&dest.url, &dest.remote)),
        Ok(_) => {
            if let Some((reference, previous)) = tracking {
                // Treat a concurrent tracking refresh separately from a completed remote push.
                // 已完成远端推送时，单独处理并发的跟踪引用刷新。
                let _ = run(&directory, &["update-ref", &reference, &oid, &previous]);
            }
            Ok(())
        }
    }
}

#[tauri::command]
pub async fn git_reset_preview(
    directory: String,
    target: ResetTarget,
) -> Result<ResetPreview, String> {
    tauri::async_runtime::spawn_blocking(move || reset_preview(&directory, target))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn git_reset_apply(
    directory: String,
    root: String,
    target: ResetTarget,
    mode: ResetMode,
) -> Result<ResetResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BRANCH_OPERATION.lock().map_err(|error| error.to_string())?;
        reset_apply(&directory, &root, &target, mode)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn git_force_push_preview(
    directory: String,
    reference: String,
    oid: Option<String>,
) -> Result<PushPreview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        push_preview(&directory, &reference, oid.as_deref())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn git_force_push_apply(
    directory: String,
    target: PushTarget,
    force: bool,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BRANCH_OPERATION.lock().map_err(|error| error.to_string())?;
        push_apply(&directory, &target, force)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    fn git(directory: &str, arguments: &[&str]) -> String {
        text(run(directory, arguments).unwrap())
    }

    fn identity(directory: &str) {
        git(directory, &["config", "user.name", "Rewrite tester"]);
        git(
            directory,
            &["config", "user.email", "tester@example.invalid"],
        );
    }

    fn fixture() -> (TempDir, String) {
        let temp = tempfile::tempdir().unwrap();
        let directory = temp.path().to_str().unwrap();
        git(directory, &["init", "-q", "-b", "main"]);
        git(directory, &["config", "core.autocrlf", "false"]);
        identity(directory);
        fs::create_dir(temp.path().join("src")).unwrap();
        fs::write(temp.path().join("src/state"), "base\n").unwrap();
        git(directory, &["add", "--", "src/state"]);
        git(directory, &["commit", "-qm", "base"]);
        let base = revision(directory, "HEAD").unwrap();
        fs::write(temp.path().join("src/state"), "tip\n").unwrap();
        git(directory, &["commit", "-qam", "tip"]);
        (temp, base)
    }

    fn target(temp: &TempDir, base: &str) -> ResetTarget {
        ResetTarget {
            reference: "refs/heads/main".into(),
            head: revision(temp.path().to_str().unwrap(), "HEAD").unwrap(),
            commit: base.to_owned(),
        }
    }

    #[test]
    fn reset_modes_back_up_the_old_head_and_preserve_the_expected_files() {
        for mode in [ResetMode::Soft, ResetMode::Mixed, ResetMode::Hard] {
            let (temp, base) = fixture();
            let directory = temp.path().to_str().unwrap();
            let target = target(&temp, &base);
            let (staged, working) = match mode {
                ResetMode::Soft => ("tip", "tip\n"),
                ResetMode::Mixed => ("base", "tip\n"),
                ResetMode::Hard => ("base", "base\n"),
            };
            let preview =
                reset_preview(temp.path().join("src").to_str().unwrap(), target.clone()).unwrap();
            assert_eq!(preview.removed, 1);
            assert_eq!(preview.changed_paths, ["src/state"]);
            assert!(preview.hard_block.is_none());
            let result = reset_apply(directory, &preview.root, &target, mode).unwrap();
            assert_eq!(revision(directory, "HEAD").unwrap(), base);
            assert_eq!(
                revision(directory, &format!("refs/heads/{}", result.backup)).unwrap(),
                target.head
            );
            assert_eq!(git(directory, &["show", ":src/state"]), staged);
            assert_eq!(
                fs::read_to_string(temp.path().join("src/state")).unwrap(),
                working
            );
        }
    }

    #[test]
    fn reset_rejects_stale_or_other_worktrees_and_protects_uncommitted_files() {
        let (temp, base) = fixture();
        let directory = temp.path().to_str().unwrap();
        let worktrees = tempfile::tempdir().unwrap();
        let linked = worktrees.path().join("another");
        git(
            directory,
            &["worktree", "add", "-qb", "other", linked.to_str().unwrap()],
        );
        let linked = linked.to_str().unwrap();
        let target = target(&temp, &base);
        let preview = reset_preview(directory, target.clone()).unwrap();
        assert!(reset_apply(linked, &preview.root, &target, ResetMode::Mixed).is_err());
        fs::write(temp.path().join("src/state"), "unsaved on disk\n").unwrap();
        assert!(reset_preview(directory, target.clone())
            .unwrap()
            .hard_block
            .is_some());
        assert!(reset_apply(directory, &preview.root, &target, ResetMode::Hard).is_err());
        assert_eq!(revision(directory, "HEAD").unwrap(), target.head);
        assert_eq!(git(directory, &["branch", "--list", "backup/*"]), "");
        git(directory, &["commit", "-qam", "new tip"]);
        assert!(reset_apply(directory, &preview.root, &target, ResetMode::Mixed).is_err());
        assert_eq!(revision(linked, "HEAD").unwrap(), target.head);
        assert_eq!(
            fs::read_to_string(Path::new(linked).join("src/state")).unwrap(),
            "tip\n"
        );
    }

    #[test]
    fn reset_refuses_to_replace_ignored_paths() {
        let (temp, base) = fixture();
        let directory = temp.path().to_str().unwrap();
        fs::write(temp.path().join(".gitignore"), "/src/state\n").unwrap();
        git(directory, &["add", ".gitignore"]);
        git(directory, &["rm", "--", "src/state"]);
        git(directory, &["commit", "-qm", "ignore generated file"]);
        fs::create_dir(temp.path().join("src")).ok();
        fs::write(temp.path().join("src/state"), "do not overwrite\n").unwrap();
        let target = target(&temp, &base);
        let preview = reset_preview(directory, target.clone()).unwrap();
        assert_eq!(
            preview.hard_block.as_deref(),
            Some("硬重置会覆盖未跟踪或忽略的文件。")
        );
        assert!(reset_apply(directory, &preview.root, &target, ResetMode::Hard).is_err());
        assert_eq!(
            fs::read_to_string(temp.path().join("src/state")).unwrap(),
            "do not overwrite\n"
        );
    }

    #[test]
    fn hard_reset_detects_changed_paths_that_git_may_skip() {
        let (temp, base) = fixture();
        let directory = temp.path().to_str().unwrap();
        git(
            directory,
            &["update-index", "--assume-unchanged", "src/state"],
        );
        fs::write(temp.path().join("src/state"), "hidden edit\n").unwrap();
        let target = target(&temp, &base);
        let preview = reset_preview(directory, target.clone()).unwrap();
        assert_eq!(
            preview.hard_block.as_deref(),
            Some("受影响文件已被 Git 标记为跳过检查，无法硬重置。")
        );
        assert!(reset_apply(directory, &preview.root, &target, ResetMode::Hard).is_err());
        assert_eq!(
            fs::read_to_string(temp.path().join("src/state")).unwrap(),
            "hidden edit\n"
        );
    }

    #[test]
    fn push_preview_reports_removals_and_rejects_a_new_remote_tip() {
        let (local, base) = fixture();
        let directory = local.path().to_str().unwrap();
        let bare = tempfile::tempdir().unwrap();
        let remote = bare.path().to_str().unwrap();
        git(remote, &["init", "--bare", "-q", "-b", "main"]);
        git(directory, &["remote", "add", "origin", remote]);
        git(directory, &["push", "-qu", "origin", "main"]);
        let initial = revision(remote, "refs/heads/main").unwrap();
        let clones = tempfile::tempdir().unwrap();
        let other = clones.path().join("second");
        git(
            directory,
            &["clone", "-q", "--", remote, other.to_str().unwrap()],
        );
        let other = other.to_str().unwrap();
        identity(other);

        let target = target(&local, &base);
        reset_apply(
            directory,
            &root(directory).unwrap(),
            &target,
            ResetMode::Mixed,
        )
        .unwrap();
        let preview = push_preview(directory, &target.reference, Some(&base)).unwrap();
        assert_eq!(preview.removed, 1);
        assert!(preview.commits[0].ends_with("tip"));
        assert!(push_apply(directory, &preview.target, false).is_err());
        assert_eq!(revision(remote, "HEAD").unwrap(), initial);
        git(remote, &["config", "receive.denyNonFastForwards", "true"]);
        assert!(push_apply(directory, &preview.target, true).is_err());
        assert_eq!(revision(remote, "HEAD").unwrap(), initial);
        git(remote, &["config", "receive.denyNonFastForwards", "false"]);

        git(other, &["commit", "--allow-empty", "-qm", "another writer"]);
        git(other, &["push", "-q", "origin", "main"]);
        let newer = revision(remote, "HEAD").unwrap();
        assert_eq!(
            push_apply(directory, &preview.target, true).unwrap_err(),
            "远端分支已更新，请重新预览。"
        );
        assert_eq!(revision(remote, "HEAD").unwrap(), newer);

        let refreshed = push_preview(directory, &target.reference, None).unwrap();
        assert_eq!(refreshed.removed, 2);
        push_apply(directory, &refreshed.target, true).unwrap();
        assert_eq!(revision(remote, "HEAD").unwrap(), base);
        assert_eq!(
            revision(directory, "refs/remotes/origin/main").unwrap(),
            base
        );
        assert_eq!(
            git(directory, &["for-each-ref", "refs/ubench/push-preview"]),
            ""
        );

        git(directory, &["commit", "-qam", "fast-forward"]);
        let preview = push_preview(directory, &target.reference, None).unwrap();
        assert_eq!(preview.removed, 0);
        push_apply(directory, &preview.target, false).unwrap();
        assert_eq!(
            revision(remote, "HEAD").unwrap(),
            revision(directory, "HEAD").unwrap()
        );
    }
}

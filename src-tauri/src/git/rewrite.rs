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
    if operation_in_progress(directory)? {
        return Err("请先完成或取消当前 Git 操作。".into());
    }
    Ok(())
}

pub(crate) fn operation_in_progress(directory: &str) -> Result<bool, String> {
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
            return Ok(true);
        }
    }
    Ok(!run(directory, &["ls-files", "--unmerged", "-z"])?.is_empty())
}

fn paths(output: Vec<u8>) -> Result<Vec<String>, String> {
    if output.len() > LIMIT || (!output.is_empty() && output.last() != Some(&0)) {
        return Err("文件列表过大，无法验证受影响路径。".into());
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
    if collides_with_local(directory, &written)? {
        return Err("硬重置会覆盖未跟踪或忽略的文件。".into());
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
    if unchecked_paths(directory, &changed)? {
        return Err("受影响文件已被 Git 标记为跳过检查，无法硬重置。".into());
    }
    Ok(changed)
}

fn collides_with_local(directory: &str, written: &[String]) -> Result<bool, String> {
    if written.is_empty() {
        return Ok(false);
    }
    let (writes, write_parents) = path_keys(written);
    // A complete listing of unrelated build output can exceed the Git command limit.
    // 列出所有无关的构建产物可能超出 Git 命令的输出上限。
    let entries = paths(run(
        directory,
        &[
            "ls-files",
            "--others",
            "--directory",
            "--no-empty-directory",
            "-z",
        ],
    )?)?;
    let mut concrete = Vec::new();
    let mut folders = Vec::new();
    for entry in &entries {
        if let Some(folder) = entry.strip_suffix('/') {
            let key = folder.to_lowercase();
            if writes.contains(&key)
                || key
                    .match_indices('/')
                    .any(|(index, _)| writes.contains(&key[..index]))
            {
                return Ok(true);
            }
            if write_parents.contains(&key) {
                folders.push(entry.as_str());
            }
        } else {
            concrete.push(entry.clone());
        }
    }
    let overlaps = |items: &[String]| {
        let (files, parents) = path_keys(items);
        !writes.is_disjoint(&files)
            || !writes.is_disjoint(&parents)
            || !write_parents.is_disjoint(&files)
    };
    if overlaps(&concrete) {
        return Ok(true);
    }
    while !folders.is_empty() {
        let mut args = vec!["ls-files", "--others", "-z", "--"];
        let mut length = 0;
        while length < 8192 {
            let Some(folder) = folders.pop() else { break };
            length += folder.len() + 3;
            args.push(folder);
        }
        if overlaps(&paths(run(directory, &args)?)?) {
            return Ok(true);
        }
    }
    Ok(false)
}

fn unchecked_paths(directory: &str, changed: &[String]) -> Result<bool, String> {
    let affected: HashSet<_> = changed.iter().map(String::as_str).collect();
    for entry in paths(run(directory, &["ls-files", "-v", "-z"])?)? {
        let (flag, path) = entry.split_once(' ').ok_or("Git 状态格式无效。")?;
        if affected.contains(path)
            && (flag == "S" || flag.as_bytes().first().is_some_and(u8::is_ascii_lowercase))
        {
            return Ok(true);
        }
    }
    Ok(false)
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

#[derive(Serialize)]
pub struct PickPreview {
    root: String,
    target: ResetTarget,
    subject: String,
    paths: Vec<String>,
}

#[derive(Serialize)]
pub struct PickResult {
    head: String,
    pending: bool,
}

pub(super) fn guard_task_paths(directory: &str, from: &str, to: &str) -> Result<(), String> {
    ensure_idle(directory)?;
    let paths = paths(run(
        directory,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--name-only",
            "--no-renames",
            "-z",
            from,
            to,
            "--",
        ],
    )?)?;
    if unchecked_paths(directory, &paths)? || collides_with_local(directory, &paths)? {
        return Err("任务变更与未跟踪、忽略或跳过检查的路径重叠，请先核对本地文件。".into());
    }
    Ok(())
}

fn pick_preview(directory: &str, target: ResetTarget) -> Result<PickPreview, String> {
    let checkout = root(directory)?;
    if Path::new(directory)
        .canonicalize()
        .map_err(|e| e.to_string())?
        != Path::new(&checkout)
            .canonicalize()
            .map_err(|e| e.to_string())?
    {
        return Err("请打开仓库根目录后再拣选提交。".into());
    }
    validate_current(&checkout, &target)?;
    ensure_idle(&checkout)?;
    let commit = full_commit(&checkout, &target.commit)?;
    if commits_between(&checkout, &target.head, &commit)? == 0 {
        return Err("当前分支已包含该提交。".into());
    }
    let parents = text(run(
        &checkout,
        &["show", "-s", "--format=%P", &commit, "--"],
    )?);
    if parents.split_whitespace().count() > 1 {
        return Err("合并提交需要指定主线，请在终端拣选。".into());
    }
    if !run(
        &checkout,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=normal",
            "--ignore-submodules=none",
        ],
    )?
    .is_empty()
    {
        return Err("拣选前请先提交或收起本地改动。".into());
    }
    let files = paths(run(
        &checkout,
        &[
            "diff-tree",
            "-r",
            "--root",
            "--no-commit-id",
            "--no-renames",
            "--name-only",
            "-z",
            &commit,
            "--",
        ],
    )?)?;
    if files.is_empty() || files.len() > 2000 || files.iter().any(|p| p.contains(['\r', '\n'])) {
        return Err("请选择包含 1 至 2000 个可显示路径的提交。".into());
    }
    if collides_with_local(&checkout, &files)? || unchecked_paths(&checkout, &files)? {
        return Err("受影响路径存在未跟踪、忽略或跳过检查的文件，无法安全拣选。".into());
    }
    let subject = text(run(
        &checkout,
        &["show", "-s", "--format=%s", &commit, "--"],
    )?);
    Ok(PickPreview {
        root: checkout,
        target,
        subject,
        paths: files,
    })
}

fn pick_apply(
    directory: &str,
    expected_root: &str,
    target: ResetTarget,
) -> Result<PickResult, String> {
    let check = pick_preview(directory, target)?;
    if check.root != expected_root {
        return Err("Git 工作目录已改变，请重新预览。".into());
    }
    validate_current(&check.root, &check.target)?;
    let oid = &check.target.commit;
    let picked = run(&check.root, &["cherry-pick", "--no-edit", oid]);
    // Only a matching single-commit state can be continued or aborted in the resolver.
    // 仅将与目标一致的单提交拣选交给冲突编辑器继续或中止。
    let pending = picked.is_err()
        && revision(&check.root, "CHERRY_PICK_HEAD").is_ok_and(|value| value == *oid);
    if !pending {
        picked?;
    }
    let head = revision(&check.root, "HEAD")?;
    Ok(PickResult { head, pending })
}

#[tauri::command]
pub async fn git_pick_preview(
    directory: String,
    target: ResetTarget,
) -> Result<PickPreview, String> {
    tauri::async_runtime::spawn_blocking(move || pick_preview(&directory, target))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn git_pick_apply(
    directory: String,
    root: String,
    target: ResetTarget,
) -> Result<PickResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _branch = BRANCH_OPERATION.lock().map_err(|e| e.to_string())?;
        let _files = crate::files::WRITES.lock().map_err(|e| e.to_string())?;
        pick_apply(&directory, &root, target)
    })
    .await
    .map_err(|error| error.to_string())?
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

    #[test]
    fn collapsed_untracked_directories_still_detect_ignored_path_collisions() {
        let (temp, _) = fixture();
        let dir = temp.path().to_str().unwrap();
        fs::create_dir_all(temp.path().join("Cache Layer/bin")).unwrap();
        fs::write(temp.path().join(".git/info/exclude"), "Cache Layer/\n").unwrap();
        fs::write(temp.path().join("Cache Layer/bin/keep"), "private").unwrap();
        fs::write(temp.path().join("src/secret"), "another").unwrap();
        for name in [
            "Cache Layer",
            "cache layer/bIN",
            "Cache Layer/bin/Keep",
            "Cache Layer/bin/keep/child",
            "src/SECRET",
            "src/secret/child",
            "src",
        ] {
            assert!(
                collides_with_local(dir, &[name.to_owned()]).unwrap(),
                "{name}"
            );
        }
        for name in [
            "src/state",
            "src/new",
            "Cache Layer/sibling",
            "Cache Layer/bin/other",
            "unrelated",
        ] {
            assert!(
                !collides_with_local(dir, &[name.to_owned()]).unwrap(),
                "{name}"
            );
        }
    }

    #[test]
    fn pick_requires_a_clean_unchanged_branch_and_respects_ignored_files() {
        let (temp, base) = fixture();
        let d = temp.path().to_str().unwrap();
        git(d, &["switch", "-c", "topic", &base]);
        fs::write(temp.path().join("new.md"), "from topic\n").unwrap();
        git(d, &["add", "new.md"]);
        git(d, &["commit", "-m", "one file"]);
        let commit = revision(d, "HEAD").unwrap();
        git(d, &["switch", "main"]);
        let to = target(&temp, &commit);
        let check = pick_preview(d, to.clone()).unwrap();
        assert_eq!(check.paths, ["new.md"]);
        assert_eq!(check.subject, "one file");
        assert!(pick_preview(d, target(&temp, &base)).is_err());
        assert!(pick_preview(d, target(&temp, "--all")).is_err());
        assert!(pick_apply(d, "/different", to.clone()).is_err());
        fs::write(temp.path().join("new.md"), "private\n").unwrap();
        assert!(pick_apply(d, &check.root, to.clone()).is_err());
        fs::write(temp.path().join(".git/info/exclude"), "new.md\n").unwrap();
        assert!(pick_apply(d, &check.root, to.clone()).is_err());
        assert_eq!(
            fs::read_to_string(temp.path().join("new.md")).unwrap(),
            "private\n"
        );
        fs::remove_file(temp.path().join("new.md")).unwrap();
        git(d, &["switch", "-c", "other"]);
        assert!(pick_apply(d, &check.root, to.clone()).is_err());
        git(d, &["switch", "main"]);
        let result = pick_apply(d, &check.root, to.clone()).unwrap();
        assert!(!result.pending);
        assert_ne!(result.head, to.head);
        assert_eq!(revision(d, "HEAD^").unwrap(), to.head);
        assert_eq!(git(d, &["log", "-1", "--format=%s"]), "one file");
        assert_eq!(
            fs::read_to_string(temp.path().join("new.md")).unwrap(),
            "from topic\n"
        );
    }
    #[test]
    fn pick_surfaces_a_real_pending_conflict_instead_of_claiming_success() {
        let (temp, base) = fixture();
        let d = temp.path().to_str().unwrap();
        git(d, &["switch", "-c", "topic", &base]);
        fs::write(temp.path().join("src/state"), "other\n").unwrap();
        git(d, &["commit", "-am", "conflicting change"]);
        let commit = revision(d, "HEAD").unwrap();
        git(d, &["switch", "main"]);
        let to = target(&temp, &commit);
        let check = pick_preview(d, to.clone()).unwrap();
        let result = pick_apply(d, &check.root, to.clone()).unwrap();
        assert!(result.pending);
        assert_eq!(result.head, to.head);
        assert_eq!(revision(d, "CHERRY_PICK_HEAD").unwrap(), commit);
        assert!(pick_preview(d, to).is_err());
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

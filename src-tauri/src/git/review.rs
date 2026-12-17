use super::{
    name_status, parse_history_page, revision, root, run, text, Change, Commit, HISTORY_FORMAT,
    LIMIT,
};
use serde::Serialize;
use std::collections::BTreeMap;

type Stats = BTreeMap<String, [usize; 2]>;

fn numstat(raw: &[u8]) -> Result<Stats, String> {
    if raw.len() > LIMIT {
        return Err("文件列表过大，请在终端中查看。".into());
    }
    let data = std::str::from_utf8(raw).map_err(|_| "Git 路径包含无法显示的字符。")?;
    let mut records = data.split_terminator('\0');
    let mut stats = BTreeMap::new();
    while let Some(line) = records.next() {
        let mut fields = line.splitn(3, '\t');
        let added = fields.next().ok_or("Git 状态格式无效。")?;
        let removed = fields.next().ok_or("Git 状态格式无效。")?;
        let mut path = fields.next().ok_or("Git 状态格式无效。")?;
        if path.is_empty() {
            records.next().ok_or("重命名路径缺失。")?;
            path = records.next().ok_or("重命名路径缺失。")?;
        }
        if let (Ok(a), Ok(d)) = (added.parse(), removed.parse()) {
            stats.insert(path.to_owned(), [a, d]);
        }
    }
    Ok(stats)
}

fn stats_at(directory: &str, range: &[&str]) -> Result<Stats, String> {
    let mut args = vec![
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--numstat",
        "--diff-algorithm=histogram",
        "-z",
        "-M",
        "-l1000",
    ];
    args.extend_from_slice(range);
    args.extend(["--", "."]);
    numstat(&run(directory, &args)?)
}

#[derive(Serialize, Default)]
pub(super) struct WorkingStats {
    working: Stats,
    staged: Stats,
}
pub(super) fn working_stats(directory: &str, changes: &[Change]) -> WorkingStats {
    let mut result = WorkingStats::default();
    if changes.iter().any(|c| c.index != " " && c.index != "?") {
        result.staged = stats_at(directory, &["--cached"]).unwrap_or_default();
    }
    if changes.iter().any(|c| c.working != " " && c.index != "?") {
        result.working = stats_at(directory, &[]).unwrap_or_default();
    }
    result
}

#[derive(Serialize)]
pub struct ReviewFile {
    #[serde(flatten)]
    change: Change,
    stats: Option<[usize; 2]>,
}

pub(super) fn with_stats(files: Vec<Change>, mut stats: Stats) -> Vec<ReviewFile> {
    files
        .into_iter()
        .map(|change| ReviewFile {
            stats: stats.remove(&change.path),
            change,
        })
        .collect()
}
pub(super) fn commit_stats(directory: &str, oid: &str) -> Result<Stats, String> {
    numstat(&run(
        directory,
        &[
            "show",
            "--format=",
            "--first-parent",
            "--no-ext-diff",
            "--no-textconv",
            "--numstat",
            "--diff-algorithm=histogram",
            "-z",
            "-M",
            "-l1000",
            oid,
            "--",
        ],
    )?)
}

#[derive(Serialize)]
pub struct Review {
    left: String,
    right: String,
    before: String,
    counts: [usize; 2],
    files: Vec<ReviewFile>,
}

fn review(directory: &str, base: &str, target: &str, from_fork: bool) -> Result<Review, String> {
    let directory = root(directory)?;
    let left = revision(&directory, base)?;
    let right = revision(&directory, target)?;
    let before = if from_fork {
        let merge = run(&directory, &["merge-base", &left, &right]).map_err(|err| {
            if err.is_empty() {
                "找不到共同祖先，请切换到两个分支最新版本。".to_string()
            } else {
                err
            }
        })?;
        text(merge)
    } else {
        left.clone()
    };
    let raw = run(
        &directory,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--name-status",
            "-z",
            "-M",
            "-l1000",
            &before,
            &right,
            "--",
        ],
    )?;
    let changes = name_status(&raw)?;
    let stats = stats_at(&directory, &[&before, &right])?;
    let counts = text(run(
        &directory,
        &[
            "rev-list",
            "--left-right",
            "--count",
            &format!("{left}...{right}"),
            "--",
        ],
    )?);
    let mut parts = counts
        .split_whitespace()
        .map(|v| v.parse::<usize>().map_err(|_| "Git 状态格式无效。"));
    let counts = [
        parts.next().ok_or("Git 状态格式无效。")??,
        parts.next().ok_or("Git 状态格式无效。")??,
    ];
    Ok(Review {
        left,
        right,
        before,
        counts,
        files: with_stats(changes, stats),
    })
}

#[tauri::command]
pub async fn git_branch_review(
    directory: String,
    base: String,
    target: String,
    from_fork: bool,
) -> Result<Review, String> {
    tauri::async_runtime::spawn_blocking(move || review(&directory, &base, &target, from_fork))
        .await
        .map_err(|e| e.to_string())?
}

fn exclusive(
    directory: &str,
    include: &str,
    exclude: &str,
    skip: u32,
) -> Result<Vec<Commit>, String> {
    let include = revision(directory, include)?;
    let exclude = revision(directory, exclude)?;
    let raw = run(
        directory,
        &[
            "log",
            "-100",
            &format!("--skip={skip}"),
            "--topo-order",
            "--no-show-signature",
            "--no-notes",
            HISTORY_FORMAT,
            &format!("{exclude}..{include}"),
            "--",
        ],
    )?;
    Ok(parse_history_page(&raw)?
        .into_iter()
        .map(|(commit, _)| commit)
        .collect())
}

#[tauri::command]
pub async fn git_review_commits(
    directory: String,
    include: String,
    exclude: String,
    skip: u32,
) -> Result<Vec<Commit>, String> {
    tauri::async_runtime::spawn_blocking(move || exclusive(&directory, &include, &exclude, skip))
        .await
        .map_err(|e| e.to_string())?
}

#[derive(serde::Deserialize)]
pub struct ImageRequest {
    mode: String,
    path: String,
    original: Option<String>,
    reference: Option<String>,
    before: Option<String>,
    after: Option<String>,
    status: String,
}

fn image_url(bytes: Vec<u8>) -> Result<String, String> {
    use base64::Engine;
    if bytes.len() > LIMIT {
        return Err("图片超过 2 MB，无法预览。".into());
    }
    let kind = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "jpeg"
    } else if bytes.starts_with(b"GIF89a") || bytes.starts_with(b"GIF87a") {
        "gif"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "webp"
    } else {
        return Err("图片格式不支持预览。".into());
    };
    Ok(format!(
        "data:image/{kind};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

fn images(directory: &str, request: ImageRequest) -> Result<[Option<String>; 2], String> {
    use std::{fs, io::Read, path::Path};
    let repo = root(directory)?;
    let canonical = Path::new(&repo).canonicalize().map_err(|e| e.to_string())?;
    let selected = Path::new(directory)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let path = request.path.as_str();
    let old = request.original.as_deref().unwrap_or(path);
    if ![path, old]
        .iter()
        .all(|p| super::commit::in_scope(p, &canonical, &selected))
    {
        return Err("文件不在仓库中。".into());
    }
    let blob = |id: &str, path: &str| {
        run(&repo, &["cat-file", "blob", &format!("{id}:{path}")]).and_then(image_url)
    };
    let reference = || revision(&repo, request.reference.as_deref().ok_or("提交引用无效。")?);
    let (before, after) = match request.mode.as_str() {
        "working" => (Some(String::new()), None),
        "staged" => (revision(&repo, "HEAD").ok(), Some(String::new())),
        "reference-working" => (Some(reference()?), None),
        "commit" => {
            let id = reference()?;
            (revision(&repo, &format!("{id}^1")).ok(), Some(id))
        }
        "selection" => (
            request
                .before
                .as_deref()
                .map(|id| revision(&repo, id))
                .transpose()?,
            if request.status == "D" {
                None
            } else {
                Some(revision(
                    &repo,
                    request.after.as_deref().ok_or("提交引用无效。")?,
                )?)
            },
        ),
        _ => return Err("未知的 Diff 类型。".into()),
    };
    let left = if matches!(request.status.as_str(), "A" | "?") {
        None
    } else {
        before.map(|id| blob(&id, old)).transpose()?
    };
    let right = if request.status == "D" {
        None
    } else if let Some(id) = after {
        Some(blob(&id, path)?)
    } else {
        let file = canonical.join(path);
        let actual = file.canonicalize().map_err(|e| e.to_string())?;
        if !actual.starts_with(selected) || actual != file || !actual.is_file() {
            return Err("文件不在仓库中。".into());
        }
        let mut bytes = Vec::new();
        fs::File::open(actual)
            .and_then(|f| f.take((LIMIT + 1) as u64).read_to_end(&mut bytes))
            .map_err(|e| e.to_string())?;
        Some(image_url(bytes)?)
    };
    Ok([left, right])
}

#[tauri::command]
pub async fn git_review_image(
    directory: String,
    request: ImageRequest,
) -> Result<[Option<String>; 2], String> {
    tauri::async_runtime::spawn_blocking(move || images(&directory, request))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    fn fixture() -> tempfile::TempDir {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().to_str().unwrap();
        run(dir, &["init", "-b", "main"]).unwrap();
        run(dir, &["config", "user.email", "fixture@example.test"]).unwrap();
        run(dir, &["config", "user.name", "Tester"]).unwrap();
        run(dir, &["config", "commit.gpgsign", "false"]).unwrap();
        fs::write(tmp.path().join("old.txt"), "one\ntwo\nthree\nfour\n").unwrap();
        run(dir, &["add", "."]).unwrap();
        run(dir, &["commit", "-m", "base"]).unwrap();
        tmp
    }

    #[test]
    fn review_modes_renames_and_exclusive_ranges_use_committed_snapshots() {
        let tmp = fixture();
        let dir = tmp.path().to_str().unwrap();
        let base = revision(dir, "HEAD").unwrap();
        run(dir, &["checkout", "-b", "topic"]).unwrap();
        run(dir, &["mv", "old.txt", "new name.txt"]).unwrap();
        fs::write(tmp.path().join("new name.txt"), "one\ntwo\nnew\nfour\n").unwrap();
        run(dir, &["commit", "-am", "rename"]).unwrap();
        run(dir, &["checkout", "main"]).unwrap();
        fs::write(tmp.path().join("other"), "left\n").unwrap();
        run(dir, &["add", "."]).unwrap();
        run(dir, &["commit", "-m", "only left"]).unwrap();
        fs::write(tmp.path().join("old.txt"), "unstaged\n").unwrap();
        fs::write(tmp.path().join("other"), "staged\n").unwrap();
        run(dir, &["add", "other"]).unwrap();
        let index = run(dir, &["ls-files", "-s"]).unwrap();
        let range = review(dir, "main", "topic", true).unwrap();
        assert_eq!(range.before, base);
        assert_eq!(range.counts, [1, 1]);
        assert_eq!(range.files.len(), 1);
        assert_eq!(range.files[0].stats, Some([1, 1]));
        assert_eq!(range.files[0].change.original.as_deref(), Some("old.txt"));
        let direct = review(dir, "main", "topic", false).unwrap();
        assert_eq!(direct.before, range.left);
        assert_eq!(direct.files.len(), 2);
        assert_eq!(
            exclusive(dir, &range.left, &range.right, 0).unwrap()[0].subject,
            "only left"
        );
        assert_eq!(
            exclusive(dir, &range.right, &range.left, 0).unwrap()[0].subject,
            "rename"
        );
        assert!(exclusive(dir, &range.right, &range.left, 1)
            .unwrap()
            .is_empty());
        assert!(review(dir, "main", "main", true).unwrap().files.is_empty());
        assert_eq!(run(dir, &["ls-files", "-s"]).unwrap(), index);
        assert_eq!(
            text(run(dir, &["branch", "--show-current"]).unwrap()),
            "main"
        );
    }

    #[test]
    fn unrelated_branches_allow_direct_comparison_only() {
        let tmp = fixture();
        let dir = tmp.path().to_str().unwrap();
        run(dir, &["checkout", "--orphan", "independent"]).unwrap();
        run(dir, &["commit", "-m", "other root"]).unwrap();
        assert!(review(dir, "main", "HEAD", true).is_err());
        assert_eq!(review(dir, "main", "HEAD", false).unwrap().counts, [1, 1]);
    }

    #[test]
    fn working_counts_are_scoped_to_the_project_with_repo_relative_paths() {
        let tmp = fixture();
        let repo = tmp.path().to_str().unwrap();
        let child = tmp.path().join("app");
        fs::create_dir(&child).unwrap();
        fs::write(child.join("code"), "one\n").unwrap();
        fs::write(tmp.path().join("old.txt"), "other\n").unwrap();
        run(repo, &["add", "."]).unwrap();
        fs::write(child.join("code"), "two\n").unwrap();
        fs::write(tmp.path().join("old.txt"), "unrelated\n").unwrap();
        let directory = child.to_str().unwrap();
        let changes = super::super::read_working_changes(directory, true).unwrap();
        let stats = working_stats(directory, &changes);
        assert_eq!(stats.working, Stats::from([("app/code".into(), [1, 1])]));
        assert_eq!(stats.staged, Stats::from([("app/code".into(), [1, 0])]));
    }

    #[test]
    fn image_versions_are_bounded_and_scoped() {
        let tmp = fixture();
        let dir = tmp.path().to_str().unwrap();
        let picture = tmp.path().join("pic.png");
        fs::write(&picture, b"\x89PNG\r\n\x1a\nleft").unwrap();
        run(dir, &["add", "pic.png"]).unwrap();
        fs::write(&picture, b"\x89PNG\r\n\x1a\nright").unwrap();
        let req = || ImageRequest {
            mode: "working".into(),
            path: "pic.png".into(),
            original: None,
            status: "M".into(),
            reference: None,
            before: None,
            after: None,
        };
        let pair = images(dir, req()).unwrap();
        assert!(pair[0]
            .as_ref()
            .unwrap()
            .starts_with("data:image/png;base64,"));
        assert_ne!(pair[0], pair[1]);
        run(dir, &["commit", "-m", "indexed image"]).unwrap();
        let deleted = images(
            dir,
            ImageRequest {
                mode: "selection".into(),
                before: Some(revision(dir, "HEAD").unwrap()),
                status: "D".into(),
                ..req()
            },
        )
        .unwrap();
        assert_eq!(deleted, [pair[0].clone(), None]);
        assert!(image_url(b"<svg></svg>".to_vec()).is_err());
        assert!(image_url(vec![0; LIMIT + 1]).is_err());
        fs::create_dir(tmp.path().join("nested")).unwrap();
        assert!(images(tmp.path().join("nested").to_str().unwrap(), req()).is_err());
        assert!(images(
            dir,
            ImageRequest {
                path: "../pic.png".into(),
                ..req()
            }
        )
        .is_err());
    }
}

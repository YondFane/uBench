use super::{git_command, run_command, run_command_with_input, LIMIT};
use crate::files;
use serde::Serialize;
use std::{collections::BTreeMap, process::Command};

#[derive(Serialize)]
pub(crate) struct LineBlame {
    commits: BTreeMap<String, Attribution>,
    ranges: Vec<LineRange>,
}

#[derive(Serialize)]
struct Attribution {
    author: String,
    timestamp: String,
    subject: String,
}

#[derive(Serialize)]
struct LineRange {
    start: usize,
    count: usize,
    commit: Option<String>,
}

fn local_command(directory: &str, arguments: &[&str]) -> Command {
    let mut command = git_command(directory, &[]);
    command
        .args(["-c", "core.fsmonitor=false"])
        .args(arguments)
        .env("GIT_NO_LAZY_FETCH", "1")
        .env_remove("GIT_CONFIG");
    command
}

fn head(directory: &str) -> Result<Option<String>, String> {
    match run_command(local_command(
        directory,
        &["rev-parse", "--verify", "--quiet", "HEAD"],
    )) {
        Ok(value) => {
            let value = super::text(value);
            if !valid_hash(&value) {
                return Err("提交引用无效。".into());
            }
            Ok(Some(value))
        }
        Err(reason) if reason.is_empty() || reason.starts_with("fatal: not a git repository") => {
            Ok(None)
        }
        Err(reason) => Err(reason),
    }
}

fn valid_hash(value: &str) -> bool {
    matches!(value.len(), 40 | 64) && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn blame_command(directory: &str, path: &str) -> Result<Command, String> {
    // Reading attribution must not run the repository's external clean filters.
    // 读取行提交信息时不得执行仓库配置的外部清理过滤器。
    let keys = match run_command(local_command(
        directory,
        &[
            "config",
            "--null",
            "--name-only",
            "--get-regexp",
            r"^filter\..*\.(clean|process|required)$",
        ],
    )) {
        Ok(bytes) if bytes.len() <= LIMIT => {
            String::from_utf8(bytes).map_err(|_| "无法读取 Git 过滤器配置。")?
        }
        Ok(_) => return Err("Git 过滤器配置过大。".into()),
        Err(reason) if reason.is_empty() => String::new(),
        Err(reason) => return Err(reason),
    };
    let mut command = local_command(directory, &[]);
    for key in keys.split_terminator('\0') {
        let value = if key.ends_with(".required") {
            "false"
        } else {
            ""
        };
        command.arg("-c").arg(format!("{key}={value}"));
    }
    command.args([
        "blame",
        "--incremental",
        "--encoding=UTF-8",
        "--no-textconv",
        "--ignore-revs-file",
        "",
        "--contents",
        "-",
        "--",
        path,
    ]);
    Ok(command)
}

fn parse(bytes: Vec<u8>, line_count: usize) -> Result<LineBlame, String> {
    const INVALID: &str = "Git 行提交信息格式无效。";
    if bytes.len() > LIMIT {
        return Err("Git 行提交信息过大。".into());
    }
    let raw = String::from_utf8_lossy(&bytes);
    let mut lines = raw.lines();
    let mut commits = BTreeMap::new();
    let mut ranges = Vec::new();
    while let Some(header) = lines.next() {
        let mut fields = header.split_ascii_whitespace();
        let hash = fields
            .next()
            .filter(|value| valid_hash(value))
            .ok_or(INVALID)?;
        let original = fields.next().and_then(|value| value.parse::<usize>().ok());
        let start = fields
            .next()
            .and_then(|value| value.parse::<usize>().ok())
            .ok_or(INVALID)?;
        let count = fields
            .next()
            .and_then(|value| value.parse::<usize>().ok())
            .ok_or(INVALID)?;
        if original.unwrap_or(0) == 0 || start == 0 || count == 0 || fields.next().is_some() {
            return Err(INVALID.into());
        }
        let mut author = None;
        let mut timestamp = None;
        let mut subject = None;
        let mut complete = false;
        for field in lines.by_ref() {
            if field.starts_with("filename ") {
                complete = true;
                break;
            }
            if let Some(value) = field.strip_prefix("author ") {
                author = Some(value);
            } else if let Some(value) = field.strip_prefix("author-time ") {
                timestamp = value
                    .parse()
                    .ok()
                    .and_then(|seconds| chrono::DateTime::from_timestamp(seconds, 0));
            } else if let Some(value) = field.strip_prefix("summary ") {
                subject = Some(value);
            }
        }
        if !complete {
            return Err(INVALID.into());
        }
        let commit = if hash.bytes().all(|byte| byte == b'0') {
            None
        } else {
            if !commits.contains_key(hash) {
                commits.insert(
                    hash.to_owned(),
                    Attribution {
                        author: author.ok_or(INVALID)?.into(),
                        timestamp: timestamp.ok_or(INVALID)?.to_rfc3339(),
                        subject: subject.ok_or(INVALID)?.into(),
                    },
                );
            }
            Some(hash.to_owned())
        };
        ranges.push(LineRange {
            start,
            count,
            commit,
        });
    }
    ranges.sort_unstable_by_key(|range| range.start);
    let mut next = 1usize;
    for range in &ranges {
        if range.start != next {
            return Err(INVALID.into());
        }
        next = next.checked_add(range.count).ok_or(INVALID)?;
    }
    if next - 1 != line_count {
        return Err(INVALID.into());
    }
    Ok(LineBlame { commits, ranges })
}

fn line_blame(directory: &str, relative: &str, version: &str) -> Result<Option<LineBlame>, String> {
    let (base, file) = files::resolve(directory, relative)?;
    if file != base.join(relative) || !file.is_file() {
        return Ok(None);
    }
    let bytes = files::read_bytes(&file, files::TEXT_LIMIT)?;
    if files::version(&bytes) != version {
        return Err("文件在磁盘上已变化，请重新读取。".into());
    }
    if bytes.is_empty()
        || bytes.contains(&0)
        || std::str::from_utf8(&bytes).is_err()
        || bytes
            .iter()
            .enumerate()
            .any(|(index, &byte)| byte == b'\r' && bytes.get(index + 1) != Some(&b'\n'))
    {
        return Ok(None);
    }
    let directory = base.to_str().ok_or("项目目录包含无法显示的字符。")?;
    let Some(original_head) = head(directory)? else {
        return Ok(None);
    };
    let tracked = run_command(local_command(
        directory,
        &["ls-tree", "-z", &original_head, "--", relative],
    ))?;
    if !(tracked.starts_with(b"100644 blob ") || tracked.starts_with(b"100755 blob ")) {
        return Ok(None);
    }
    let line_count =
        bytes.iter().filter(|&&byte| byte == b'\n').count() + usize::from(!bytes.ends_with(b"\n"));
    let output = run_command_with_input(blame_command(directory, relative)?, Some(bytes))?;
    if head(directory)?.as_deref() != Some(original_head.as_str()) {
        return Ok(None);
    }
    parse(output, line_count).map(Some)
}

#[tauri::command]
pub(crate) async fn git_line_blame(
    directory: String,
    path: String,
    version: String,
) -> Result<Option<LineBlame>, String> {
    tauri::async_runtime::spawn_blocking(move || line_blame(&directory, &path, &version))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::run;
    use std::fs;

    #[test]
    fn attributes_snapshot_lines_in_a_nested_checkout_and_worktree() {
        let fixture = tempfile::tempdir().unwrap();
        let repo = fixture.path().join("repo");
        let nested = repo.join("source");
        fs::create_dir_all(&nested).unwrap();
        let directory = repo.to_str().unwrap();
        let name = "中文 & sample.txt";
        run(directory, &["init", "--initial-branch=main"]).unwrap();
        run(directory, &["config", "user.name", "示例作者"]).unwrap();
        run(
            directory,
            &["config", "user.email", "fixture@example.invalid"],
        )
        .unwrap();
        fs::write(repo.join(".gitattributes"), "*.txt text eol=crlf\n").unwrap();
        let old = b"first\r\nold\r\nlast\r\n";
        fs::write(nested.join(name), old).unwrap();
        run(directory, &["add", "."]).unwrap();
        run(directory, &["commit", "-m", "初始提交"]).unwrap();
        let initial = head(directory).unwrap().unwrap();
        let changed = b"first\r\nsecond\r\nlast\r\n";
        fs::write(nested.join(name), changed).unwrap();
        run(directory, &["commit", "-am", "第二次提交"]).unwrap();
        let second = head(directory).unwrap().unwrap();

        let worktree = fixture.path().join("linked worktree");
        run(
            directory,
            &["worktree", "add", "--detach", worktree.to_str().unwrap()],
        )
        .unwrap();
        let working = b"first\r\nsecond\r\nworking\r\nlast\r\n";
        for checkout in [&nested, &worktree.join("source")] {
            fs::write(checkout.join(name), working).unwrap();
            let directory = checkout.to_str().unwrap();
            let result = line_blame(directory, name, &files::version(working))
                .unwrap()
                .unwrap();
            assert_eq!(result.commits[&initial].author, "示例作者");
            assert_eq!(result.commits[&initial].subject, "初始提交");
            assert_eq!(result.commits[&second].subject, "第二次提交");
            assert_eq!(
                result.commits[&second].author,
                result.commits[&initial].author
            );
            assert_eq!(
                result
                    .ranges
                    .iter()
                    .map(|range| (range.start, range.count, range.commit.as_deref()))
                    .collect::<Vec<_>>(),
                [
                    (1, 1, Some(initial.as_str())),
                    (2, 1, Some(second.as_str())),
                    (3, 1, None),
                    (4, 1, Some(initial.as_str())),
                ]
            );
            assert!(line_blame(directory, name, &files::version(changed)).is_err());
            fs::write(checkout.join("new file.txt"), b"not tracked\n").unwrap();
            assert!(
                line_blame(directory, "new file.txt", &files::version(b"not tracked\n"))
                    .unwrap()
                    .is_none()
            );
        }

        fs::write(repo.join(".gitattributes"), "*.txt text filter=fixture\n").unwrap();
        run(
            directory,
            &[
                "config",
                "filter.fixture.clean",
                "echo ran > filter-ran; cat",
            ],
        )
        .unwrap();
        run(directory, &["config", "filter.fixture.required", "true"]).unwrap();
        assert!(
            line_blame(nested.to_str().unwrap(), name, &files::version(working))
                .unwrap()
                .is_some()
        );
        assert!(!repo.join("filter-ran").exists());
        assert!(!nested.join("filter-ran").exists());
    }

    #[test]
    fn skips_files_outside_committed_history_and_rejects_incomplete_ranges() {
        let temp = tempfile::tempdir().unwrap();
        let directory = temp.path().to_str().unwrap();
        let content = b"untracked text\n";
        fs::write(temp.path().join("file.txt"), content).unwrap();
        let version = files::version(content);
        assert!(line_blame(directory, "file.txt", &version)
            .unwrap()
            .is_none());
        run(directory, &["init", "--initial-branch=main"]).unwrap();
        assert!(line_blame(directory, "file.txt", &version)
            .unwrap()
            .is_none());
        assert!(line_blame(directory, "../file.txt", &version).is_err());
        assert!(parse(
            format!("{} 1 1 1\nfilename file.txt\n", "0".repeat(40)).into_bytes(),
            2
        )
        .is_err());
    }
}

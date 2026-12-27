use super::{
    capture, git_command, mark_commits_in_current_branch, parse_history_page, revision, root, run,
    run_until_cancelled, snapshot, Commit, HISTORY_FORMAT, LIMIT,
};
use crate::search_task::{Registry, Task};
use chrono::DateTime;
static SEARCHES: Registry = Registry::new();
use regex::RegexBuilder;
use serde::{Deserialize, Serialize};
use std::path::Path;

const PAGE: usize = 100;
const SCAN_PAGES: usize = 5;
const MAX_OFFSET: usize = 100_000;

#[derive(Default, Deserialize)]
pub(crate) struct HistoryFilter {
    text: String,
    regex: bool,
    match_case: bool,
    author: String,
    from: Option<i64>,
    until: Option<i64>,
    paths: Vec<String>,
    #[serde(default)]
    first_parent: bool,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct HistoryCursor {
    heads: Vec<String>,
    offset: usize,
}

#[derive(Serialize)]
pub(crate) struct HistoryPage {
    items: Vec<Commit>,
    next: Option<HistoryCursor>,
    truncated: bool,
}

fn heads_for(
    directory: &str,
    reference: Option<&str>,
) -> Result<(Vec<String>, Option<String>), String> {
    if let Some(reference) = reference {
        return match revision(directory, reference) {
            Ok(oid) => {
                let current = (reference == "HEAD").then(|| oid.clone());
                Ok((vec![oid], current))
            }
            Err(_) if reference == "HEAD" => {
                snapshot(directory)?;
                Ok((vec![], None))
            }
            Err(error) => Err(error),
        };
    }

    let output = run(
        directory,
        &[
            "for-each-ref",
            "--format=%(objectname)%00%(HEAD)%00%(symref)",
            "refs/heads",
            "refs/remotes",
        ],
    )?;
    if output.len() > LIMIT {
        return Err("分支列表过大，请缩小查询范围。".into());
    }
    let raw = String::from_utf8_lossy(&output);
    let mut current = None;
    let mut heads = raw
        .lines()
        .filter_map(|line| {
            let mut fields = line.split('\0');
            let oid = fields.next()?;
            let selected = fields.next()? == "*";
            if !fields.next()?.is_empty() {
                return None;
            }
            if selected {
                current = Some(oid.to_owned());
            }
            Some(oid.to_owned())
        })
        .collect::<Vec<_>>();
    heads.sort_unstable();
    heads.dedup();
    Ok((heads, current))
}

#[cfg(test)]
fn query_history(
    directory: &str,
    reference: Option<&str>,
    filter: &HistoryFilter,
    cursor: Option<HistoryCursor>,
) -> Result<HistoryPage, String> {
    query_until(directory, reference, filter, cursor, MAX_OFFSET, None)
}

fn query_until(
    directory: &str,
    reference: Option<&str>,
    filter: &HistoryFilter,
    cursor: Option<HistoryCursor>,
    limit: usize,
    task: Option<&Task>,
) -> Result<HistoryPage, String> {
    let directory = root(directory)?;
    if filter.paths.iter().any(|path| {
        Path::new(path).is_absolute()
            || path.contains('\0')
            || (cfg!(windows) && path.contains('\\'))
            || path.split('/').any(|part| matches!(part, "" | "." | ".."))
    }) {
        return Err("请输入相对仓库根目录的路径。".into());
    }
    if matches!((filter.from, filter.until), (Some(from), Some(until)) if from >= until) {
        return Err("日期范围无效。".into());
    }
    let query = filter.text.trim();
    let pattern = if query.is_empty() {
        None
    } else {
        let source = if filter.regex {
            query.to_owned()
        } else {
            regex::escape(query)
        };
        Some(
            RegexBuilder::new(&source)
                .case_insensitive(!filter.match_case)
                .size_limit(1024 * 1024)
                .build()
                .map_err(|_| "GIT_HISTORY_REGEX_INVALID")?,
        )
    };
    let author = filter.author.trim().to_lowercase();
    let matches = |commit: &Commit, email: &str| {
        pattern
            .as_ref()
            .is_none_or(|pattern| pattern.is_match(&commit.message) || pattern.is_match(&commit.id))
            && (author.is_empty()
                || commit.author.to_lowercase().contains(&author)
                || email.to_lowercase().contains(&author))
            && ((filter.from.is_none() && filter.until.is_none())
                || DateTime::parse_from_rfc3339(&commit.timestamp).is_ok_and(|date| {
                    let time = date.timestamp_millis();
                    filter.from.is_none_or(|from| time >= from)
                        && filter.until.is_none_or(|until| time < until)
                }))
    };

    // Reuse HEAD only within the same request. Later pages keep their walk but recheck the checkout.
    // 仅在同一请求内复用 HEAD。后续页沿用原遍历起点，但重新核对当前检出。
    let (mut cursor, current) = match cursor {
        Some(cursor) => (cursor, None),
        None => {
            let (heads, current) = heads_for(&directory, reference)?;
            (HistoryCursor { heads, offset: 0 }, current)
        }
    };
    if cursor.heads.iter().any(|oid| {
        !matches!(oid.len(), 40 | 64) || !oid.bytes().all(|byte| byte.is_ascii_hexdigit())
    }) {
        return Err("提交引用无效。".into());
    }
    if cursor.offset >= limit {
        return Err("请在终端中查看更早的提交。".into());
    }
    if cursor.heads.is_empty() {
        return Ok(HistoryPage {
            items: vec![],
            next: None,
            truncated: false,
        });
    }

    let heads = cursor.heads.join("\n") + "\n";
    let mut items = Vec::new();
    let mut more = true;
    let end = (cursor.offset + PAGE * SCAN_PAGES).min(limit);
    let filtered =
        pattern.is_some() || !author.is_empty() || filter.from.is_some() || filter.until.is_some();
    let mut batch = if filtered { PAGE * SCAN_PAGES } else { PAGE };
    while cursor.offset < end {
        let count = batch.min(end - cursor.offset);
        if count == 0 {
            break;
        }
        let max = format!("--max-count={count}");
        let skip = format!("--skip={}", cursor.offset);
        let mut args = vec![
            "log",
            &max,
            &skip,
            "--topo-order",
            "--no-show-signature",
            "--no-notes",
            HISTORY_FORMAT,
            "--stdin",
        ];
        if filter.first_parent {
            args.push("--first-parent");
        }
        if !filter.paths.is_empty() {
            args.push("--full-history");
        }
        args.push("--");
        args.extend(filter.paths.iter().map(String::as_str));
        let output = run_until_cancelled(
            git_command(&directory, &args),
            Some(heads.as_bytes().to_vec()),
            task,
            |out| capture(out).map_err(|e| e.to_string()),
        )?;
        // A large commit body can exceed the capture limit even in a sparse query.
        // 稀疏查询也可能遇到超长提交正文，需要缩小批次重读。
        if output.len() > LIMIT && count > PAGE {
            batch = PAGE;
            continue;
        }
        let page = parse_history_page(&output)?;
        let scanned = page.len();
        for (index, (commit, email)) in page.into_iter().enumerate() {
            cursor.offset += 1;
            if matches(&commit, &email) {
                items.push(commit);
                if items.len() == PAGE {
                    more = index + 1 < scanned || scanned == count;
                    break;
                }
            }
        }
        if items.len() == PAGE || scanned < count {
            more &= items.len() == PAGE;
            break;
        }
    }
    if !items.is_empty() {
        if let Some(current) = current.or_else(|| revision(&directory, "HEAD").ok()) {
            if cursor.heads.as_slice() == std::slice::from_ref(&current) {
                for commit in &mut items {
                    commit.in_current_branch = Some(true);
                }
            } else {
                mark_commits_in_current_branch(&directory, &current, &mut items, task)?;
            }
        }
    }
    let truncated = more && cursor.offset >= limit;
    Ok(HistoryPage {
        items,
        next: (more && !truncated).then_some(cursor),
        truncated,
    })
}

#[tauri::command]
pub(crate) fn git_history_cancel(request_id: String) {
    SEARCHES.cancel(&request_id);
}

#[tauri::command]
pub(crate) async fn git_history_query(
    request_id: Option<String>,
    directory: String,
    reference: Option<String>,
    filter: HistoryFilter,
    cursor: Option<HistoryCursor>,
) -> Result<HistoryPage, String> {
    let task = request_id.map(|id| SEARCHES.start(id)).transpose()?;
    tauri::async_runtime::spawn_blocking(move || {
        query_until(
            &directory,
            reference.as_deref(),
            &filter,
            cursor,
            MAX_OFFSET,
            task.as_ref(),
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::super::run_command_with_input;
    use super::*;

    #[cfg(unix)]
    #[test]
    fn cancelling_history_terminates_an_in_flight_reader() {
        use std::process::{Command, Stdio};
        let id = uuid::Uuid::new_v4().to_string();
        let task = SEARCHES.start(id.clone()).unwrap();
        let mut command = Command::new("sleep");
        command
            .arg("8")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let started = std::time::Instant::now();
        let result = run_until_cancelled(command, None, Some(&task), move |out| {
            SEARCHES.cancel(&id);
            capture(out).map_err(|error| error.to_string())
        });
        assert_eq!(result.unwrap_err(), "查询已取消。");
        assert!(started.elapsed().as_secs() < 5);
    }

    #[test]
    fn mixed_history_marks_long_divergence_and_rechecks_checkout_on_resume() {
        use std::fmt::Write;

        let fixture = tempfile::tempdir().unwrap();
        let directory = fixture.path().to_str().unwrap();
        run(directory, &["init", "-q", "-b", "main"]).unwrap();
        let mut data = String::new();
        for (branch, count, start) in [("side", 2_100, 0), ("main", 99, 2_100)] {
            for index in 0..count {
                let stamp = 1_735_689_600 + start + index;
                writeln!(
                    data,
                    "commit refs/heads/{branch}\ncommitter Test <a@example.org> {stamp} +0000\ndata 4\n{branch}\n"
                )
                .unwrap();
            }
        }
        run_command_with_input(
            git_command(directory, &["fast-import", "--quiet"]),
            Some(data.into_bytes()),
        )
        .unwrap();
        let filter = HistoryFilter::default();
        let first = query_history(directory, None, &filter, None).unwrap();
        assert_eq!(first.items.len(), 100);
        assert_eq!(
            first.items.iter().filter(|c| c.subject == "main").count(),
            99
        );
        for commit in &first.items {
            assert_eq!(commit.in_current_branch, Some(commit.subject == "main"));
        }
        run(directory, &["symbolic-ref", "HEAD", "refs/heads/side"]).unwrap();
        let next = query_history(directory, None, &filter, first.next).unwrap();
        assert_eq!(next.items.len(), 100);
        assert!(next.items.iter().all(|c| c.in_current_branch == Some(true)));
        run(directory, &["symbolic-ref", "HEAD", "refs/heads/unborn"]).unwrap();
        let unknown = query_history(directory, None, &filter, None).unwrap();
        assert!(unknown.items.iter().all(|c| c.in_current_branch.is_none()));
    }

    #[test]
    fn first_parent_walk_skips_side_history_before_paging_and_retains_merge_metadata() {
        let fixture = tempfile::tempdir().unwrap();
        let directory = fixture.path().to_str().unwrap();
        run(directory, &["init", "-q", "-b", "main"]).unwrap();
        let mut data = String::new();
        for n in 1..=104 {
            let branch = if n == 2 || n == 3 { "topic" } else { "main" };
            let links = match n {
                2 => "from :1\n",
                4 => "merge :3\n",
                _ => "",
            };
            data.push_str(&format!("commit refs/heads/{branch}\nmark :{n}\ncommitter Test <a@example.org> {} +0000\ndata 4\n{n:04}\n{links}\n",1735689600+n));
        }
        run_command_with_input(
            git_command(directory, &["fast-import", "--quiet"]),
            Some(data.into_bytes()),
        )
        .unwrap();
        let filter = HistoryFilter {
            first_parent: true,
            ..Default::default()
        };
        let first = query_history(directory, Some("HEAD"), &filter, None).unwrap();
        assert_eq!(first.items.len(), 100);
        assert!(first
            .items
            .iter()
            .all(|c| c.in_current_branch == Some(true)));
        let none = HistoryFilter {
            text: "no such entry".into(),
            ..Default::default()
        };
        let limited = query_until(directory, None, &none, None, 100, None).unwrap();
        assert!(limited.items.is_empty() && limited.truncated && limited.next.is_none());
        let complete = query_until(directory, None, &none, None, 105, None).unwrap();
        assert!(!complete.truncated && complete.next.is_none());
        let exact = query_until(directory, Some("HEAD"), &filter, None, 100, None).unwrap();
        assert!(exact.truncated && exact.next.is_none());
        let last = query_history(directory, Some("HEAD"), &filter, first.next).unwrap();
        let side = super::super::history_page(directory, 100, Some("HEAD"), true, 100).unwrap();
        let preview =
            super::super::history_page(directory, 0, Some(&side[0].parents[1]), false, 1).unwrap();
        assert_eq!(preview.len(), 1);
        assert_eq!(preview[0].subject, "0003");
        for commits in [&last.items, &side] {
            assert_eq!(
                commits
                    .iter()
                    .map(|c| c.subject.as_str())
                    .collect::<Vec<_>>(),
                ["0004", "0001"]
            );
            assert_eq!(commits[0].parents.len(), 2);
        }
        assert_eq!(
            super::super::history_page(directory, 100, Some("HEAD"), false, 100)
                .unwrap()
                .len(),
            4
        );
    }

    #[test]
    fn filters_beyond_first_scan_and_combines_paths_dates_and_author() {
        let fixture = tempfile::tempdir().unwrap();
        let directory = fixture.path().to_str().unwrap();
        run(directory, &["init", "-q", "-b", "main"]).unwrap();
        let mut input = String::new();
        for index in 0..=501 {
            let (author, subject) = if index == 0 {
                ("Alice Example <alice@example.invalid>", "Find Me")
            } else {
                ("Bob Example <bob@example.invalid>", "Unrelated change")
            };
            let time = 1_735_689_600 + index;
            input.push_str(&format!(
                "commit refs/heads/main\ncommitter {author} {time} +0000\ndata {}\n{subject}\n",
                subject.len()
            ));
            if index == 0 {
                input.push_str("M 100644 inline \"src/with space.txt\"\ndata 2\nx\n\n");
            }
            input.push('\n');
        }
        run_command_with_input(
            git_command(directory, &["fast-import", "--quiet"]),
            Some(input.into_bytes()),
        )
        .unwrap();
        run(directory, &["branch", "same-history"]).unwrap();

        let mut filter = HistoryFilter {
            text: "^find me$".into(),
            regex: true,
            author: "ALICE@".into(),
            from: Some(1_735_689_600_000),
            until: Some(1_735_689_601_000),
            ..HistoryFilter::default()
        };
        let first = query_history(directory, None, &filter, None).unwrap();
        assert!(first.items.is_empty());
        let next = first.next.unwrap();
        assert_eq!(next.offset, 500);
        assert_eq!(next.heads.len(), 1);
        let second = query_history(directory, None, &filter, Some(next)).unwrap();
        assert!(second.next.is_none());
        assert_eq!(second.items.len(), 1);
        assert_eq!(second.items[0].subject, "Find Me");

        filter.match_case = true;
        filter.paths = vec!["src/with space.txt".into(), "not present".into()];
        assert!(query_history(directory, Some("HEAD"), &filter, None)
            .unwrap()
            .items
            .is_empty());
        filter.regex = false;
        filter.text = second.items[0].id[..8].to_owned();
        let exact = query_history(directory, Some("HEAD"), &filter, None).unwrap();
        assert_eq!(exact.items[0].id, second.items[0].id);
        filter.from = None;
        filter.until = Some(1_735_689_600_000);
        assert!(query_history(directory, Some("HEAD"), &filter, None)
            .unwrap()
            .items
            .is_empty());
        filter.paths.push("../outside".into());
        assert!(query_history(directory, Some("HEAD"), &filter, None).is_err());
    }
}

use super::{
    git_command, mark_preview_commits, parse_history_page, revision, root, run,
    run_command_with_input, snapshot, Commit, HISTORY_FORMAT, LIMIT,
};
use chrono::DateTime;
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
}

fn heads_for(directory: &str, reference: Option<&str>) -> Result<Vec<String>, String> {
    if let Some(reference) = reference {
        return match revision(directory, reference) {
            Ok(oid) => Ok(vec![oid]),
            Err(_) if reference == "HEAD" => {
                snapshot(directory)?;
                Ok(vec![])
            }
            Err(error) => Err(error),
        };
    }

    let output = run(
        directory,
        &[
            "for-each-ref",
            "--format=%(objectname) %(symref)",
            "refs/heads",
            "refs/remotes",
        ],
    )?;
    if output.len() > LIMIT {
        return Err("分支列表过大，请缩小查询范围。".into());
    }
    let raw = String::from_utf8_lossy(&output);
    let mut heads = raw
        .lines()
        .filter_map(|line| line.split_once(' '))
        .filter(|(_, symref)| symref.is_empty())
        .map(|(oid, _)| oid.to_owned())
        .collect::<Vec<_>>();
    heads.sort_unstable();
    heads.dedup();
    Ok(heads)
}

fn query_history(
    directory: &str,
    reference: Option<&str>,
    filter: &HistoryFilter,
    cursor: Option<HistoryCursor>,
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

    let mut cursor = match cursor {
        Some(cursor) => cursor,
        None => HistoryCursor {
            heads: heads_for(&directory, reference)?,
            offset: 0,
        },
    };
    if cursor.heads.iter().any(|oid| {
        !matches!(oid.len(), 40 | 64) || !oid.bytes().all(|byte| byte.is_ascii_hexdigit())
    }) {
        return Err("提交引用无效。".into());
    }
    if cursor.offset >= MAX_OFFSET {
        return Err("请在终端中查看更早的提交。".into());
    }
    if cursor.heads.is_empty() {
        return Ok(HistoryPage {
            items: vec![],
            next: None,
        });
    }

    let heads = cursor.heads.join("\n") + "\n";
    let mut items = Vec::new();
    let mut more = true;
    for _ in 0..SCAN_PAGES {
        let count = PAGE.min(MAX_OFFSET - cursor.offset);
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
        let output = run_command_with_input(
            git_command(&directory, &args),
            Some(heads.as_bytes().to_vec()),
        )?;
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
    if let Some(reference) = reference {
        mark_preview_commits(&directory, reference, &mut items)?;
    }
    Ok(HistoryPage {
        items,
        next: more.then_some(cursor),
    })
}

#[tauri::command]
pub(crate) async fn git_history_query(
    directory: String,
    reference: Option<String>,
    filter: HistoryFilter,
    cursor: Option<HistoryCursor>,
) -> Result<HistoryPage, String> {
    tauri::async_runtime::spawn_blocking(move || {
        query_history(&directory, reference.as_deref(), &filter, cursor)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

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

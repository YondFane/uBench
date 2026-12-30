use super::{git_command, run_reading, Change, LIMIT};
use serde::Serialize;
use std::collections::HashSet;
use std::io::{BufRead, BufReader, Read};

pub(super) const PAGE_SIZE: usize = 2_000;

#[derive(Serialize)]
pub(super) struct Page {
    pub index: usize,
    pub count: usize,
    pub total: usize,
    pub conflicts: usize,
}

pub(super) enum StatusScope {
    Page(usize),
    All,
    Paths(HashSet<String>),
    EditorFile(String),
}

#[derive(Default)]
pub(super) struct WorkingChanges {
    pub changes: Vec<Change>,
    pub page: Option<Page>,
    pub conflicts: usize,
    pub hidden: usize,
}

fn field<'a>(input: &mut impl BufRead, buffer: &'a mut Vec<u8>) -> Result<Option<&'a str>, String> {
    buffer.clear();
    let size = input
        .take((LIMIT + 1) as u64)
        .read_until(0, buffer)
        .map_err(|error| error.to_string())?;
    if size == 0 {
        return Ok(None);
    }
    if buffer.pop() != Some(0) || buffer.is_empty() {
        return Err("Git 状态格式无效。".into());
    }
    std::str::from_utf8(buffer)
        .map(Some)
        .map_err(|_| "Git 路径包含无法显示的字符。".into())
}

fn parse(input: impl BufRead, scope: StatusScope) -> Result<WorkingChanges, String> {
    parse_filtered(input, scope, &HashSet::new())
}

fn parse_filtered(
    mut input: impl BufRead,
    scope: StatusScope,
    ignored: &HashSet<String>,
) -> Result<WorkingChanges, String> {
    let mut result = WorkingChanges::default();
    let mut record = Vec::new();
    let mut source = Vec::new();
    let mut total: usize = 0;
    while let Some(entry) = field(&mut input, &mut record)? {
        let bytes = entry.as_bytes();
        if bytes.len() < 4 || !bytes[..2].is_ascii() || bytes[2] != b' ' {
            return Err("Git 状态格式无效。".into());
        }
        let (index, working, path) = (&entry[..1], &entry[1..2], &entry[3..]);
        let original = if matches!(index, "R" | "C") || matches!(working, "R" | "C") {
            Some(field(&mut input, &mut source)?.ok_or("重命名路径缺失。")?)
        } else {
            None
        };
        // Always check conflicts across the entire repository before filtering commit paths.
        // 过滤提交路径前，始终检查整个仓库的冲突。
        if index == "U" || working == "U" || matches!(&entry[..2], "AA" | "DD") {
            result.conflicts += 1;
        } else if ignored.contains(path)
            && ((index != "R" && working != "R")
                || original.is_some_and(|old| ignored.contains(old)))
        {
            // A rename into an ignored directory also removes a visible source file.
            // 重命名到忽略目录也会删除原本可见的源文件。
            result.hidden += 1;
            continue;
        }
        let keep = match &scope {
            StatusScope::Page(requested) => {
                // Keep the last available page if a refresh removes the requested page.
                // 刷新后请求页消失时，保留最后一个可用页。
                let current = total / PAGE_SIZE;
                if current <= *requested && total.is_multiple_of(PAGE_SIZE) {
                    result.changes.clear();
                }
                current <= *requested
            }
            StatusScope::Paths(paths) => paths.contains(path),
            StatusScope::EditorFile(target) => {
                target == path || (cfg!(windows) && target.to_lowercase() == path.to_lowercase())
            }
            StatusScope::All => true,
        };
        if keep {
            result.changes.push(Change {
                path: path.into(),
                original: original.map(str::to_owned),
                index: index.into(),
                working: working.into(),
            });
        }
        total += 1;
    }
    if let StatusScope::Page(requested) = scope {
        let count = total.div_ceil(PAGE_SIZE);
        if count > 1 {
            result.page = Some(Page {
                index: requested.min(count - 1),
                count,
                total,
                conflicts: result.conflicts,
            });
        }
    }
    Ok(result)
}

pub(super) fn status(bytes: &[u8]) -> Result<Vec<Change>, String> {
    let result = parse(bytes, StatusScope::Page(0))?;
    if result.page.is_some() {
        return Err(super::conflict::LIMIT_MESSAGE.into());
    }
    Ok(result.changes)
}

pub(super) fn working_changes(
    directory: &str,
    selected_only: bool,
    scope: StatusScope,
) -> Result<WorkingChanges, String> {
    read_status(directory, selected_only, scope, HashSet::new(), None)
}

pub(super) fn changes_page(
    directory: &str,
    page: usize,
    head: Option<&str>,
) -> Result<WorkingChanges, String> {
    // Include staged deletions from HEAD. Only project .gitignore files may hide tracked changes.
    // 从 HEAD 纳入已暂存删除的路径。只有项目内的 .gitignore 可隐藏已跟踪的变更。
    let mut args = vec![
        "ls-files",
        "-ci",
        "-z",
        "--full-name",
        "--exclude-per-directory=.gitignore",
    ];
    let tree;
    if let Some(head) = head {
        tree = format!("--with-tree={head}");
        args.push(&tree);
    }
    args.extend(["--", "."]);
    let ignored = run_reading(git_command(directory, &args), None, |stdout| {
        let mut reader = BufReader::new(stdout);
        let mut buffer = Vec::new();
        let mut paths = HashSet::new();
        while let Some(path) = field(&mut reader, &mut buffer)? {
            paths.insert(path.to_owned());
        }
        Ok(paths)
    })?;
    read_status(directory, true, StatusScope::Page(page), ignored, head)
}

fn read_status(
    directory: &str,
    selected_only: bool,
    scope: StatusScope,
    ignored: HashSet<String>,
    head: Option<&str>,
) -> Result<WorkingChanges, String> {
    let mut args = vec!["status", "--porcelain=v1", "-z", "--untracked-files=all"];
    if selected_only {
        args.extend(["--", "."]);
    }
    let key = (
        directory.to_string(),
        head.map(str::to_owned),
        selected_only,
    );
    run_reading(git_command(directory, &args), None, move |stdout| {
        let StatusScope::Page(page) = scope else {
            return parse_filtered(BufReader::new(stdout), scope, &ignored);
        };
        let mut raw = Vec::new();
        stdout
            .take((LIMIT + 1) as u64)
            .read_to_end(&mut raw)
            .map_err(|e| e.to_string())?;
        if raw.len() > LIMIT {
            return parse_filtered(
                BufReader::new(raw.as_slice().chain(stdout)),
                StatusScope::Page(page),
                &ignored,
            );
        }
        let records = raw.iter().filter(|&&b| b == 0).count();
        if records <= PAGE_SIZE
            || records > PAGE_SIZE * 8
            || ignored.len() > PAGE_SIZE * 2
            || ignored.iter().map(String::len).sum::<usize>() > LIMIT
        {
            return parse_filtered(raw.as_slice(), StatusScope::Page(page), &ignored);
        }
        cached_page(PageInput { key, raw, ignored }, page)
    })
}

#[derive(PartialEq)]
struct PageInput {
    key: (String, Option<String>, bool),
    raw: Vec<u8>,
    ignored: HashSet<String>,
}

impl WorkingChanges {
    fn page(&self, requested: usize) -> Self {
        let total = self.changes.len();
        let count = total.div_ceil(PAGE_SIZE);
        let index = requested.min(count.saturating_sub(1));
        let start = index * PAGE_SIZE;
        Self {
            changes: self.changes[start..total.min(start + PAGE_SIZE)].to_vec(),
            conflicts: self.conflicts,
            hidden: self.hidden,
            page: (count > 1).then_some(Page {
                index,
                count,
                total,
                conflicts: self.conflicts,
            }),
        }
    }
}

// Only cache the parsed list, never file contents, diff statistics or write preconditions.
// 只缓存解析后的列表，文件内容、差异统计和写入前置条件始终重新读取。
fn cached_page(input: PageInput, page: usize) -> Result<WorkingChanges, String> {
    static LAST: std::sync::Mutex<Option<(PageInput, WorkingChanges)>> =
        std::sync::Mutex::new(None);
    if let Some((key, list)) = LAST.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        if key == &input {
            return Ok(list.page(page));
        }
    }
    let list = parse_filtered(input.raw.as_slice(), StatusScope::All, &input.ignored)?;
    let result = list.page(page);
    *LAST.lock().unwrap_or_else(|e| e.into_inner()) = Some((input, list));
    Ok(result)
}

#[cfg(test)]
mod tests {
    #[test]
    fn page_cache_checks_ignore_set_and_live_status_including_conflicts() {
        let input = |prefix: &str, hide: bool| PageInput {
            key: ("repo".into(), Some("head".into()), true),
            raw: (0..=PAGE_SIZE)
                .map(|i| format!("{} f{i}\0", if i == PAGE_SIZE { prefix } else { " M" }))
                .collect::<String>()
                .into_bytes(),
            ignored: if hide {
                HashSet::from(["f0".into()])
            } else {
                HashSet::new()
            },
        };
        assert_eq!(cached_page(input(" M", false), 1).unwrap().changes.len(), 1);
        assert_eq!(
            cached_page(input(" M", false), 0).unwrap().changes.len(),
            PAGE_SIZE
        );
        assert_eq!(cached_page(input("UU", false), 0).unwrap().conflicts, 1);
        let filtered = cached_page(input("UU", true), 1).unwrap();
        assert!(filtered.page.is_none());
        assert_eq!(filtered.hidden, 1);
        assert_eq!(filtered.changes[0].path, "f1");
    }

    use super::*;

    #[test]
    fn pages_count_rename_pairs_once_even_across_buffer_boundaries() {
        let mut data = " M a\0".repeat(PAGE_SIZE - 1);
        data.push_str("R  中文\n新路径\0old\nname\0");
        let exact = parse(data.as_bytes(), StatusScope::Page(0)).unwrap();
        assert!(exact.page.is_none());
        assert_eq!(exact.changes.len(), PAGE_SIZE);
        data.push_str(" C copied\0中文\n新路径\0DD gone\0");
        let read = |index| {
            parse(
                BufReader::with_capacity(2, data.as_bytes()),
                StatusScope::Page(index),
            )
            .unwrap()
        };
        let first = read(0);
        assert_eq!(first.conflicts, 1);
        let renamed = first.changes.last().unwrap();
        assert_eq!(renamed.path, "中文\n新路径");
        assert_eq!(renamed.original.as_deref(), Some("old\nname"));
        let last = read(1);
        assert_eq!(last.page.unwrap().total, PAGE_SIZE + 2);
        assert_eq!(last.changes.len(), 2);
        assert_eq!(last.changes[0].original.as_deref(), Some("中文\n新路径"));
        assert_eq!(last.changes[1].path, "gone");
    }

    #[test]
    fn editor_file_includes_rename_beyond_first_page() {
        let mut data = (0..PAGE_SIZE)
            .map(|i| format!("?? dir/{i}.txt\0"))
            .collect::<String>();
        data.push_str("RM dir/中文.java\0dir/old.java\0?? dir/中文.java.bak\0");
        let selected = parse(
            data.as_bytes(),
            StatusScope::EditorFile("dir/中文.java".into()),
        )
        .unwrap();
        assert!(selected.page.is_none());
        assert_eq!(selected.changes.len(), 1);
        let change = &selected.changes[0];
        assert_eq!(change.path, "dir/中文.java");
        assert_eq!(change.original.as_deref(), Some("dir/old.java"));
        assert_eq!((&*change.index, &*change.working), ("R", "M"));
    }

    #[test]
    fn ignored_conflicts_stay_visible() {
        let ignored = ["a", "b", "c", "d"].map(str::to_owned).into();
        let result = parse_filtered(
            &b"AA a\0DD b\0UU c\0 M d\0"[..],
            StatusScope::Page(0),
            &ignored,
        )
        .unwrap();
        assert_eq!(result.conflicts, 3);
        assert_eq!(result.changes.len(), 3);
        assert_eq!(result.hidden, 1);
    }

    #[test]
    fn rejected_records_and_conflicts_are_not_hidden_by_path_selection() {
        let selected = || StatusScope::Paths(["keep".to_owned()].into());
        let filtered = parse(&b" M keep\0AA other\0UU conflict\0"[..], selected()).unwrap();
        assert_eq!(filtered.conflicts, 2);
        assert_eq!(filtered.changes.len(), 1);
        for tail in ["R  new\0", "?? bad", "?? \0", "中 path\0", "??xname\0"] {
            let data = format!(" M keep\0{tail}");
            assert!(parse(data.as_bytes(), selected()).is_err());
        }
        assert!(parse(&b"?? \xff\0"[..], selected()).is_err());
        let too_long = format!("?? {}\0", "x".repeat(LIMIT));
        assert!(parse(too_long.as_bytes(), selected()).is_err());
    }
}

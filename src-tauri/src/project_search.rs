use crate::files::{read_bytes, resolve, walker, TEXT_LIMIT};
use globset::{GlobBuilder, GlobSet, GlobSetBuilder};
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::ops::Range;
use std::path::Path;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant};
use tauri::{ipc::Channel, Manager};

const RESULT_LIMIT: usize = 300;
const SNIPPET_LENGTH: usize = 240;
const BATCH_SIZE: usize = 32;

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum SearchScope {
    Quick,
    #[default]
    Standard,
    Deep,
}

struct SearchLimits {
    file_bytes: usize,
    total_bytes: usize,
    entries: usize,
    time: Duration,
}

impl SearchScope {
    fn limits(self) -> SearchLimits {
        let (file_kib, total_mib, entries, seconds) = match self {
            Self::Quick => (512, 32, 30_000, 3),
            Self::Standard => (1024, 64, 60_000, 5),
            Self::Deep => (TEXT_LIMIT / 1024, 256, 120_000, 10),
        };
        SearchLimits {
            file_bytes: file_kib * 1024,
            total_bytes: total_mib * 1024 * 1024,
            entries,
            time: Duration::from_secs(seconds),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SearchOptions {
    pub query: String,
    pub content: bool,
    pub sensitive: bool,
    pub hidden: bool,
    #[serde(default)]
    pub whole_word: bool,
    #[serde(default)]
    pub regex: bool,
    #[serde(default)]
    pub mask: String,
    #[serde(default)]
    pub scope: SearchScope,
}

#[derive(Serialize)]
pub(crate) struct SearchMatch {
    pub path: String,
    pub line: usize,
    pub text: String,
    pub range: Option<[usize; 2]>,
}

#[derive(Default, Serialize)]
pub(crate) struct SearchSummary {
    partial: bool,
    skipped: usize,
}

enum Matcher {
    Name(Vec<String>, bool),
    Content(Regex),
}

impl Matcher {
    fn new(options: &SearchOptions) -> Result<Self, String> {
        if options.query.len() > 500 {
            return Err("搜索内容过长。".into());
        }
        if !options.content {
            let term = case_text(&options.query, options.sensitive);
            let words = term.split_whitespace().map(str::to_owned).collect();
            return Ok(Self::Name(words, options.sensitive));
        }
        let pattern = if options.regex {
            options.query.clone()
        } else {
            regex::escape(&options.query)
        };
        let pattern = if options.whole_word {
            format!(r"\b(?:{pattern})\b")
        } else {
            pattern
        };
        RegexBuilder::new(&pattern)
            .case_insensitive(!options.sensitive)
            .size_limit(1024 * 1024)
            .dfa_size_limit(256 * 1024)
            .build()
            .map(Self::Content)
            .map_err(|_| "正则表达式无效或过于复杂。".into())
    }
}

fn case_text(text: &str, sensitive: bool) -> Cow<'_, str> {
    if sensitive {
        Cow::Borrowed(text)
    } else {
        Cow::Owned(text.to_lowercase())
    }
}

fn file_masks(mask: &str) -> Result<GlobSet, String> {
    if mask.len() > 500 {
        return Err("文件筛选无效或过于复杂。".into());
    }
    let mut builder = GlobSetBuilder::new();
    for mask in mask
        .split(',')
        .map(str::trim)
        .filter(|mask| !mask.is_empty())
    {
        let glob = GlobBuilder::new(mask)
            .case_insensitive(true)
            .literal_separator(true)
            .build()
            .map_err(|_| "文件筛选无效或过于复杂。")?;
        builder.add(glob);
    }
    builder
        .build()
        .map_err(|_| "文件筛选无效或过于复杂。".into())
}

fn text_lines(text: &str) -> impl Iterator<Item = &str> {
    // Match editor line numbers while keeping the original bytes available for matching.
    // 与编辑器使用相同的行号，同时保留原始字节用于匹配。
    text.strip_prefix('\u{feff}')
        .unwrap_or(text)
        .split_terminator('\n')
        .flat_map(|line| line.strip_suffix('\r').unwrap_or(line).split('\r'))
}

fn utf8_text(bytes: &[u8]) -> Option<&str> {
    if bytes.contains(&0) {
        return None;
    }
    std::str::from_utf8(bytes).ok()
}

fn excerpt(text: &str, hit: Option<Range<usize>>) -> (String, Option<[usize; 2]>) {
    let start = hit
        .as_ref()
        .and_then(|range| {
            text[..range.start]
                .char_indices()
                .nth(SNIPPET_LENGTH / 2)
                .map(|_| range)
        })
        .and_then(|range| {
            text[..range.start]
                .char_indices()
                .rev()
                .nth(SNIPPET_LENGTH / 3)
                .map(|(index, _)| index)
        })
        .unwrap_or(0);
    let prefix = usize::from(start > 0);
    let visible = &text[start..];
    let end = visible
        .char_indices()
        .nth(SNIPPET_LENGTH - prefix - 1)
        .map_or(text.len(), |(index, last)| {
            if index + last.len_utf8() < visible.len() {
                start + index
            } else {
                text.len()
            }
        });
    let mut snippet = String::new();
    if prefix != 0 {
        snippet.push('…');
    }
    snippet.push_str(&text[start..end]);
    if end < text.len() {
        snippet.push('…');
    }
    let range = hit.and_then(|range| {
        let to = range.end.min(end);
        (range.start < to).then(|| {
            let from = prefix + text[start..range.start].encode_utf16().count();
            [from, from + text[range.start..to].encode_utf16().count()]
        })
    });
    (snippet, range)
}

pub(crate) fn scan(
    directory: &str,
    options: &SearchOptions,
    cancelled: &AtomicBool,
    mut emit: impl FnMut(Vec<SearchMatch>) -> bool,
) -> Result<SearchSummary, String> {
    let (root, _) = resolve(directory, "")?;
    let matcher = Matcher::new(options)?;
    let masks = file_masks(&options.mask)?;
    let limits = options.scope.limits();
    let mut summary = SearchSummary::default();
    if options.content && options.query.is_empty() {
        return Ok(summary);
    }

    let started = Instant::now();
    let mut last_batch = None;
    let mut batch = Vec::new();
    let mut count = 0;
    let mut bytes_remaining = limits.total_bytes;
    let mut push = |hit: SearchMatch| {
        count += 1;
        batch.push(hit);
        if batch.len() >= BATCH_SIZE
            || last_batch.is_none_or(|time: Instant| time.elapsed() >= Duration::from_millis(45))
        {
            last_batch = Some(Instant::now());
            if !emit(std::mem::take(&mut batch)) {
                cancelled.store(true, Ordering::Relaxed);
            }
        }
        count >= RESULT_LIMIT
    };

    'scan: for (index, item) in walker(&root, options.hidden, Some(40)).enumerate() {
        if cancelled.load(Ordering::Relaxed) {
            break;
        }
        if index >= limits.entries || started.elapsed() >= limits.time {
            summary.partial = true;
            break;
        }
        let Ok(item) = item else {
            summary.skipped += 1;
            continue;
        };
        if !item.file_type().is_some_and(|kind| kind.is_file()) {
            continue;
        }
        if !masks.is_empty() && !masks.is_match(Path::new(item.file_name())) {
            continue;
        }
        let Some(path) = item.path().strip_prefix(&root).ok().and_then(Path::to_str) else {
            summary.skipped += 1;
            continue;
        };
        let path = path.replace(std::path::MAIN_SEPARATOR, "/");
        match &matcher {
            Matcher::Name(parts, sensitive) => {
                let candidate = case_text(&path, *sensitive);
                if parts.iter().all(|part| candidate.contains(part))
                    && push(SearchMatch {
                        path,
                        line: 0,
                        text: String::new(),
                        range: None,
                    })
                {
                    summary.partial = true;
                    break;
                }
            }
            Matcher::Content(pattern) => {
                let bytes = match item.path().canonicalize() {
                    Ok(path) if path.starts_with(&root) => read_bytes(&path, limits.file_bytes),
                    _ => Err("文件路径无效。".into()),
                };
                let Ok(bytes) = bytes else {
                    summary.skipped += 1;
                    continue;
                };
                if bytes.len() > bytes_remaining {
                    summary.partial = true;
                    break;
                }
                bytes_remaining -= bytes.len();
                let Some(text) = utf8_text(&bytes) else {
                    continue;
                };
                for (index, line) in text_lines(text).enumerate() {
                    if cancelled.load(Ordering::Relaxed) {
                        break 'scan;
                    }
                    if started.elapsed() >= limits.time {
                        summary.partial = true;
                        break 'scan;
                    }
                    let Some(hit) = pattern.find(line) else {
                        continue;
                    };
                    let (text, range) = excerpt(line, Some(hit.range()));
                    if push(SearchMatch {
                        path: path.clone(),
                        line: index + 1,
                        text,
                        range,
                    }) {
                        summary.partial = true;
                        break 'scan;
                    }
                }
            }
        }
    }
    if !cancelled.load(Ordering::Relaxed) && !batch.is_empty() {
        emit(batch);
    }
    Ok(summary)
}

#[derive(Default)]
pub(crate) struct ProjectSearch {
    active: Mutex<Option<(String, Arc<AtomicBool>)>>,
    pub search_worker: tokio::sync::Mutex<()>,
}

impl ProjectSearch {
    fn begin(&self, id: String) -> Result<Arc<AtomicBool>, String> {
        let token = Arc::new(AtomicBool::new(false));
        let mut active = self.active.lock().map_err(|reason| reason.to_string())?;
        if let Some((_, previous)) = active.replace((id, token.clone())) {
            previous.store(true, Ordering::Relaxed);
        }
        Ok(token)
    }

    fn cancel(&self, id: &str) -> Result<(), String> {
        let active = self.active.lock().map_err(|reason| reason.to_string())?;
        if let Some((_, token)) = active.as_ref().filter(|(current, _)| current == id) {
            token.store(true, Ordering::Relaxed);
        }
        Ok(())
    }

    fn finish(&self, token: &Arc<AtomicBool>) {
        if let Ok(mut active) = self.active.lock() {
            if active
                .as_ref()
                .is_some_and(|(_, current)| Arc::ptr_eq(current, token))
            {
                *active = None;
            }
        }
    }
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(crate) enum SearchEvent {
    Results { matches: Vec<SearchMatch> },
    Finished { summary: SearchSummary },
    Failed { error: String },
}

#[tauri::command]
pub(crate) fn project_search_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, ProjectSearch>,
    id: String,
    directory: String,
    options: SearchOptions,
    events: Channel<SearchEvent>,
) -> Result<(), String> {
    let token = state.begin(id)?;
    tauri::async_runtime::spawn(async move {
        let state = app.state::<ProjectSearch>();
        let _worker = state.search_worker.lock().await;
        if !token.load(Ordering::Relaxed) {
            let stop = token.clone();
            let results = events.clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                scan(&directory, &options, &stop, |matches| {
                    results.send(SearchEvent::Results { matches }).is_ok()
                })
            })
            .await
            .map_err(|error| error.to_string())
            .and_then(|result| result);
            if !token.load(Ordering::Relaxed) {
                let message = match result {
                    Ok(summary) => SearchEvent::Finished { summary },
                    Err(error) => SearchEvent::Failed { error },
                };
                let _ = events.send(message);
            }
        }
        state.finish(&token);
    });
    Ok(())
}

#[tauri::command]
pub(crate) fn project_search_cancel(
    state: tauri::State<'_, ProjectSearch>,
    id: String,
) -> Result<(), String> {
    state.cancel(&id)
}

#[derive(Serialize)]
pub(crate) struct PreviewLine {
    line: usize,
    text: String,
    range: Option<[usize; 2]>,
}

#[derive(Serialize)]
pub(crate) struct SearchPreview {
    lines: Vec<PreviewLine>,
    changed: bool,
}

fn preview(
    directory: &str,
    path: &str,
    line: usize,
    expected: &str,
    options: &SearchOptions,
) -> Result<SearchPreview, String> {
    let (_, target) = resolve(directory, path)?;
    let bytes = read_bytes(&target, options.scope.limits().file_bytes)?;
    let text = utf8_text(&bytes).ok_or("此文件无法显示文本预览。")?;
    let matcher = Matcher::new(options)?;
    let start = line.saturating_sub(9);
    let mut changed = line > 0;
    let lines: Vec<_> = text_lines(text)
        .enumerate()
        .skip(start)
        .take(21)
        .map(|(index, value)| {
            let hit = match &matcher {
                Matcher::Content(regex) => regex.find(value).map(|hit| hit.range()),
                Matcher::Name(..) => None,
            };
            let found = hit.is_some();
            let (text, range) = excerpt(value, hit);
            if index + 1 == line {
                changed = !found || text != expected;
            }
            PreviewLine {
                line: index + 1,
                text,
                range,
            }
        })
        .collect();
    Ok(SearchPreview { lines, changed })
}

#[tauri::command]
pub(crate) async fn project_search_preview(
    directory: String,
    path: String,
    line: usize,
    expected: String,
    options: SearchOptions,
) -> Result<SearchPreview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        preview(&directory, &path, line, &expected, &options)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options(query: &str) -> SearchOptions {
        SearchOptions {
            query: query.into(),
            content: true,
            sensitive: false,
            hidden: false,
            whole_word: false,
            regex: false,
            mask: String::new(),
            scope: SearchScope::Standard,
        }
    }

    #[test]
    fn streams_filtered_unicode_matches_and_detects_changed_preview() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().to_str().unwrap();
        let path = fixture.path().join("中文 文件.py");
        let long_prefix = "🧪".repeat(320);
        std::fs::write(
            &path,
            format!("skip\r\n{long_prefix} Needle\rneeds needlework\n"),
        )
        .unwrap();
        std::fs::write(fixture.path().join("unfiltered.txt"), "needle").unwrap();
        std::fs::write(fixture.path().join(".gitignore"), "ignored.py\n").unwrap();
        std::fs::write(fixture.path().join("ignored.py"), "needle").unwrap();
        let mut request = options("needle");
        request.whole_word = true;
        request.mask = "*.py, *.md".into();
        let mut hits = Vec::new();
        let summary = scan(root, &request, &AtomicBool::new(false), |batch| {
            hits.extend(batch);
            true
        })
        .unwrap();
        assert!(!summary.partial);
        assert_eq!(hits.len(), 1);
        let hit = &hits[0];
        assert_eq!(hit.path, "中文 文件.py");
        assert_eq!(hit.line, 2);
        assert!(hit.text.chars().count() <= SNIPPET_LENGTH);
        let [start, end] = hit.range.unwrap();
        let chars = hit.text.encode_utf16().collect::<Vec<_>>();
        assert_eq!(String::from_utf16(&chars[start..end]).unwrap(), "Needle");
        let initial = preview(root, &hit.path, hit.line, &hit.text, &request).unwrap();
        assert_eq!(initial.lines.len(), 3);
        assert!(!initial.changed);
        std::fs::write(&path, "moved\rname changed").unwrap();
        assert!(
            preview(root, &hit.path, hit.line, &hit.text, &request)
                .unwrap()
                .changed
        );
        assert!(preview(root, "../outside.py", 0, "", &request).is_err());
    }

    #[test]
    fn streams_bounded_batches_and_stops_after_cancellation() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().to_str().unwrap();
        std::fs::write(fixture.path().join("hits.txt"), "needle\n".repeat(500)).unwrap();
        let stopped = AtomicBool::new(false);
        let mut sizes = Vec::new();
        let summary = scan(root, &options("needle"), &stopped, |batch| {
            sizes.push(batch.len());
            true
        })
        .unwrap();
        assert_eq!(sizes[0], 1);
        assert!(sizes.iter().all(|&size| size <= BATCH_SIZE));
        assert_eq!(sizes.iter().sum::<usize>(), RESULT_LIMIT);
        assert!(summary.partial);

        sizes.clear();
        scan(root, &options("needle"), &stopped, |batch| {
            sizes.push(batch.len());
            false
        })
        .unwrap();
        assert_eq!(sizes, [1]);
        assert!(stopped.load(Ordering::Relaxed));
    }

    #[test]
    fn wider_scopes_search_and_preview_larger_files() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().to_str().unwrap();
        for (name, size) in [("medium.txt", 768 * 1024), ("large.txt", 1536 * 1024)] {
            std::fs::write(
                fixture.path().join(name),
                format!("needle\n{}", "x".repeat(size)),
            )
            .unwrap();
        }
        let mut request = options("needle");
        for (scope, skipped) in [
            (SearchScope::Quick, 2),
            (SearchScope::Standard, 1),
            (SearchScope::Deep, 0),
        ] {
            request.scope = scope;
            let mut hits = Vec::new();
            let summary = scan(root, &request, &AtomicBool::new(false), |batch| {
                hits.extend(batch);
                true
            })
            .unwrap();
            assert!(!summary.partial);
            assert_eq!(summary.skipped, skipped);
            assert_eq!(hits.len(), 2 - skipped);
            for hit in hits {
                let result = preview(root, &hit.path, hit.line, &hit.text, &request).unwrap();
                assert!(!result.changed);
            }
        }
    }

    #[test]
    fn rejects_invalid_regex_and_does_not_cancel_a_replacement_request() {
        let mut invalid = options("[");
        invalid.regex = true;
        assert!(Matcher::new(&invalid).is_err());
        assert!(file_masks("[").is_err());

        let state = ProjectSearch::default();
        let old = state.begin("old".into()).unwrap();
        let new = state.begin("new".into()).unwrap();
        state.finish(&old);
        state.cancel("old").unwrap();
        assert!(old.load(Ordering::Relaxed));
        assert!(!new.load(Ordering::Relaxed));
        state.cancel("new").unwrap();
        assert!(new.load(Ordering::Relaxed));
    }
}

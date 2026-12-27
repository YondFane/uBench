use super::Result;
use serde_json::Value;
use std::{
    collections::{HashMap, VecDeque},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
};

// Keep only searchable text in memory. Never duplicate private command output or file patches.
// 内存中仅保留可检索的文本，不复制私有命令输出或文件补丁。
const PROJECTS: usize = 3;
const MAX_BYTES: usize = 16 * 1024 * 1024;
const MAX_ROWS: usize = 16_384;
struct Terms(Box<[Box<str>]>);
impl Terms {
    fn new(row: &Value) -> Self {
        Self(
            [&row["prompt"], &row["answer"]]
                .into_iter()
                .chain(row["additions"].as_array().into_iter().flatten())
                .filter_map(Value::as_str)
                .map(|s| s.to_lowercase().into_boxed_str())
                .collect(),
        )
    }
    fn bytes(&self) -> usize {
        std::mem::size_of_val(&*self.0) + self.0.iter().map(|s| s.len()).sum::<usize>()
    }
    fn matches(&self, needle: &str) -> bool {
        self.0.iter().any(|text| text.contains(needle))
    }
}

#[derive(Default)]
struct Projection {
    revision: String,
    rows: HashMap<String, Terms>,
    bytes: usize,
}

#[derive(Clone, Default)]
pub(super) struct Index(Arc<Mutex<Projection>>);
static RECENT: Mutex<VecDeque<(PathBuf, Index)>> = Mutex::new(VecDeque::new());

fn guard<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub(super) fn project(path: &Path, revision: &str) -> Index {
    let mut recent = guard(&RECENT);
    let index = recent
        .iter()
        .position(|(p, _)| p == path)
        .and_then(|i| recent.remove(i))
        .map(|(_, index)| index)
        .filter(|index| guard(&index.0).revision == revision)
        .unwrap_or_else(|| {
            let index = Index::default();
            guard(&index.0).revision = revision.to_owned();
            index
        });
    recent.push_back((path.to_path_buf(), index.clone()));
    if recent.len() > PROJECTS {
        recent.pop_front();
    }
    index
}

// Immutable turns survive local index edits. An unknown external revision gets a fresh index.
// 本地保存索引时复用未改变的轮次，遇到未知的外部版本则重新建立索引。
pub(super) fn committed(path: &Path, from: &str, to: &str, removed: &[PathBuf]) {
    let recent = guard(&RECENT);
    if let Some((_, index)) = recent.iter().find(|(p, _)| p == path) {
        let mut cache = guard(&index.0);
        if cache.revision != from {
            return;
        }
        for key in removed.iter().filter_map(|p| p.file_stem()?.to_str()) {
            if let Some(terms) = cache.rows.remove(key) {
                cache.bytes -= terms.bytes();
            }
        }
        cache.revision = to.to_string();
    }
}

impl Index {
    #[cfg(test)]
    pub(super) fn stats(&self) -> (usize, usize) {
        let cache = guard(&self.0);
        (cache.rows.len(), cache.bytes)
    }
    pub(super) fn contains(
        &self,
        revision: &str,
        key: &str,
        query: &str,
        read: impl FnOnce() -> Result<Value>,
    ) -> Result<bool> {
        {
            let cache = guard(&self.0);
            if let Some(terms) = cache.rows.get(key) {
                return Ok(terms.matches(query));
            }
        }
        let terms = Terms::new(&read()?);
        let found = terms.matches(query);
        let mut cache = guard(&self.0);
        if cache.revision == revision
            && cache.rows.len() < MAX_ROWS
            && !cache.rows.contains_key(key)
        {
            let bytes = terms.bytes();
            if cache.bytes + bytes <= MAX_BYTES {
                cache.bytes += bytes;
                cache.rows.insert(key.to_owned(), terms);
            }
        }
        Ok(found)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn search_includes_steering_but_excludes_private_logs() {
        let row = Terms::new(
            &json!({"prompt":"Ask","answer":"Done","additions":["补充","Check-IT"],"log":"hidden", "files":[{"patch":"private"}]}),
        );
        for text in ["ask", "done", "补充", "check-it"] {
            assert!(row.matches(text));
        }
        for text in ["hidden", "private", "askdone"] {
            assert!(!row.matches(text));
        }
    }

    #[test]
    fn bounded_projection_never_suppresses_matches_outside_its_budget() {
        let index = Index::default();
        guard(&index.0).bytes = MAX_BYTES - 1;
        assert!(index
            .contains("", "a", "ask", || Ok(json!({"prompt":"Ask"})))
            .unwrap());
        assert!(guard(&index.0).rows.is_empty());
    }
}

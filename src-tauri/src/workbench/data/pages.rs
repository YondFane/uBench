use crate::search_task::{Registry, Task};
static SEARCHES: Registry = Registry::new();
use super::*;
use serde_json::Value;
use std::collections::HashSet;

pub(super) const CORRUPT: &str = "会话详情不完整，未覆盖原记录。";
const MAX_PAGE: usize = 12;

fn ids(raw: &str) -> Result<HashSet<String>> {
    let book: Value = serde_json::from_str(raw).map_err(|_| CORRUPT)?;
    let mut keys = HashSet::new();
    for thread in book["threads"].as_array().ok_or(CORRUPT)? {
        for turn in thread["turns"].as_array().ok_or(CORRUPT)? {
            if turn["archived"] == true {
                keys.insert(super::super::id(turn["id"].as_str().ok_or(CORRUPT)?)?.to_string());
            }
        }
    }
    Ok(keys)
}
fn directory(index: &Path) -> Result<PathBuf> {
    let path = index.with_extension("turns");
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    let meta = path.symlink_metadata().map_err(|e| e.to_string())?;
    if !meta.is_dir() || crate::files::unsafe_copy_entry(&meta) {
        return Err(CORRUPT.into());
    }
    Ok(path)
}
fn read(dir: &Path, key: &str) -> Result<Value> {
    let path = dir.join(format!("{}.json", super::super::id(key)?));
    let meta = path.symlink_metadata().map_err(|_| CORRUPT)?;
    if !meta.is_file() || crate::files::unsafe_copy_entry(&meta) {
        return Err(CORRUPT.into());
    }
    let bytes = crate::files::read_bytes(&path, LIMIT)?;
    let row: Value = serde_json::from_slice(&bytes).map_err(|_| CORRUPT)?;
    if row["id"] != key || row["archived"] == true {
        return Err(CORRUPT.into());
    }
    Ok(row)
}

// Immutable bodies are written before swapping the small revision-checked index.
// 先写不可变的轮次正文，再原子替换经过版本核对的小型索引。
pub(super) fn prepare(
    index: &Path,
    previous: Option<&str>,
    next: &str,
    pages: Vec<Value>,
) -> Result<Vec<PathBuf>> {
    let old = previous.map(ids).transpose()?.unwrap_or_default();
    let keys = ids(next)?;
    if old == keys && pages.is_empty() {
        return Ok(vec![]);
    }
    let dir = directory(index)?;
    let mut fresh: HashSet<_> = keys.difference(&old).cloned().collect();
    for page in pages {
        let key = page["id"].as_str().ok_or(CORRUPT)?;
        if !fresh.remove(key)
            || page["archived"] == true
            || !matches!(
                page["status"].as_str(),
                Some("complete" | "failed" | "stopped")
            )
        {
            return Err(CORRUPT.into());
        }
        let bytes = serde_json::to_vec(&page).map_err(|e| e.to_string())?;
        if bytes.len() > LIMIT {
            return Err(CORRUPT.into());
        }
        let mut file = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
        file.write_all(&bytes)
            .and_then(|_| file.as_file().sync_all())
            .map_err(|e| e.to_string())?;
        file.persist(dir.join(format!("{key}.json")))
            .map_err(|e| e.to_string())?;
    }
    if !fresh.is_empty() {
        return Err(CORRUPT.into());
    }
    Ok(old
        .difference(&keys)
        .map(|k| dir.join(format!("{k}.json")))
        .collect())
}

fn lookup(
    index: &Path,
    keys: Vec<String>,
    query: Option<&str>,
    task: Option<&Task>,
) -> Result<Vec<Value>> {
    let cancelled = || task.is_some_and(Task::cancelled);
    if cancelled() {
        return Ok(vec![]);
    }
    if query.is_none() && keys.len() > MAX_PAGE {
        return Err(CORRUPT.into());
    }
    let book = load(index)?;
    let known = ids(book.data.as_deref().ok_or(CORRUPT)?)?;
    let dir = directory(index)?;
    let search = query.map(|q| (q, search::project(index, &book.revision)));
    let mut rows = vec![];
    for key in keys {
        if cancelled() {
            return Ok(vec![]);
        }
        if !known.contains(&key) {
            return Err(CORRUPT.into());
        }
        if let Some((needle, cache)) = &search {
            if cache.contains(&book.revision, &key, needle, || read(&dir, &key))? {
                rows.push(Value::String(key));
            }
        } else {
            rows.push(read(&dir, &key)?)
        }
    }
    Ok(rows)
}

#[tauri::command]
pub(crate) async fn workbench_thread_page(
    app: tauri::AppHandle,
    directory_path: String,
    keys: Vec<String>,
    query: Option<String>,
    search_id: Option<String>,
    cancel: Option<String>,
) -> Result<Vec<Value>> {
    if let Some(id) = cancel {
        SEARCHES.cancel(&id);
        return Ok(vec![]);
    }
    let task = search_id.map(|id| SEARCHES.start(id)).transpose()?;
    background(move || {
        let index = path_for(&storage(&app)?.join("threads"), &directory_path)?;
        lookup(&index, keys, query.as_deref(), task.as_ref())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn search_reuses_immutable_bodies_but_checks_each_revision_and_project() {
        let tmp = tempfile::tempdir().unwrap();
        let index = tmp.path().join("a.json");
        let other = tmp.path().join("b.json");
        let a = uuid::Uuid::new_v4().to_string();
        let b = uuid::Uuid::new_v4().to_string();
        let keys = vec![a.clone(), b.clone()];
        let raw =
            json!({"threads":[{"turns":[{"id":a,"archived":true},{"id":b,"archived":true}]}]})
                .to_string();
        let revision = fingerprint(raw.as_bytes());
        let write = |idx: &Path, key: &str, prompt: &str| {
            std::fs::write(
                directory(idx).unwrap().join(format!("{key}.json")),
                json!({"id":key,"prompt":prompt}).to_string(),
            )
            .unwrap();
        };
        for file in [&index, &other] {
            std::fs::write(file, &raw).unwrap();
        }
        write(&index, &a, "First");
        write(&index, &b, "Second");
        write(&other, &a, "Third");
        let lookup_all = |q| lookup(&index, keys.clone(), Some(q), None);
        assert_eq!(lookup_all("first").unwrap(), vec![json!(a)]);
        assert!(lookup(&other, vec![a.clone()], Some("first"), None)
            .unwrap()
            .is_empty());
        let old = search::project(&index, &revision);
        let newer = format!("{raw} ");
        let revision2 = fingerprint(newer.as_bytes());
        std::fs::write(&index, &newer).unwrap();
        search::committed(
            &index,
            &revision,
            &revision2,
            &[PathBuf::from(format!("{b}.json"))],
        );
        assert!(old
            .contains(&revision2, &a, "first", || panic!(
                "re-read an immutable turn"
            ))
            .unwrap());
        write(&index, &b, "First");
        assert_eq!(lookup_all("first").unwrap(), vec![json!(a), json!(b)]);
        write(&index, &a, "Third");
        std::fs::write(&index, &raw).unwrap();
        assert_eq!(lookup_all("first").unwrap(), vec![json!(b)]);
        assert!(lookup(
            &index,
            vec![uuid::Uuid::new_v4().to_string()],
            Some("first"),
            None
        )
        .is_err());
        let token = uuid::Uuid::new_v4().to_string();
        let task = SEARCHES.start(token.clone()).unwrap();
        SEARCHES.cancel(&token);
        assert!(lookup(&index, keys, Some("first"), Some(&task))
            .unwrap()
            .is_empty());
    }

    #[test]
    #[ignore = "large local history performance fixture"]
    fn search_ten_thousand_archived_turns() {
        let tmp = tempfile::tempdir().unwrap();
        let index = tmp.path().join("a.json");
        let dir = directory(&index).unwrap();
        let keys = (0..10_000)
            .map(|_| uuid::Uuid::new_v4().to_string())
            .collect::<Vec<_>>();
        let headers=keys.iter().map(|id|json!({"id":id,"archived":true,"prompt":"history review","status":"complete","log":"","answer":"","events":[],"references":[],"files":[]})).collect::<Vec<_>>();
        let raw = json!({"version":2,"threads":[{"turns":headers}]}).to_string();
        std::fs::write(&index, &raw).unwrap();
        let answer = "项目分析".repeat(40);
        let log = "private log ".repeat(64);
        for (i, id) in keys.iter().enumerate() {
            std::fs::write(dir.join(format!("{id}.json")),json!({"id":id,"prompt":"history review","answer":answer,"additions":[format!("第{i}项")],"log":log}).to_string()).unwrap();
        }
        for mode in ["cold", "warm"] {
            let start = std::time::Instant::now();
            let hits = lookup(&index, keys.clone(), Some("第9999项"), None).unwrap();
            assert_eq!(hits, vec![json!(keys[9999])]);
            eprintln!("{mode} elapsed: {:?}", start.elapsed());
        }
        let cache = search::project(&index, &fingerprint(raw.as_bytes()));
        let (rows, bytes) = cache.stats();
        assert_eq!(rows, 10_000);
        eprintln!("rows={rows}, projected text and slices={bytes} bytes");
    }

    #[test]
    fn append_share_and_retire_only_unreferenced_turns() {
        let tmp = tempfile::tempdir().unwrap();
        let index = tmp.path().join("a.json");
        let dir = directory(&index).unwrap();
        let key = uuid::Uuid::new_v4().to_string();
        let body = json!({"id":key,"status":"complete","answer":"sample"});
        let row = json!({"id":key,"archived":true});
        let one = json!({"threads":[{"turns":[row]}]}).to_string();
        let two = json!({"threads":[{"turns":[row]},{"turns":[row]}]}).to_string();
        assert!(prepare(&index, None, &one, vec![]).is_err());
        prepare(&index, None, &one, vec![body.clone()]).unwrap();
        assert_eq!(read(&dir, &key).unwrap(), body);
        assert!(prepare(&index, Some(&one), &two, vec![])
            .unwrap()
            .is_empty());
        assert!(prepare(&index, Some(&two), &one, vec![])
            .unwrap()
            .is_empty());
        assert_eq!(
            prepare(&index, Some(&one), r#"{"threads":[]}"#, vec![])
                .unwrap()
                .len(),
            1
        );
        assert!(read(&dir, "../a").is_err());
    }
}

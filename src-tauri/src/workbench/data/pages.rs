use super::*;
use serde_json::Value;
use std::collections::HashSet;

const CORRUPT: &str = "会话详情不完整，未覆盖原记录。";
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

fn matches_turn(row: &Value, query: &str) -> bool {
    [&row["prompt"], &row["answer"]]
        .into_iter()
        .chain(row["additions"].as_array().into_iter().flatten())
        .filter_map(Value::as_str)
        .any(|text| text.to_lowercase().contains(query))
}

#[tauri::command]
pub(crate) async fn workbench_thread_page(
    app: tauri::AppHandle,
    directory_path: String,
    keys: Vec<String>,
    query: Option<String>,
) -> Result<Vec<Value>> {
    background(move || {
        if query.is_none() && keys.len() > MAX_PAGE {
            return Err(CORRUPT.into());
        }
        let index = path_for(&storage(&app)?.join("threads"), &directory_path)?;
        let book = load(&index)?;
        let known = ids(book.data.as_deref().ok_or(CORRUPT)?)?;
        let dir = directory(&index)?;
        let mut rows = vec![];
        for key in keys {
            if !known.contains(&key) {
                return Err(CORRUPT.into());
            }
            let row = read(&dir, &key)?;
            if let Some(q) = &query {
                if matches_turn(&row, q) {
                    rows.push(Value::String(key))
                }
            } else {
                rows.push(row)
            }
        }
        Ok(rows)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn search_includes_steering_but_excludes_private_logs() {
        let row =
            json!({"prompt":"Ask","answer":"Done","additions":["补充","Check-IT"],"log":"hidden"});
        for text in ["ask", "done", "补充", "check-it"] {
            assert!(matches_turn(&row, text));
        }
        assert!(!matches_turn(&row, "hidden"));
        assert!(!matches_turn(&json!({"answer":"other"}), "check-it"));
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

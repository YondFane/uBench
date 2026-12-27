pub(crate) mod pages;
mod search;
use super::{background, project, storage, Result};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const LIMIT: usize = 12 * 1024 * 1024;
static WRITE: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
pub struct Book {
    revision: String,
    data: Option<String>,
}

fn path_for(folder: &Path, directory: &str) -> Result<PathBuf> {
    let path = project(directory)?;
    let mut key = path.to_str().ok_or("无效的工作区路径。")?.to_owned();
    if cfg!(windows) {
        key.make_ascii_lowercase()
    }
    Ok(folder
        .join("projects")
        .join(format!("{:x}.json", Sha256::digest(key.as_bytes()))))
}

fn fingerprint(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn load(path: &Path) -> Result<Book> {
    let meta = match path.symlink_metadata() {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(Book {
                revision: String::new(),
                data: None,
            })
        }
        Err(error) => return Err(error.to_string()),
        Ok(meta) => meta,
    };
    if !meta.is_file() || crate::files::unsafe_copy_entry(&meta) || meta.len() > LIMIT as u64 {
        return Err("工作台数据文件无效或超过 12 MiB，已保留原文件。".into());
    }
    let bytes = crate::files::read_bytes(path, LIMIT)?;
    let revision = fingerprint(&bytes);
    Ok(Book {
        revision,
        data: Some(String::from_utf8(bytes).map_err(|e| e.to_string())?),
    })
}

fn store(path: &Path, data: &str, revision: &str) -> Result<String> {
    if data.len() > LIMIT
        || !serde_json::from_str::<serde_json::Value>(data)
            .is_ok_and(|v| v["version"] == 1 && v["advice"].is_array())
    {
        return Err("工作台数据无效或超过 12 MiB，未写入。".into());
    }
    replace_with(path, data, revision, |_, _| Ok(()))
}

fn replace_with(
    path: &Path,
    data: &str,
    revision: &str,
    before_replace: impl FnOnce(Option<&str>, &str) -> Result<()>,
) -> Result<String> {
    let _guard = WRITE.lock().map_err(|e| e.to_string())?;
    let current = load(path)?;
    if current.revision != revision {
        return Err("工作台数据已在其他窗口更改，未覆盖。请导出草稿再重新载入。".into());
    }
    let dir = path.parent().ok_or("无效的工作区路径。")?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    file.write_all(data.as_bytes())
        .and_then(|_| file.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    before_replace(current.data.as_deref(), data)?;
    file.persist(path).map_err(|e| e.to_string())?;
    Ok(fingerprint(data.as_bytes()))
}

#[tauri::command]
pub async fn workbench_threads_read(
    app: tauri::AppHandle,
    directory: String,
    known_revision: Option<String>,
) -> Result<Book> {
    background(move || {
        let mut book = load(&path_for(&storage(&app)?.join("threads"), &directory)?)?;
        if known_revision.as_deref() == Some(&book.revision) {
            book.data = None;
        }
        Ok(book)
    })
    .await
}

fn validate_index(data: &str) -> Result<()> {
    if data.len() > LIMIT {
        return Err("会话数据超过 12 MiB，未写入。".into());
    }
    if !serde_json::from_str::<serde_json::Value>(data)
        .is_ok_and(|v| (v["version"] == 1 || v["version"] == 2) && v["threads"].is_array())
    {
        return Err("会话数据格式无效，未写入。".into());
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn workbench_threads_save(
    app: tauri::AppHandle,
    jobs: tauri::State<'_, super::jobs::Jobs>,
    directory: String,
    revision: String,
    data: String,
    pages: Option<Vec<serde_json::Value>>,
) -> Result<String> {
    let jobs = jobs.inner().clone();
    background(move || {
        validate_index(&data)?;
        let folder = storage(&app)?.join("threads");
        let mut removed = Vec::new();
        let index = path_for(&folder, &directory)?;
        let mut retire = Vec::new();
        let result = replace_with(&index, &data, &revision, |previous, next| {
            if let Some(previous) = previous {
                removed = super::runtime::lock_removed(&folder, &jobs, previous, next)?;
            }
            retire = pages::prepare(&index, previous, next, pages.unwrap_or_default())?;
            Ok(())
        })?;
        search::committed(&index, &revision, &result, &retire);
        for path in retire {
            if let Err(e) = std::fs::remove_file(path) {
                eprintln!("Unable to retire thread details: {e}")
            }
        }
        for record in removed {
            record.forget();
        }
        Ok(result)
    })
    .await
}

fn read_advice(folder: &Path, directory: &str) -> Result<Book> {
    let mut book = load(&path_for(&folder.join("advice"), directory)?)?;
    // Copy only previous suggestions on first use. Leave older project archives untouched.
    // 首次仅提取以前的建议，保留原项目存档不变。
    if book.data.is_none() {
        if let Some(data) = load(&path_for(folder, directory)?)?.data {
            let old: serde_json::Value = serde_json::from_str(&data).map_err(|e| e.to_string())?;
            if old["advice"].is_array() {
                book.data =
                    Some(serde_json::json!({"version":1,"advice":old["advice"]}).to_string());
            }
        }
    }
    Ok(book)
}

#[tauri::command]
pub async fn workbench_read(app: tauri::AppHandle, directory: String) -> Result<Book> {
    background(move || read_advice(&storage(&app)?, &directory)).await
}

#[tauri::command]
pub async fn workbench_save(
    app: tauri::AppHandle,
    directory: String,
    revision: String,
    data: String,
) -> Result<String> {
    background(move || {
        store(
            &path_for(&storage(&app)?.join("advice"), &directory)?,
            &data,
            &revision,
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn workbench_export(
    window: tauri::WebviewWindow,
    format: String,
    data: String,
) -> Result<bool> {
    if data.len() > 24 * 1024 * 1024 {
        return Err("导出文件超出 24 MiB 限制。".into());
    }
    let (name, extension) = match format.as_str() {
        "http" => ("ubench-requests.http", "http"),
        "response" => ("ubench-response.txt", "txt"),
        "draft" => ("ubench-drafts.json", "json"),
        _ => return Err("导出格式无效。".into()),
    };
    crate::files::export_text(
        window,
        data,
        name,
        extension,
        "无法导出文件。请检查写入权限和磁盘空间。",
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn thread_index_validation_distinguishes_utf16_errors_from_size_limits() {
        validate_index(r#"{"version":2,"threads":[{"title":"😀"}]}"#).unwrap();
        assert_eq!(
            validate_index(r#"{"version":2,"threads":[{"title":"\ud83d"}]}"#).unwrap_err(),
            "会话数据格式无效，未写入。"
        );
        assert_eq!(
            validate_index(&"x".repeat(LIMIT + 1)).unwrap_err(),
            "会话数据超过 12 MiB，未写入。"
        );
    }

    #[test]
    fn suggestions_migrate_without_overwriting_legacy_records() {
        let area = tempfile::tempdir().unwrap();
        let root = area.path();
        let directory = root.to_str().unwrap();
        let old = path_for(root, directory).unwrap();
        let bytes = r#"{"version":1,"tasks":[{"goal":"private"}],"advice":[{"title":"previous"}]}"#;
        std::fs::create_dir_all(old.parent().unwrap()).unwrap();
        std::fs::write(&old, bytes).unwrap();
        let initial = read_advice(root, directory).unwrap();
        assert_eq!(initial.revision, "");
        let data = initial.data.unwrap();
        assert!(data.contains("previous"));
        assert!(!data.contains("private"));
        let current = path_for(&root.join("advice"), directory).unwrap();
        store(&current, r#"{"version":1,"advice":[{"title":"new"}]}"#, "").unwrap();
        assert!(read_advice(root, directory)
            .unwrap()
            .data
            .unwrap()
            .contains("new"));
        assert_eq!(std::fs::read_to_string(old).unwrap(), bytes);
    }

    #[test]
    fn project_budget_counts_utf8_bytes_and_rejects_overflow_without_replacing_the_book() {
        let area = tempfile::tempdir().unwrap();
        let path = area.path().join("project.json");
        let mut book = String::from(r#"{"version":1,"advice":[{"title":"中文"}]}"#);
        book.push_str(&" ".repeat(LIMIT - book.len() - 1));
        let rev = store(&path, &book, "").unwrap();
        book.push(' ');
        let rev = store(&path, &book, &rev).unwrap();
        book.push(' ');
        assert!(store(&path, &book, &rev).is_err());
        let saved = load(&path).unwrap();
        assert_eq!(saved.revision, rev);
        assert_eq!(saved.data.unwrap(), &book[..LIMIT]);
    }

    #[test]
    fn project_records_are_isolated_and_an_old_session_cannot_clobber_newer_work() {
        let area = tempfile::tempdir().unwrap();
        let second = area.path().join("second");
        std::fs::create_dir(&second).unwrap();
        let a = path_for(area.path(), area.path().to_str().unwrap()).unwrap();
        let b = path_for(area.path(), second.to_str().unwrap()).unwrap();
        assert_ne!(a, b);
        let book = r#"{"version":1,"advice":[]}"#;
        let rev = store(&a, book, "").unwrap();
        assert_eq!(load(&b).unwrap().data, None);
        assert!(store(&a, book, "").is_err());
        assert!(store(&a, "{}", &rev).is_err());
        assert_eq!(load(&a).unwrap().revision, rev);
        let changed = book.replace("[]", "[1]");
        let newer = store(&a, &changed, &rev).unwrap();
        assert_ne!(newer, rev);
        assert!(store(&a, book, &rev).is_err());
        assert_eq!(load(&a).unwrap().data.as_deref(), Some(changed.as_str()));
        std::fs::write(&a, [0xff]).unwrap();
        assert!(load(&a).is_err());
        assert!(store(&a, book, "").is_err());
        assert_eq!(std::fs::read(a).unwrap(), vec![0xff]);
    }
}

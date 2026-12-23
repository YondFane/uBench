pub(crate) mod pages;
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
    store_with(path, data, revision, |_, _| Ok(()))
}

fn store_with(
    path: &Path,
    data: &str,
    revision: &str,
    before_replace: impl FnOnce(Option<&str>, &str) -> Result<()>,
) -> Result<String> {
    if data.len() > LIMIT
        || !serde_json::from_str::<serde_json::Value>(data)
            .is_ok_and(|v| v["version"] == 1 && v["tasks"].is_array() && v["memories"].is_array())
    {
        return Err("工作台数据无效或超过 12 MiB，未写入。".into());
    }
    replace_with(path, data, revision, before_replace)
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
    // Defer destructive Git work until the revision matches and the replacement is durable.
    // 确认版本一致并写好替换文件后，再执行 Git 清理。
    before_replace(current.data.as_deref(), data)?;
    file.persist(path).map_err(|e| e.to_string())?;
    Ok(fingerprint(data.as_bytes()))
}

#[tauri::command]
pub async fn workbench_threads_read(app: tauri::AppHandle, directory: String) -> Result<Book> {
    background(move || load(&path_for(&storage(&app)?.join("threads"), &directory)?)).await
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
        if data.len() > LIMIT
            || !serde_json::from_str::<serde_json::Value>(&data)
                .is_ok_and(|v| (v["version"] == 1 || v["version"] == 2) && v["threads"].is_array())
        {
            return Err("工作台数据无效或超过 12 MiB，未写入。".into());
        }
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

#[tauri::command]
pub async fn workbench_read(app: tauri::AppHandle, directory: String) -> Result<Book> {
    background(move || load(&path_for(&storage(&app)?, &directory)?)).await
}

#[tauri::command]
pub async fn workbench_save(
    app: tauri::AppHandle,
    directory: String,
    revision: String,
    data: String,
) -> Result<String> {
    background(move || store(&path_for(&storage(&app)?, &directory)?, &data, &revision)).await
}

#[tauri::command]
pub(crate) async fn workbench_remove_with_cleanup(
    app: tauri::AppHandle,
    jobs: tauri::State<'_, super::jobs::Jobs>,
    directory: String,
    revision: String,
    data: String,
    cleanup: Vec<String>,
) -> Result<String> {
    let jobs = jobs.inner().clone();
    background(move || {
        let folder = storage(&app)?;
        let path = path_for(&folder, &directory)?;
        let mut removed = Vec::new();
        let revision = store_with(&path, &data, &revision, |previous, next| {
            if let Some(previous) = previous {
                removed = super::runtime::lock_removed(&folder, &jobs, previous, next)?;
            }
            if cleanup.is_empty() {
                return Ok(());
            }
            crate::git::automation::cleanup::remove(
                &folder,
                &directory,
                &jobs,
                previous.unwrap_or_default(),
                next,
                &cleanup,
            )
        })?;
        for record in removed {
            record.forget();
        }
        Ok(revision)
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
        "memory" => ("ubench-memory.md", "md"),
        "handoff" => ("ubench-handoff.md", "md"),
        "draft" => ("ubench-drafts.json", "json"),
        "task" => ("ubench-task.json", "json"),
        "csv" => ("ubench-drag.csv", "csv"),
        "drag" => ("ubench-drag.json", "json"),
        "check" => ("ubench-report.json", "json"),
        "release" => ("ubench-release.md", "md"),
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
    fn task_cleanup_runs_only_after_revision_check_and_can_veto_replacement() {
        let area = tempfile::tempdir().unwrap();
        let path = area.path().join("book.json");
        let book = r#"{"version":1,"tasks":[],"memories":[]}"#;
        let rev = store(&path, book, "").unwrap();
        assert!(store_with(&path, book, "", |_, _| panic!("stale revision")).is_err());
        assert!(store_with(&path, book, &rev, |_, _| Err("blocked".into())).is_err());
        assert_eq!(load(&path).unwrap().revision, rev);
    }
    #[test]
    fn project_budget_counts_utf8_bytes_and_rejects_overflow_without_replacing_the_book() {
        let area = tempfile::tempdir().unwrap();
        let path = area.path().join("project.json");
        let mut book = String::from(r#"{"version":1,"tasks":[{"goal":"中文"}],"memories":[]}"#);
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
        let book = r#"{"version":1,"tasks":[],"memories":[]}"#;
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

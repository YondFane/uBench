use crate::files::{read_bytes, version, TEXT_LIMIT};
use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::UNIX_EPOCH;
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use uuid::Uuid;

#[derive(Default)]
pub struct NotesGuard(AtomicBool);

impl NotesGuard {
    pub fn active(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
}

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NoteFormat {
    Txt,
    Md,
}

impl NoteFormat {
    fn extension(self) -> &'static str {
        match self {
            Self::Txt => "txt",
            Self::Md => "md",
        }
    }

    fn body_path(self, directory: &Path) -> PathBuf {
        directory.join(format!("note.{}", self.extension()))
    }
}

#[derive(Serialize, Deserialize)]
struct Metadata {
    title: String,
    format: NoteFormat,
    pinned: bool,
    #[serde(
        default,
        rename = "notebookId",
        skip_serializing_if = "Option::is_none"
    )]
    notebook_id: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Notebook {
    id: String,
    title: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    id: String,
    #[serde(flatten)]
    metadata: Metadata,
    updated_at: u64,
    excerpt: String,
}

#[derive(Serialize)]
pub struct Note {
    #[serde(flatten)]
    summary: Summary,
    content: String,
    revision: String,
}

#[derive(Serialize)]
pub struct Listing {
    notes: Vec<Summary>,
    notebooks: Vec<Notebook>,
    skipped: usize,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum NoteChange {
    Rename {
        title: String,
    },
    Pin {
        pinned: bool,
    },
    Move {
        #[serde(rename = "notebookId")]
        notebook_id: Option<String>,
    },
    Trash,
    Restore,
    Purge,
}

struct Store(PathBuf);

fn io_error(error: io::Error) -> String {
    error.to_string()
}

fn real_directory(path: &Path, create: bool) -> Result<(), String> {
    if create {
        match fs::create_dir(path) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(io_error(error)),
        }
    }
    if !fs::symlink_metadata(path).map_err(io_error)?.is_dir() {
        return Err("记事本目录无效。".into());
    }
    Ok(())
}

fn require_regular_file(path: &Path) -> Result<(), String> {
    if !fs::symlink_metadata(path).map_err(io_error)?.is_file() {
        return Err("仅支持普通文件。".into());
    }
    Ok(())
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("记事本目录无效。")?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(io_error)?;
    temporary.write_all(bytes).map_err(io_error)?;
    temporary.as_file().sync_all().map_err(io_error)?;
    temporary
        .persist(path)
        .map_err(|error| io_error(error.error))?;
    Ok(())
}

fn checked_text(bytes: &[u8]) -> Result<&str, String> {
    if bytes.len() > TEXT_LIMIT {
        return Err("笔记大小不能超过 2 MB。".into());
    }
    if bytes.contains(&0) {
        return Err("笔记必须是 UTF-8 文本。".into());
    }
    std::str::from_utf8(bytes).map_err(|_| "笔记必须是 UTF-8 文本。".into())
}

fn checked_title(title: &str) -> Result<String, String> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 160 || title.chars().any(char::is_control) {
        return Err("笔记标题需包含 1 至 160 个字符，且不能包含控制字符。".into());
    }
    Ok(title.into())
}

fn notebook_index(notebooks: &[Notebook], id: &str) -> Result<usize, String> {
    notebooks
        .iter()
        .position(|notebook| notebook.id == id)
        .ok_or_else(|| "笔记本不存在。".into())
}

impl Store {
    fn open(app_data: &Path) -> Result<Self, String> {
        fs::create_dir_all(app_data).map_err(io_error)?;
        let root = app_data.join("notes-v1");
        real_directory(&root, true)?;
        for name in ["active", "trash"] {
            real_directory(&root.join(name), true)?;
        }
        Ok(Self(root))
    }

    fn lock(&self) -> Result<File, String> {
        let path = self.0.join(".lock");
        let file = match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                require_regular_file(&path)?;
                OpenOptions::new()
                    .write(true)
                    .open(&path)
                    .map_err(io_error)?
            }
            Err(error) => return Err(io_error(error)),
        };
        file.lock().map_err(io_error)?;
        Ok(file)
    }

    fn notebooks(&self) -> Result<Vec<Notebook>, String> {
        let path = self.0.join("notebooks.json");
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.is_file() => {
                serde_json::from_slice(&read_bytes(&path, TEXT_LIMIT)?)
                    .map_err(|error| error.to_string())
            }
            Ok(_) => Err("仅支持普通文件。".into()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(error) => Err(io_error(error)),
        }
    }

    fn write_notebooks(&self, notebooks: &[Notebook]) -> Result<(), String> {
        let bytes = serde_json::to_vec(notebooks).map_err(|error| error.to_string())?;
        if bytes.len() > TEXT_LIMIT {
            return Err("笔记本列表过大。".into());
        }
        write_atomic(&self.0.join("notebooks.json"), &bytes)
    }

    fn save_notebook(&self, id: Option<&str>, title: &str) -> Result<Notebook, String> {
        let title = checked_title(title)
            .map_err(|_| "笔记本名称需包含 1 至 160 个字符，且不能包含控制字符。")?;
        let mut notebooks = self.notebooks()?;
        let folded = title.to_lowercase();
        if notebooks
            .iter()
            .any(|book| Some(book.id.as_str()) != id && book.title.to_lowercase() == folded)
        {
            return Err("已存在同名笔记本。".into());
        }
        let book = if let Some(id) = id {
            let index = notebook_index(&notebooks, id)?;
            notebooks[index].title = title;
            notebooks[index].clone()
        } else {
            let book = Notebook {
                id: Uuid::new_v4().to_string(),
                title,
            };
            notebooks.push(book.clone());
            book
        };
        self.write_notebooks(&notebooks)?;
        Ok(book)
    }

    fn remove_notebook(&self, id: &str) -> Result<(), String> {
        let mut notebooks = self.notebooks()?;
        let index = notebook_index(&notebooks, id)?;
        notebooks.remove(index);
        self.write_notebooks(&notebooks)
    }

    fn folder(&self, trashed: bool) -> PathBuf {
        self.0.join(if trashed { "trash" } else { "active" })
    }

    fn entry(&self, id: &str, trashed: bool) -> Result<PathBuf, String> {
        if Uuid::parse_str(id).map(|uuid| uuid.to_string()).as_deref() != Ok(id) {
            return Err("笔记编号无效。".into());
        }
        let folder = self.folder(trashed);
        real_directory(&folder, false)?;
        let path = folder.join(id);
        real_directory(&path, false)?;
        Ok(path)
    }

    fn read(&self, id: &str, trashed: bool) -> Result<Note, String> {
        self.read_with_notebooks(id, trashed, &self.notebooks()?)
    }

    fn read_with_notebooks(
        &self,
        id: &str,
        trashed: bool,
        notebooks: &[Notebook],
    ) -> Result<Note, String> {
        let directory = self.entry(id, trashed)?;
        let metadata_path = directory.join("meta.json");
        require_regular_file(&metadata_path)?;
        let mut metadata: Metadata = serde_json::from_slice(&read_bytes(&metadata_path, 4096)?)
            .map_err(|error| error.to_string())?;
        // Removing a notebook atomically makes its notes unfiled, including notes in Trash.
        // 删除笔记本会原子地取消其中笔记的归类，也包括回收站里的笔记。
        if metadata
            .notebook_id
            .as_deref()
            .is_some_and(|id| !notebooks.iter().any(|book| book.id == id))
        {
            metadata.notebook_id = None;
        }
        let path = metadata.format.body_path(&directory);
        require_regular_file(&path)?;
        let bytes = read_bytes(&path, TEXT_LIMIT)?;
        let content = checked_text(&bytes)?;
        let excerpt = content
            .trim_start_matches('\u{feff}')
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .unwrap_or_default()
            .chars()
            .take(120)
            .collect();
        let modified = |path| -> Result<_, String> {
            fs::metadata(path)
                .and_then(|meta| meta.modified())
                .map_err(io_error)
        };
        let updated_at = modified(path)?
            .max(modified(metadata_path)?)
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        Ok(Note {
            summary: Summary {
                id: id.into(),
                metadata,
                updated_at,
                excerpt,
            },
            content: content.into(),
            revision: version(&bytes),
        })
    }

    fn list(&self, trashed: bool, query: &str) -> Result<Listing, String> {
        let folder = self.folder(trashed);
        real_directory(&folder, false)?;
        let needle = query.trim().to_lowercase();
        let mut result = Listing {
            notes: Vec::new(),
            notebooks: self.notebooks()?,
            skipped: 0,
        };
        for entry in fs::read_dir(folder).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            let id = entry.file_name();
            let Some(id) = id.to_str().filter(|id| Uuid::parse_str(id).is_ok()) else {
                continue;
            };
            match self.read_with_notebooks(id, trashed, &result.notebooks) {
                Ok(note) => {
                    if needle.is_empty()
                        || note.summary.metadata.title.to_lowercase().contains(&needle)
                        || note.content.to_lowercase().contains(&needle)
                    {
                        result.notes.push(note.summary);
                    }
                }
                Err(_) => result.skipped += 1,
            }
        }
        result.notes.sort_by(|a, b| {
            b.metadata
                .pinned
                .cmp(&a.metadata.pinned)
                .then_with(|| b.updated_at.cmp(&a.updated_at))
                .then_with(|| a.id.cmp(&b.id))
        });
        Ok(result)
    }

    fn create(
        &self,
        title: &str,
        format: NoteFormat,
        content: &str,
        notebook_id: Option<String>,
    ) -> Result<Note, String> {
        let notebooks = self.notebooks()?;
        if let Some(id) = notebook_id.as_deref() {
            notebook_index(&notebooks, id)?;
        }
        let metadata = Metadata {
            title: checked_title(title)?,
            format,
            pinned: false,
            notebook_id,
        };
        checked_text(content.as_bytes())?;
        let id = Uuid::new_v4().to_string();
        let folder = self.folder(false);
        real_directory(&folder, false)?;
        let staging = tempfile::tempdir_in(&folder).map_err(io_error)?;
        write_atomic(
            &staging.path().join("meta.json"),
            &serde_json::to_vec(&metadata).map_err(|e| e.to_string())?,
        )?;
        write_atomic(&format.body_path(staging.path()), content.as_bytes())?;
        fs::rename(staging.path(), folder.join(&id)).map_err(io_error)?;
        self.read_with_notebooks(&id, false, &notebooks)
    }

    fn save(&self, id: &str, content: &str, expected: &str) -> Result<Note, String> {
        checked_text(content.as_bytes())?;
        let note = self.read(id, false)?;
        if note.revision != expected {
            return Err("CONFLICT:笔记已在其他位置修改。".into());
        }
        if note.content != content {
            let path = note
                .summary
                .metadata
                .format
                .body_path(&self.entry(id, false)?);
            write_atomic(&path, content.as_bytes())?;
        }
        self.read(id, false)
    }

    fn reveal_path(&self, id: &str) -> Result<PathBuf, String> {
        let note = self.read(id, false)?;
        Ok(note
            .summary
            .metadata
            .format
            .body_path(&self.entry(id, false)?))
    }

    fn update(&self, id: &str, change: NoteChange) -> Result<(), String> {
        let trashed = matches!(change, NoteChange::Restore | NoteChange::Purge);
        let directory = self.entry(id, trashed)?;
        match change {
            NoteChange::Purge => fs::remove_dir_all(directory).map_err(io_error),
            NoteChange::Trash | NoteChange::Restore => {
                let target = self.folder(!trashed);
                real_directory(&target, false)?;
                let destination = target.join(id);
                match fs::symlink_metadata(&destination) {
                    Ok(_) => return Err("目标位置已经存在同一笔记。".into()),
                    Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                    Err(error) => return Err(io_error(error)),
                }
                fs::rename(directory, destination).map_err(io_error)
            }
            change => {
                let mut metadata = self.read(id, false)?.summary.metadata;
                match change {
                    NoteChange::Rename { title } => metadata.title = checked_title(&title)?,
                    NoteChange::Pin { pinned } => metadata.pinned = pinned,
                    NoteChange::Move { notebook_id } => {
                        if let Some(id) = notebook_id.as_deref() {
                            notebook_index(&self.notebooks()?, id)?;
                        }
                        metadata.notebook_id = notebook_id;
                    }
                    _ => unreachable!(),
                }
                write_atomic(
                    &directory.join("meta.json"),
                    &serde_json::to_vec(&metadata).map_err(|e| e.to_string())?,
                )
            }
        }
    }

    fn import(&self, path: &Path, notebook_id: Option<String>) -> Result<Note, String> {
        let format = match path
            .extension()
            .and_then(|value| value.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref()
        {
            Some("txt") => NoteFormat::Txt,
            Some("md") => NoteFormat::Md,
            _ => return Err("请选择 .txt 或 .md 文件。".into()),
        };
        let title: String = path
            .file_stem()
            .and_then(|value| value.to_str())
            .ok_or("笔记标题无法读取。")?
            .chars()
            .filter(|value| !value.is_control())
            .take(160)
            .collect();
        let bytes = read_bytes(path, TEXT_LIMIT)?;
        self.create(&title, format, checked_text(&bytes)?, notebook_id)
    }
}

async fn with_store<T: Send + 'static>(
    app: tauri::AppHandle,
    action: impl FnOnce(&Store) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let data = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let store = Store::open(&data)?;
        let _lock = store.lock()?;
        action(&store)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn notes_guard(app: tauri::AppHandle, active: bool) {
    app.state::<NotesGuard>().0.store(active, Ordering::SeqCst);
}

#[tauri::command]
pub fn notes_hide_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn notes_list(
    app: tauri::AppHandle,
    trashed: bool,
    query: String,
) -> Result<Listing, String> {
    with_store(app, move |store| store.list(trashed, &query)).await
}

#[tauri::command]
pub async fn notebook_save(
    app: tauri::AppHandle,
    id: Option<String>,
    title: String,
) -> Result<Notebook, String> {
    with_store(app, move |store| store.save_notebook(id.as_deref(), &title)).await
}

#[tauri::command]
pub async fn notebook_remove(app: tauri::AppHandle, id: String) -> Result<(), String> {
    with_store(app, move |store| store.remove_notebook(&id)).await
}

#[tauri::command]
pub async fn note_read(app: tauri::AppHandle, id: String, trashed: bool) -> Result<Note, String> {
    with_store(app, move |store| store.read(&id, trashed)).await
}

#[tauri::command]
pub async fn note_reveal(app: tauri::AppHandle, id: String) -> Result<(), String> {
    with_store(app.clone(), move |store| {
        let path = store.reveal_path(&id)?;
        app.opener()
            .reveal_item_in_dir(path)
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
pub async fn note_create(
    app: tauri::AppHandle,
    title: String,
    format: NoteFormat,
    content: String,
    notebook_id: Option<String>,
) -> Result<Note, String> {
    with_store(app, move |store| {
        store.create(&title, format, &content, notebook_id)
    })
    .await
}

#[tauri::command]
pub async fn note_save(
    app: tauri::AppHandle,
    id: String,
    content: String,
    expected: String,
) -> Result<Note, String> {
    with_store(app, move |store| store.save(&id, &content, &expected)).await
}

#[tauri::command]
pub async fn note_update(
    app: tauri::AppHandle,
    id: String,
    change: NoteChange,
) -> Result<(), String> {
    with_store(app, move |store| store.update(&id, change)).await
}

#[tauri::command]
pub async fn note_import(
    window: tauri::WebviewWindow,
    title: String,
    notebook_id: Option<String>,
) -> Result<Option<Note>, String> {
    let app = window.app_handle().clone();
    let selection = tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(title)
            .add_filter("TXT / Markdown", &["txt", "md"])
            .blocking_pick_file()
    })
    .await
    .map_err(|error| error.to_string())?;
    let Some(path) = selection else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|error| error.to_string())?;
    with_store(app, move |store| store.import(&path, notebook_id))
        .await
        .map(Some)
}

fn export_name(note: &Note) -> String {
    let title: String = note
        .summary
        .metadata
        .title
        .chars()
        .take(60)
        .map(|value| {
            if "/\\:*?\"<>|".contains(value) {
                '_'
            } else {
                value
            }
        })
        .collect();
    let title = title.trim_matches(['.', ' ']);
    let title = if title.is_empty() {
        note.summary.id.as_str()
    } else {
        title
    };
    let extension = note.summary.metadata.format.extension();
    let stem = title
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ["COM", "LPT"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|digit| {
                matches!(
                    digit,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        });
    if reserved {
        format!("_{title}.{extension}")
    } else if title
        .to_ascii_lowercase()
        .ends_with(&format!(".{extension}"))
    {
        title.to_string()
    } else {
        format!("{title}.{extension}")
    }
}

#[tauri::command]
pub async fn note_export(
    window: tauri::WebviewWindow,
    id: String,
    title: String,
) -> Result<bool, String> {
    let app = window.app_handle().clone();
    let note = with_store(app.clone(), move |store| store.read(&id, false)).await?;
    let name = export_name(&note);
    let extension = note.summary.metadata.format.extension();
    let selection = tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(title)
            .set_file_name(name)
            .add_filter(extension.to_ascii_uppercase(), &[extension])
            .blocking_save_file()
    })
    .await
    .map_err(|error| error.to_string())?;
    let Some(path) = selection else {
        return Ok(false);
    };
    let path = path.into_path().map_err(|error| error.to_string())?;
    with_store(app, move |store| {
        let parent = path
            .parent()
            .ok_or("记事本目录无效。")?
            .canonicalize()
            .map_err(io_error)?;
        if parent.starts_with(store.0.canonicalize().map_err(io_error)?) {
            return Err("请选择记事本数据目录以外的位置。".into());
        }
        write_atomic(&path, note.content.as_bytes())
    })
    .await?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notes_reopen_search_and_restore_with_the_same_identity() {
        let data = tempfile::tempdir().unwrap();
        let store = Store::open(data.path()).unwrap();
        let markdown = store
            .create("发布检查", NoteFormat::Md, "# 验证安装包", None)
            .unwrap();
        let id = &markdown.summary.id;
        let plain = store.create("Commands", NoteFormat::Txt, "", None).unwrap();
        let plain = store
            .save(&plain.summary.id, "pnpm TEST", &plain.revision)
            .unwrap();
        let markdown_path = store.reveal_path(id).unwrap();
        assert!(markdown_path.ends_with("note.md"));
        assert_eq!(fs::read_to_string(markdown_path).unwrap(), markdown.content);
        let plain_path = store.reveal_path(&plain.summary.id).unwrap();
        assert!(plain_path.ends_with("note.txt"));
        assert_eq!(fs::read_to_string(plain_path).unwrap(), "pnpm TEST");
        assert!(store.reveal_path("../active").is_err());
        store.update(id, NoteChange::Pin { pinned: true }).unwrap();
        store
            .update(
                id,
                NoteChange::Rename {
                    title: "新标题".into(),
                },
            )
            .unwrap();

        let reopened = Store::open(data.path()).unwrap();
        assert_eq!(reopened.list(false, "").unwrap().notes[0].id, *id);
        assert_eq!(
            reopened.list(false, "pnpm test").unwrap().notes[0].id,
            plain.summary.id
        );
        assert_eq!(reopened.list(false, "新标题").unwrap().notes[0].id, *id);
        reopened.update(id, NoteChange::Trash).unwrap();
        assert!(reopened.reveal_path(id).is_err());
        assert!(reopened.read(id, false).is_err());
        assert_eq!(reopened.read(id, true).unwrap().content, markdown.content);
        reopened.update(id, NoteChange::Restore).unwrap();
        assert!(reopened.read(id, false).unwrap().summary.metadata.pinned);
        assert!(reopened.update(id, NoteChange::Purge).is_err());
        reopened.update(id, NoteChange::Trash).unwrap();
        reopened.update(id, NoteChange::Purge).unwrap();
        assert!(reopened.list(true, "").unwrap().notes.is_empty());
    }

    #[test]
    fn notebooks_preserve_legacy_notes_and_unfile_notes_when_removed() {
        let data = tempfile::tempdir().unwrap();
        let store = Store::open(data.path()).unwrap();
        let legacy = store
            .create("Existing note", NoteFormat::Txt, "keep me", None)
            .unwrap();
        assert!(store.notebooks().unwrap().is_empty());
        assert!(legacy.summary.metadata.notebook_id.is_none());

        let notebook = store.save_notebook(None, "  Project  ").unwrap();
        assert_eq!(notebook.title, "Project");
        assert!(store.save_notebook(None, "project").is_err());
        assert!(store.save_notebook(None, "  ").is_err());
        let id = notebook.id;
        store
            .update(
                &legacy.summary.id,
                NoteChange::Move {
                    notebook_id: Some(id.clone()),
                },
            )
            .unwrap();
        let added = store
            .create("Checklist", NoteFormat::Md, "# Tasks", Some(id.clone()))
            .unwrap();
        let path = data.path().join("Reference.txt");
        fs::write(&path, "reference").unwrap();
        let imported = store.import(&path, Some(id.clone())).unwrap();
        store
            .update(&imported.summary.id, NoteChange::Trash)
            .unwrap();

        let reopened = Store::open(data.path()).unwrap();
        let renamed = reopened.save_notebook(Some(&id), "新项目").unwrap();
        assert_eq!(renamed.id, id);
        let active = reopened.list(false, "").unwrap();
        assert_eq!(active.notebooks[0].title, "新项目");
        assert_eq!(active.notes.len(), 2);
        assert!(active
            .notes
            .iter()
            .all(|note| note.metadata.notebook_id.as_deref() == Some(id.as_str())));
        assert_eq!(
            reopened
                .read(&imported.summary.id, true)
                .unwrap()
                .summary
                .metadata
                .notebook_id
                .as_deref(),
            Some(id.as_str()),
        );

        reopened.remove_notebook(&id).unwrap();
        reopened
            .update(&imported.summary.id, NoteChange::Restore)
            .unwrap();
        assert!(reopened
            .update(
                &legacy.summary.id,
                NoteChange::Move {
                    notebook_id: Some(id)
                }
            )
            .is_err());
        for note in [legacy, added, imported] {
            let saved = reopened.read(&note.summary.id, false).unwrap();
            assert!(saved.summary.metadata.notebook_id.is_none());
            assert_eq!(saved.content, note.content);
            assert_eq!(saved.revision, note.revision);
        }
    }

    #[test]
    fn concurrent_writers_cannot_overwrite_a_new_revision() {
        let data = tempfile::tempdir().unwrap();
        let store = Store::open(data.path()).unwrap();
        let note = store
            .create("Scratch", NoteFormat::Txt, "base", None)
            .unwrap();
        let attempt = |content| {
            let lock = store.lock().unwrap();
            let result = store.save(&note.summary.id, content, &note.revision);
            drop(lock);
            result
        };
        let (one, two) = std::thread::scope(|scope| {
            let one = scope.spawn(|| attempt("first edit"));
            let two = scope.spawn(|| attempt("second edit"));
            (one.join().unwrap(), two.join().unwrap())
        });
        let (success, failure) = match (one, two) {
            (Ok(note), Err(error)) | (Err(error), Ok(note)) => (note, error),
            _ => panic!("exactly one writer must succeed"),
        };
        assert!(failure.starts_with("CONFLICT:"));
        assert_eq!(
            store.read(&note.summary.id, false).unwrap().content,
            success.content
        );
    }

    #[test]
    fn import_copies_utf8_and_failed_save_keeps_the_previous_content() {
        let data = tempfile::tempdir().unwrap();
        let store = Store::open(data.path()).unwrap();
        let source = data.path().join("课堂.MD");
        let content = "\u{feff}你好\r\nWorld";
        fs::write(&source, content).unwrap();
        let note = store.import(&source, None).unwrap();
        assert_eq!(note.summary.metadata.title, "课堂");
        assert_eq!(note.content, content);
        let copy = store.import(&source, None).unwrap();
        assert_ne!(copy.summary.id, note.summary.id);
        assert_eq!(export_name(&note), "课堂.md");
        assert_eq!(fs::read_to_string(source).unwrap(), content);
        let id = &note.summary.id;
        assert!(store.save(id, "hi\0", &note.revision).is_err());
        assert!(store
            .save(id, &"x".repeat(TEXT_LIMIT + 1), &note.revision)
            .is_err());
        assert!(store.read("../active", false).is_err());
        assert_eq!(store.read(id, false).unwrap().content, content);
        let invalid = data.path().join("invalid.txt");
        fs::write(&invalid, [0xff]).unwrap();
        assert!(store.import(&invalid, None).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn note_entries_and_bodies_cannot_redirect_storage() {
        use std::os::unix::fs::symlink;

        let data = tempfile::tempdir().unwrap();
        let store = Store::open(data.path()).unwrap();
        let note = store
            .create("Scratch", NoteFormat::Txt, "body", None)
            .unwrap();
        let outside = data.path().join("outside.txt");
        fs::write(&outside, "outside").unwrap();
        let body = store
            .entry(&note.summary.id, false)
            .unwrap()
            .join("note.txt");
        fs::remove_file(&body).unwrap();
        symlink(&outside, &body).unwrap();
        assert!(store.reveal_path(&note.summary.id).is_err());
        assert!(store
            .save(&note.summary.id, "new content", &note.revision)
            .is_err());
        assert_eq!(fs::read_to_string(&outside).unwrap(), "outside");
        let elsewhere = Uuid::new_v4().to_string();
        symlink(data.path(), store.folder(false).join(&elsewhere)).unwrap();
        assert!(store.reveal_path(&elsewhere).is_err());
        assert!(store.read(&elsewhere, false).is_err());
    }
}

use crate::project_search::{
    scan, ProjectSearch, SearchMatch, SearchOptions, SearchScope, SearchSummary,
};
use base64::Engine;
use ignore::WalkBuilder;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::Manager;

pub(crate) const TEXT_LIMIT: usize = 2 * 1024 * 1024;
const PREVIEW_LIMIT: usize = 8 * 1024 * 1024;
pub(crate) static WRITES: Mutex<()> = Mutex::new(());
#[derive(Default)]
pub struct EditorGuard(pub AtomicBool);

#[derive(Default)]
pub struct DroppedFiles(Mutex<HashSet<PathBuf>>);

impl DroppedFiles {
    pub fn record(&self, paths: &[PathBuf]) {
        if let Ok(mut dropped) = self.0.lock() {
            dropped.extend(paths.iter().cloned());
        }
    }

    fn check(&self, source: &Path) -> Result<(), String> {
        let dropped = self.0.lock().map_err(|error| error.to_string())?;
        if !source.is_absolute() || !dropped.contains(source) {
            return Err("文件必须通过拖放选取。".into());
        }
        Ok(())
    }
}
#[tauri::command]
pub fn editor_guard(app: tauri::AppHandle, active: bool) {
    app.state::<EditorGuard>().0.store(active, Ordering::SeqCst);
}
#[tauri::command]
pub fn editor_exit(app: tauri::AppHandle) {
    crate::notes::notes_guard(app.clone(), false);
    crate::global_agent_config::agent_config_guard(app.clone(), false);
    app.state::<EditorGuard>().0.store(false, Ordering::SeqCst);
    app.exit(0);
}

#[cfg(target_os = "windows")]
pub fn menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    // Tauri's default Windows menu is rendered as a separate, light Win32 menu bar.
    // uBench exposes its commands in the application UI, so keep that chrome out
    // of the dark workspace instead of showing empty File/Edit/Window/Help menus.
    // uBench 在应用内提供命令，避免在暗色工作区显示空的文件、编辑、窗口和帮助菜单。
    tauri::menu::Menu::new(app)
}

#[cfg(not(target_os = "windows"))]
pub fn menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem};
    let menu = Menu::default(app)?;
    // macOS's predefined Quit invokes terminate: without a cancellable ExitRequested event.
    let quit_label = PredefinedMenuItem::quit(app, None)?.text()?;
    let close_label = PredefinedMenuItem::close_window(app, None)?.text()?;
    for item in menu.items()? {
        if let MenuItemKind::Submenu(submenu) = item {
            for (index, item) in submenu.items()?.into_iter().enumerate() {
                if let MenuItemKind::Predefined(predefined) = item {
                    if predefined.text()? == close_label {
                        submenu.remove(&predefined)?;
                        submenu.insert(
                            &MenuItem::with_id(
                                app,
                                "desktop-window-close",
                                &close_label,
                                true,
                                None::<&str>,
                            )?,
                            index,
                        )?;
                    }
                    if predefined.text()? == quit_label {
                        submenu.remove(&predefined)?;
                        submenu.insert(
                            &MenuItem::with_id(
                                app,
                                "editor-quit",
                                &quit_label,
                                true,
                                if cfg!(target_os = "macos") {
                                    Some("Cmd+Q")
                                } else {
                                    None
                                },
                            )?,
                            index,
                        )?;
                    }
                }
            }
        }
    }
    Ok(menu)
}

pub(crate) fn resolve(directory: &str, relative: &str) -> Result<(PathBuf, PathBuf), String> {
    let root = Path::new(directory)
        .canonicalize()
        .map_err(|error| format!("无法打开项目目录：{error}"))?;
    if !root.is_dir()
        || Path::new(relative)
            .components()
            .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err("文件路径无效。".into());
    }
    let path = root
        .join(relative)
        .canonicalize()
        .map_err(|error| format!("无法打开文件：{error}"))?;
    if !path.starts_with(&root) {
        return Err("链接指向项目目录以外，无法在此打开。".into());
    }
    Ok((root, path))
}
pub(crate) fn read_bytes(path: &Path, limit: usize) -> Result<Vec<u8>, String> {
    let mut file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Err("仅支持普通文件。".into());
    }
    if metadata.len() > limit as u64 {
        return Err("文件过大，请使用外部编辑器打开。".into());
    }
    let mut bytes = Vec::new();
    (&mut file)
        .take((limit + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() > limit {
        return Err("文件过大，请使用外部编辑器打开。".into());
    }
    Ok(bytes)
}

fn mutable_path(directory: &str, path: &str) -> Result<(PathBuf, PathBuf), String> {
    let (root, target) = resolve(directory, path)?;
    if through_link(&root, path)? {
        return Err("链接及链接内的文件不能在此修改。".into());
    }
    Ok((root, target))
}

fn through_link(root: &Path, path: &str) -> Result<bool, String> {
    // Mutations must never follow a link to an unrelated file or directory.
    // 变更文件时不沿符号链接写入其他文件或目录。
    let mut cursor = root.to_path_buf();
    for part in Path::new(path).components() {
        cursor.push(part);
        let meta = std::fs::symlink_metadata(&cursor).map_err(|error| error.to_string())?;
        if meta.file_type().is_symlink() {
            return Ok(true);
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

fn snapshot_bytes(source: &Path, text: Option<String>, expected: &str) -> Result<Vec<u8>, String> {
    if !source.is_file() {
        return Err("仅支持普通文件。".into());
    }
    if let Some(text) = text {
        if text.len() > TEXT_LIMIT || text.contains('\0') {
            return Err("内容超过 2 MB 或包含二进制字符，未保存。".into());
        }
        return Ok(text.into_bytes());
    }
    let bytes = read_bytes(source, PREVIEW_LIMIT)?;
    if version(&bytes) != expected {
        return Err("文件已在磁盘上更新，请重新读取后再复制。".into());
    }
    Ok(bytes)
}

fn write_copy(destination: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = destination.parent().ok_or("无法读取父目录。")?;
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    file.write_all(bytes)
        .and_then(|_| file.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    file.persist_noclobber(destination).map_err(|e| {
        if e.error.kind() == std::io::ErrorKind::AlreadyExists {
            "副本名称已被占用，请选择其他名称。".to_owned()
        } else {
            e.error.to_string()
        }
    })?;
    Ok(())
}
fn duplicate(
    directory: &str,
    path: &str,
    name: &str,
    text: Option<String>,
    expected: &str,
) -> Result<String, String> {
    let _guard = WRITES.lock().map_err(|error| error.to_string())?;
    let (_, source) = mutable_path(directory, path)?;
    if name.trim() != name
        || name.is_empty()
        || name.contains(['/', '\\', ':'])
        || name.chars().any(char::is_control)
        || name.ends_with('.')
        || !matches!(
            Path::new(name).components().next(),
            Some(Component::Normal(_))
        )
    {
        return Err("请输入不含路径分隔符的名称。".into());
    }
    let bytes = snapshot_bytes(&source, text, expected)?;
    write_copy(&source.with_file_name(name), &bytes)?;
    Ok(Path::new(path)
        .with_file_name(name)
        .to_string_lossy()
        .replace('\\', "/"))
}
#[tauri::command]
pub async fn file_save_copy(
    window: tauri::WebviewWindow,
    directory: String,
    path: String,
    name: Option<String>,
    text: Option<String>,
    expected: String,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(name) = name {
            return duplicate(&directory, &path, &name, text, &expected).map(Some);
        }
        let (_, source) = resolve(&directory, &path)?;
        let bytes = snapshot_bytes(&source, text, &expected)?;
        let suggested = source
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or("文件路径无效。")?;
        let Some(destination) = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_file_name(suggested)
            .blocking_save_file()
        else {
            return Ok(None);
        };
        write_copy(
            &destination.into_path().map_err(|_| "文件路径无效。")?,
            &bytes,
        )?;
        Ok(Some(String::new()))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn mutate_file(directory: &str, path: &str, action: &str, name: &str) -> Result<(), String> {
    let _guard = WRITES.lock().map_err(|error| error.to_string())?;
    let (root, target) = mutable_path(directory, path)?;
    if action == "delete" {
        if target == root {
            return Err("不能删除项目根目录。".into());
        }
        // Remove directory contents without following nested symbolic links.
        // 删除目录内容时不跟随其中的符号链接。
        return if target.is_dir() {
            std::fs::remove_dir_all(target)
        } else {
            std::fs::remove_file(target)
        }
        .map_err(|error| format!("删除失败，部分内容可能已删除：{error}"));
    }
    if name.trim().is_empty()
        || name != name.trim()
        || name.contains(['/', '\\', ':'])
        || name == "."
        || name == ".."
    {
        return Err("请输入不含路径分隔符的名称。".into());
    }
    let parent = match action {
        "file" | "directory" if target.is_dir() => target.as_path(),
        "rename" if target != root => target.parent().ok_or("无法读取父目录。")?,
        _ => return Err("文件操作无效。".into()),
    };
    let destination = parent.join(name);
    // An unchanged rename is a no-op, not a collision with itself.
    // 名称未改变的重命名无需操作，不应被判定为与自身冲突。
    if action == "rename" && target.file_name() == Some(std::ffi::OsStr::new(name)) {
        return Ok(());
    }
    if let Ok(existing) = std::fs::symlink_metadata(&destination) {
        let message = match (action, target.is_dir(), existing.is_dir()) {
            ("file", _, true) => "无法新建文件：同名目录已存在。",
            ("file", _, false) => "无法新建文件：同名文件或链接已存在。",
            ("directory", _, true) => "无法新建目录：同名目录已存在。",
            ("directory", _, false) => "无法新建目录：同名文件或链接已存在。",
            ("rename", true, true) => "无法重命名目录：目标目录名称已存在。",
            ("rename", true, false) => "无法重命名目录：目标名称被文件或链接占用。",
            ("rename", false, true) => "无法重命名文件：目标名称被目录占用。",
            _ => "无法重命名文件：目标文件或链接名称已存在。",
        };
        return Err(message.into());
    }
    match action {
        "file" => std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(destination)
            .map(|_| ()),
        "directory" => std::fs::create_dir(destination),
        "rename" => std::fs::rename(target, destination),
        _ => unreachable!(),
    }
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn file_copy(
    directory: String,
    source_directory: String,
    path: String,
    destination: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        copy_between_roots(&source_directory, &path, &directory, &destination)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
fn copy_entry(directory: &str, path: &str, destination: &str) -> Result<(), String> {
    copy_between_roots(directory, path, directory, destination)
}

fn copy_between_roots(
    source_directory: &str,
    path: &str,
    directory: &str,
    destination: &str,
) -> Result<(), String> {
    let _guard = WRITES.lock().map_err(|error| error.to_string())?;
    let (root, source) = resolve(source_directory, path)?;
    let (destination_root, parent) = resolve(directory, destination)?;
    if source == root || !parent.is_dir() || parent.starts_with(&source) {
        return Err("复制目标无效，不能复制到自身或子目录。".into());
    }
    for (base, relative) in [(&root, path), (&destination_root, destination)] {
        let mut cursor = base.clone();
        for part in Path::new(relative).components() {
            cursor.push(part);
            reject_copy_link(&cursor)?;
        }
    }
    let target = parent.join(source.file_name().ok_or("Invalid source name.")?);
    if target.try_exists().map_err(|e| e.to_string())? || std::fs::symlink_metadata(&target).is_ok()
    {
        return Err("无法粘贴：同名文件或目录已存在。".into());
    }
    // Stage the complete tree before creating the destination; reject links before copying bytes.
    // 先暂存完整目录树，再创建目标；复制内容之前拒绝链接。
    let staging = tempfile::Builder::new()
        .prefix(".ubench-editor-copy-")
        .tempdir_in(&parent)
        .map_err(|e| e.to_string())?;
    let staged = staging.path().join("content");
    copy_tree(&source, &staged, 0, &mut 0)?;
    copy_tree(&staged, &target, 0, &mut 0)
}

pub(crate) fn reject_copy_link(path: &Path) -> Result<std::fs::Metadata, String> {
    let metadata = std::fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if unsafe_copy_entry(&metadata) {
        return Err("不支持复制链接或特殊文件。".into());
    }
    Ok(metadata)
}

pub(crate) fn unsafe_copy_entry(metadata: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    metadata.file_type().is_symlink() || !(metadata.is_file() || metadata.is_dir())
}

fn import_dropped_file(directory: &str, source: &Path) -> Result<(), String> {
    let _guard = WRITES.lock().map_err(|error| error.to_string())?;
    let metadata = reject_copy_link(source)?;
    if !metadata.is_file() {
        return Err("仅支持普通文件，不支持目录传输或链接。".into());
    }
    let (root, _) = resolve(directory, "")?;
    let target = root.join(source.file_name().ok_or("文件路径无效。")?);
    let collision = "无法导入：项目根目录已存在同名文件或目录。";
    if std::fs::symlink_metadata(&target).is_ok() {
        return Err(collision.into());
    }
    let mut input = std::fs::File::open(source).map_err(|error| error.to_string())?;
    let mut staged = tempfile::Builder::new()
        .prefix(".ubench-file-import-")
        .tempfile_in(root)
        .map_err(|error| error.to_string())?;
    std::io::copy(&mut input, &mut staged).map_err(|error| error.to_string())?;
    staged
        .as_file()
        .set_permissions(metadata.permissions())
        .map_err(|error| error.to_string())?;
    staged
        .persist_noclobber(target)
        .map(|_| ())
        .map_err(|error| {
            if error.error.kind() == std::io::ErrorKind::AlreadyExists {
                collision.into()
            } else {
                error.to_string()
            }
        })
}

#[tauri::command]
pub async fn file_import_dropped(
    app: tauri::AppHandle,
    directory: String,
    source: PathBuf,
) -> Result<(), String> {
    app.state::<DroppedFiles>().check(&source)?;
    tauri::async_runtime::spawn_blocking(move || import_dropped_file(&directory, &source))
        .await
        .map_err(|error| error.to_string())?
}

fn copy_tree(source: &Path, target: &Path, depth: usize, count: &mut usize) -> Result<(), String> {
    *count += 1;
    if depth > 64 || *count > 100_000 {
        return Err("复制超过层级或条目数量限制。".into());
    }
    let metadata = reject_copy_link(source)?;
    if metadata.is_dir() {
        std::fs::create_dir(target).map_err(|e| e.to_string())?;
        for entry in std::fs::read_dir(source).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            copy_tree(
                &entry.path(),
                &target.join(entry.file_name()),
                depth + 1,
                count,
            )?;
        }
    } else {
        let mut input = std::fs::File::open(source).map_err(|e| e.to_string())?;
        let mut output = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(target)
            .map_err(|e| e.to_string())?;
        std::io::copy(&mut input, &mut output).map_err(|e| e.to_string())?;
    }
    std::fs::set_permissions(target, metadata.permissions()).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn file_mutate(
    directory: String,
    path: String,
    action: String,
    name: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || mutate_file(&directory, &path, &action, &name))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn file_reveal(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    directory: String,
    path: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let directory = window
            .state::<crate::file_windows::FileWindows>()
            .checked_root(window.label(), directory)?;

        use tauri_plugin_opener::OpenerExt;
        // Resolve within the selected root before handing the path to the OS.
        // 交给系统打开之前，先确保路径位于所选根目录内。
        let (_, target) = resolve(&directory, &path)?;
        if target.is_dir() {
            app.opener()
                .open_path(target.to_string_lossy(), None::<&str>)
        } else {
            app.opener().reveal_item_in_dir(target)
        }
        .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}
fn system_document(directory: &str, path: &str) -> Result<PathBuf, String> {
    let (_, target) = resolve(directory, path)?;
    // Check the resolved extension too, so a document link cannot launch a program.
    // 核对实际文件的扩展名，避免通过文档链接启动程序。
    let allowed = |file: &Path| {
        let ext = file
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or_default();
        matches!(
            ext.to_ascii_lowercase().as_str(),
            "md" | "mdown"
                | "markdown"
                | "txt"
                | "log"
                | "pdf"
                | "json"
                | "jpg"
                | "jpeg"
                | "png"
                | "webp"
                | "gif"
                | "csv"
                | "docx"
                | "xlsx"
                | "pptx"
        )
    };
    if !target.is_file() || !allowed(&target) || !allowed(Path::new(path)) {
        return Err("仅支持用系统应用打开文档或图片。".into());
    }
    Ok(target)
}

#[tauri::command]
pub async fn file_open_document(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    directory: String,
    path: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let directory = window
            .state::<crate::file_windows::FileWindows>()
            .checked_root(window.label(), directory)?;

        use tauri_plugin_opener::OpenerExt;
        let target = system_document(&directory, &path)?;
        app.opener()
            .open_path(target.to_string_lossy(), None::<&str>)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn version(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(crate) fn is_finder_metadata(name: &str, is_file: bool) -> bool {
    is_file && name == ".DS_Store"
}

fn walk_builder(path: &Path, hidden: bool, depth: Option<usize>) -> WalkBuilder {
    let mut builder = WalkBuilder::new(path);
    builder
        .hidden(!hidden)
        .git_ignore(true)
        .git_exclude(true)
        .git_global(true)
        .require_git(false)
        .follow_links(false)
        .max_depth(depth)
        .filter_entry(|entry| {
            let name = entry.file_name().to_string_lossy();
            entry.depth() == 0
                || (name != ".git"
                    && !is_finder_metadata(&name, entry.file_type().is_some_and(|t| t.is_file()))
                    && !name.starts_with(".ubench-editor-")
                    && !name.starts_with(".uterm-editor-"))
        });
    builder
}

pub(crate) fn walker(path: &Path, hidden: bool, depth: Option<usize>) -> ignore::Walk {
    walk_builder(path, hidden, depth).build()
}
#[derive(Serialize)]
pub struct Entry {
    path: String,
    name: String,
    directory: bool,
    symlink: bool,
}
#[derive(Serialize)]
pub struct Listing {
    entries: Vec<Entry>,
    partial: bool,
    skipped: usize,
}
fn list(directory: &str, relative: &str, hidden: bool) -> Result<Listing, String> {
    let (root, folder) = resolve(directory, relative)?;
    if !folder.is_dir() {
        return Err("这不是目录。".into());
    }
    let mut result = Listing {
        entries: vec![],
        partial: false,
        skipped: 0,
    };
    let mut builder = walk_builder(&folder, hidden, Some(1));
    let within_dot_directory = hidden
        && Path::new(relative)
            .components()
            .any(|part| part.as_os_str().as_encoded_bytes().starts_with(b"."));
    // Browsing a hidden configuration directory must work even if Git ignores that directory.
    // 即使 Git 忽略隐藏配置目录，文件树也应显示其内容。
    if within_dot_directory {
        builder.standard_filters(false);
    }
    let dot_entries = (hidden && !within_dot_directory)
        .then(|| {
            walk_builder(&folder, true, Some(1))
                .standard_filters(false)
                .build()
                .skip(1)
                .filter(|item| {
                    item.as_ref()
                        .is_ok_and(|entry| entry.file_name().as_encoded_bytes().starts_with(b"."))
                })
        })
        .into_iter()
        .flatten();
    let mut seen = HashSet::new();
    for item in dot_entries.chain(builder.build().skip(1)) {
        let item = match item {
            Ok(item) => item,
            Err(_) => {
                result.skipped += 1;
                continue;
            }
        };
        let Some(kind) = item.file_type() else {
            result.skipped += 1;
            continue;
        };
        if !kind.is_dir() && !kind.is_file() && !kind.is_symlink() {
            continue;
        }
        let Some(name) = item.file_name().to_str() else {
            result.skipped += 1;
            continue;
        };
        if !seen.insert(name.to_owned()) {
            continue;
        }
        // Keep lexical paths through in-root symlinks so the tree remains navigable.
        let path = if relative.is_empty() {
            name.to_owned()
        } else {
            format!("{relative}/{name}")
        };
        let is_directory = kind.is_dir()
            || (kind.is_symlink()
                && resolve(root.to_str().ok_or("目录名称无效。")?, &path)
                    .is_ok_and(|(_, target)| target.is_dir()));
        result.entries.push(Entry {
            path,
            name: name.into(),
            directory: is_directory,
            symlink: kind.is_symlink(),
        });
        if result.entries.len() >= 2000 {
            result.partial = true;
            break;
        }
    }
    result.entries.sort_by_cached_key(|entry| {
        (
            !entry.directory,
            entry.name.to_lowercase(),
            entry.name.clone(),
        )
    });
    Ok(result)
}
#[derive(Serialize)]
pub struct Document {
    kind: String,
    text: String,
    version: String,
    line_ending: String,
    bom: bool,
    readonly: bool,
    pub(crate) notice: Option<String>,
}

#[derive(Serialize)]
pub struct DroppedDocument {
    path: String,
    external: bool,
    data: Document,
}

fn open_dropped_file(directory: &str, source: &Path) -> Result<DroppedDocument, String> {
    if !reject_copy_link(source)?.is_file() {
        return Err("仅支持普通文件，不支持目录传输或链接。".into());
    }
    let (root, _) = resolve(directory, "")?;
    let canonical = source.canonicalize().map_err(|error| error.to_string())?;
    if let Ok(relative) = canonical.strip_prefix(root) {
        let path = relative
            .to_str()
            .ok_or("文件路径无效。")?
            .replace(std::path::MAIN_SEPARATOR, "/");
        let data = read(directory, &path)?;
        return Ok(DroppedDocument {
            path,
            external: false,
            data,
        });
    }
    let data = document_from_bytes(read_bytes(&canonical, PREVIEW_LIMIT)?, true)?;
    let path = source.to_str().ok_or("文件路径无效。")?.to_owned();
    Ok(DroppedDocument {
        path,
        external: true,
        data,
    })
}

#[tauri::command]
pub async fn file_open_dropped(
    app: tauri::AppHandle,
    directory: String,
    source: PathBuf,
) -> Result<DroppedDocument, String> {
    app.state::<DroppedFiles>().check(&source)?;
    tauri::async_runtime::spawn_blocking(move || open_dropped_file(&directory, &source))
        .await
        .map_err(|error| error.to_string())?
}
fn image_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else {
        None
    }
}
fn is_pdf(bytes: &[u8]) -> bool {
    bytes.starts_with(b"%PDF-")
}
fn read(directory: &str, relative: &str) -> Result<Document, String> {
    let (root, path) = resolve(directory, relative)?;
    if !path.is_file() {
        return Err("仅支持普通文件。".into());
    }
    let bytes = read_bytes(&path, PREVIEW_LIMIT)?;
    let readonly = through_link(&root, relative)?
        || std::fs::metadata(path)
            .map_err(|error| error.to_string())?
            .permissions()
            .readonly();
    document_from_bytes(bytes, readonly)
}
pub(crate) fn document_from_bytes(bytes: Vec<u8>, readonly: bool) -> Result<Document, String> {
    let digest = version(&bytes);
    if let Some(kind) = image_type(&bytes) {
        return Ok(Document {
            kind: "image".into(),
            text: format!(
                "data:{kind};base64,{}",
                base64::engine::general_purpose::STANDARD.encode(bytes)
            ),
            version: digest,
            line_ending: "\n".into(),
            bom: false,
            readonly: true,
            notice: None,
        });
    }
    if is_pdf(&bytes) {
        return Ok(Document {
            kind: "pdf".into(),
            text: format!(
                "data:application/pdf;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(bytes)
            ),
            version: digest,
            line_ending: "\n".into(),
            bom: false,
            readonly: true,
            notice: None,
        });
    }
    if bytes.len() > TEXT_LIMIT {
        return Err("文本超过 2 MB，请使用外部编辑器打开。".into());
    }
    if bytes.contains(&0) {
        return Err("这是二进制文件，无法作为文本编辑。".into());
    }
    let bom = bytes.starts_with(b"\xef\xbb\xbf");
    let text = std::str::from_utf8(if bom { &bytes[3..] } else { &bytes })
        .map_err(|_| "文件不是 UTF-8 文本，无法在此编辑。")?
        .to_owned();
    let crlf = text.matches("\r\n").count();
    let cr = text.matches('\r').count();
    let lf = text.matches('\n').count();
    let mixed = (crlf > 0 && (cr != crlf || lf != crlf)) || (crlf == 0 && cr > 0 && lf > 0);
    let line_ending = if crlf > 0 {
        "\r\n"
    } else if cr > 0 {
        "\r"
    } else {
        "\n"
    }
    .into();
    let readonly = readonly || mixed;
    Ok(Document {
        kind: "text".into(),
        text,
        version: digest,
        line_ending,
        bom,
        readonly,
        notice: mixed.then(|| "文件包含混合换行符，当前以只读方式打开。".into()),
    })
}
pub(crate) fn save(
    directory: &str,
    relative: &str,
    text: &str,
    expected: &str,
    force: bool,
) -> Result<String, String> {
    let _guard = WRITES.lock().map_err(|error| error.to_string())?;
    let (_, path) = mutable_path(directory, relative)?;
    if !path.is_file() {
        return Err("仅支持保存普通文件。".into());
    }
    let previous = read_bytes(&path, TEXT_LIMIT)?;
    if version(&previous) != expected && !force {
        return Err("CONFLICT:文件已被其他程序修改。请重新读取，或确认覆盖磁盘版本。".into());
    }
    if text.len() > TEXT_LIMIT || text.contains('\0') {
        return Err("内容超过 2 MB 或包含二进制字符，未保存。".into());
    }
    let permissions = std::fs::metadata(&path)
        .map_err(|error| error.to_string())?
        .permissions();
    if permissions.readonly() {
        return Err("文件是只读的，未保存。".into());
    }
    let mut temporary = tempfile::Builder::new()
        .prefix(".ubench-editor-")
        .tempfile_in(path.parent().ok_or("文件路径无效。")?)
        .map_err(|error| error.to_string())?;
    temporary
        .write_all(text.as_bytes())
        .map_err(|error| error.to_string())?;
    temporary
        .as_file()
        .set_permissions(permissions)
        .map_err(|error| error.to_string())?;
    temporary
        .as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    if mutable_path(directory, relative)?.1 != path || read_bytes(&path, TEXT_LIMIT)? != previous {
        return Err("CONFLICT:保存期间文件发生变化，请重新读取。".into());
    }
    temporary
        .persist(&path)
        .map_err(|error| format!("保存失败，原文件已保留：{}", error.error))?;
    Ok(version(text.as_bytes()))
}
#[derive(Serialize)]
pub struct Search {
    matches: Vec<SearchMatch>,
    #[serde(flatten)]
    summary: SearchSummary,
}

fn search(
    directory: &str,
    query: &str,
    content: bool,
    sensitive: bool,
    hidden: bool,
) -> Result<Search, String> {
    let options = SearchOptions {
        query: query.into(),
        content,
        sensitive,
        hidden,
        whole_word: false,
        regex: false,
        mask: String::new(),
        scope: SearchScope::Quick,
    };
    let mut matches = Vec::new();
    let summary = scan(directory, &options, &AtomicBool::new(false), |batch| {
        matches.extend(batch);
        true
    })?;
    if !content {
        matches.sort_by(|a, b| {
            a.path
                .len()
                .cmp(&b.path.len())
                .then_with(|| a.path.cmp(&b.path))
        });
    }
    Ok(Search { matches, summary })
}

#[tauri::command]
pub async fn files_list(directory: String, path: String, hidden: bool) -> Result<Listing, String> {
    tauri::async_runtime::spawn_blocking(move || list(&directory, &path, hidden))
        .await
        .map_err(|error| error.to_string())?
}
#[tauri::command]
pub async fn file_read(
    window: tauri::WebviewWindow,
    directory: String,
    path: String,
) -> Result<Document, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let directory = window
            .state::<crate::file_windows::FileWindows>()
            .checked_root(window.label(), directory)?;
        read(&directory, &path)
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
pub async fn file_save(
    directory: String,
    path: String,
    text: String,
    expected: String,
    force: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || save(&directory, &path, &text, &expected, force))
        .await
        .map_err(|error| error.to_string())?
}
#[tauri::command]
pub async fn files_search(
    state: tauri::State<'_, ProjectSearch>,
    directory: String,
    query: String,
    content: bool,
    sensitive: bool,
    hidden: bool,
) -> Result<Search, String> {
    let _worker = state.search_worker.lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        search(&directory, &query, content, sensitive, hidden)
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) async fn export_text(
    window: tauri::WebviewWindow,
    data: String,
    name: &str,
    extension: &str,
    failure: &'static str,
) -> Result<bool, String> {
    use anyhow::{Context, Result};
    use tauri_plugin_dialog::DialogExt;
    let name = name.to_owned();
    let extension = extension.to_owned();
    tauri::async_runtime::spawn_blocking(move || -> Result<bool> {
        let selected = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_file_name(name)
            .add_filter(extension.to_uppercase(), &[extension.as_str()])
            .blocking_save_file();
        let Some(selected) = selected else {
            return Ok(false);
        };
        let path = selected.into_path().map_err(|_| anyhow::anyhow!(failure))?;
        let mut temporary = tempfile::NamedTempFile::new_in(path.parent().context(failure)?)?;
        temporary.write_all(data.as_bytes())?;
        temporary.as_file().sync_all()?;
        temporary
            .persist(path)
            .map_err(|_| anyhow::anyhow!(failure))?;
        Ok(true)
    })
    .await
    .map_err(|_| failure)?
    .map_err(|_| failure.into())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn editor_copies_include_drafts_and_reject_overwrites_or_stale_previews() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        std::fs::create_dir(dir.path().join("dir")).unwrap();
        let relative = "dir/one.txt";
        let source = dir.path().join(relative);
        std::fs::write(&source, "saved").unwrap();
        let draft = "\u{feff}draft\r\n";
        assert_eq!(
            duplicate(root, relative, "copy.txt", Some(draft.into()), "").unwrap(),
            "dir/copy.txt"
        );
        assert_eq!(std::fs::read_to_string(&source).unwrap(), "saved");
        assert_eq!(
            std::fs::read_to_string(dir.path().join("dir/copy.txt")).unwrap(),
            draft
        );
        for name in [
            "", ".", "..", "../two", "C:file", "a/b", "a\\b", "copy.txt", "one.txt",
        ] {
            assert!(duplicate(root, relative, name, Some(draft.into()), "").is_err());
        }
        assert!(duplicate(root, relative, "preview.png", None, "changed").is_err());
        duplicate(root, relative, "disk.txt", None, &version(b"saved")).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.path().join("dir/disk.txt")).unwrap(),
            "saved"
        );
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("dir", dir.path().join("other")).unwrap();
            assert!(duplicate(root, "other/one.txt", "two.txt", Some(draft.into()), "").is_err());
        }
    }

    #[test]
    fn dropped_files_open_in_scope_and_import_at_the_root_without_overwrite() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().join("project");
        let nested = root.join("nested");
        std::fs::create_dir_all(&nested).unwrap();
        let text = nested.join("notes.txt");
        let image = fixture.path().join("示例 image.png");
        std::fs::write(&text, "notes").unwrap();
        std::fs::write(&image, b"\x89PNG\r\n\x1a\npreview").unwrap();
        let directory = root.to_str().unwrap();
        let dropped = DroppedFiles::default();
        assert!(dropped.check(&image).is_err());
        dropped.record(&[text.clone(), image.clone()]);
        assert!(dropped.check(&image).is_ok());
        assert!(dropped.check(&fixture.path().join("other.png")).is_err());
        let project_file = open_dropped_file(directory, &text).unwrap();
        assert_eq!(project_file.path, "nested/notes.txt");
        assert!(!project_file.external && !project_file.data.readonly);
        let preview = open_dropped_file(directory, &image).unwrap();
        assert_eq!(preview.path, image.to_str().unwrap());
        assert!(preview.external && preview.data.readonly);
        assert_eq!(preview.data.kind, "image");

        import_dropped_file(directory, &image).unwrap();
        let copy = root.join(image.file_name().unwrap());
        assert_eq!(
            std::fs::read(&copy).unwrap(),
            std::fs::read(&image).unwrap()
        );
        std::fs::write(&image, "new content").unwrap();
        assert!(import_dropped_file(directory, &image).is_err());
        assert_ne!(
            std::fs::read(&copy).unwrap(),
            std::fs::read(&image).unwrap()
        );
        assert!(import_dropped_file(directory, &nested).is_err());
        assert!(open_dropped_file(directory, &nested).is_err());
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 2);
        #[cfg(unix)]
        {
            let link = fixture.path().join("link.png");
            std::os::unix::fs::symlink(&image, &link).unwrap();
            assert!(import_dropped_file(directory, &link).is_err());
            assert!(open_dropped_file(directory, &link).is_err());
        }
    }

    #[test]
    fn listing_keeps_directories_first_and_case_insensitive_unicode_order() {
        let fixture = tempfile::tempdir().unwrap();
        for name in ["Zoo", "aFolder"] {
            std::fs::create_dir(fixture.path().join(name)).unwrap();
        }
        for name in ["中文.txt", "zeta.txt", "Äther.txt", "BETA.txt", "alpha.txt"] {
            std::fs::write(fixture.path().join(name), "").unwrap();
        }
        let listing = list(fixture.path().to_str().unwrap(), "", false).unwrap();
        assert_eq!(
            listing
                .entries
                .iter()
                .map(|entry| entry.name.as_str())
                .collect::<Vec<_>>(),
            [
                "aFolder",
                "Zoo",
                "alpha.txt",
                "BETA.txt",
                "zeta.txt",
                "Äther.txt",
                "中文.txt"
            ]
        );
        assert!(!listing.partial);
        assert_eq!(listing.skipped, 0);
    }

    #[test]
    fn search_preserves_unicode_case_matching_and_quick_open_terms() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().to_str().unwrap();
        std::fs::write(
            fixture.path().join("Äpfel 中文.txt"),
            "first\nÄPFEL 中文\r\nlast\rapfel",
        )
        .unwrap();
        let found = search(root, "äpfel", true, false, false).unwrap();
        assert_eq!(found.matches.len(), 1);
        assert_eq!(found.matches[0].line, 2);
        assert_eq!(found.matches[0].text, "ÄPFEL 中文");
        assert!(search(root, "äpfel", true, true, false)
            .unwrap()
            .matches
            .is_empty());
        assert_eq!(
            search(root, "ÄPFEL", true, true, false).unwrap().matches[0].line,
            2
        );
        assert_eq!(
            search(root, "apfel", true, true, false).unwrap().matches[0].line,
            4
        );
        let quick = search(root, "中文 äpfel", false, false, false).unwrap();
        assert_eq!(quick.matches.len(), 1);
        assert_eq!(quick.matches[0].path, "Äpfel 中文.txt");
        assert_eq!(quick.matches[0].line, 0);
        assert!(search(root, "äpfel", false, true, false)
            .unwrap()
            .matches
            .is_empty());
    }

    #[test]
    fn copies_files_and_directories_without_overwrite_or_escape() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path();
        std::fs::create_dir_all(root.join("source/empty")).unwrap();
        std::fs::create_dir(root.join("destination")).unwrap();
        std::fs::write(root.join("source/data.bin"), [0, 255, 10]).unwrap();
        let directory = root.to_str().unwrap();
        copy_entry(directory, "source", "destination").unwrap();
        assert_eq!(
            std::fs::read(root.join("destination/source/data.bin")).unwrap(),
            [0, 255, 10]
        );
        assert!(root.join("destination/source/empty").is_dir());
        copy_entry(directory, "source/data.bin", "").unwrap();
        assert!(copy_entry(directory, "source/data.bin", "").is_err());
        assert!(copy_entry(directory, "source", "source/empty").is_err());
        assert!(copy_entry(directory, "", "destination").is_err());
        assert!(copy_entry(directory, "../outside", "destination").is_err());
        assert!(copy_entry(directory, "source", "../").is_err());
        assert_eq!(
            std::fs::read(root.join("source/data.bin")).unwrap(),
            [0, 255, 10]
        );
    }
    #[test]
    fn copies_between_project_roots_and_revalidates_source() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let ar = a.path().to_str().unwrap();
        let br = b.path().to_str().unwrap();
        std::fs::create_dir_all(a.path().join("folder/empty")).unwrap();
        std::fs::write(a.path().join("folder/data.bin"), [0, 255]).unwrap();
        copy_between_roots(ar, "folder", br, "").unwrap();
        assert_eq!(
            std::fs::read(b.path().join("folder/data.bin")).unwrap(),
            [0, 255]
        );
        assert!(b.path().join("folder/empty").is_dir());
        assert!(copy_between_roots(ar, "folder", br, "").is_err());
        assert!(copy_between_roots(ar, "../escape", br, "").is_err());
        assert!(copy_between_roots(ar, "folder", br, "../escape").is_err());
        assert!(copy_between_roots(
            ar,
            "folder",
            a.path().join("folder/empty").to_str().unwrap(),
            ""
        )
        .is_err());
        std::fs::remove_file(a.path().join("folder/data.bin")).unwrap();
        assert!(copy_between_roots(ar, "folder/data.bin", br, "").is_err());
        assert_eq!(
            std::fs::read(b.path().join("folder/data.bin")).unwrap(),
            [0, 255]
        );
    }
    #[test]
    fn file_management_rejects_root_traversal_and_overwrite() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().to_str().unwrap();
        mutate_file(root, "", "directory", "folder").unwrap();
        mutate_file(root, "folder", "file", "中文.txt").unwrap();
        assert!(mutate_file(root, "folder", "file", "中文.txt").is_err());
        assert!(mutate_file(root, "", "delete", "").is_err());
        assert!(mutate_file(root, "", "file", "../escape").is_err());
        assert!(mutate_file(root, "../", "file", "escape").is_err());
        mutate_file(root, "folder/中文.txt", "rename", "renamed.txt").unwrap();
        assert!(!fixture.path().join("folder/中文.txt").exists());
        mutate_file(root, "folder/renamed.txt", "delete", "").unwrap();
        mutate_file(root, "folder", "delete", "").unwrap();
        assert!(!fixture.path().join("folder").exists());
    }
    #[test]
    fn recursive_delete_removes_hidden_nested_contents_and_preserves_other_files() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().to_str().unwrap();
        std::fs::create_dir_all(fixture.path().join("folder/子目录/empty")).unwrap();
        std::fs::write(fixture.path().join("folder/子目录/data.bin"), [0, 255]).unwrap();
        std::fs::write(fixture.path().join("folder/.hidden"), "hidden").unwrap();
        std::fs::write(fixture.path().join("keep.txt"), "keep").unwrap();
        for path in ["", ".", "..", "folder/..", "/"] {
            assert!(mutate_file(root, path, "delete", "").is_err());
        }
        mutate_file(root, "folder", "delete", "").unwrap();
        assert!(!fixture.path().join("folder").exists());
        assert_eq!(
            std::fs::read(fixture.path().join("keep.txt")).unwrap(),
            b"keep"
        );
        assert!(mutate_file(root, "folder", "delete", "").is_err());
    }
    #[cfg(unix)]
    #[test]
    fn recursive_delete_unlinks_nested_links_without_deleting_their_targets() {
        use std::os::unix::fs::symlink;
        let fixture = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let root = fixture.path().to_str().unwrap();
        std::fs::create_dir(fixture.path().join("folder")).unwrap();
        std::fs::write(outside.path().join("keep.txt"), "outside").unwrap();
        std::fs::write(fixture.path().join("keep.txt"), "inside").unwrap();
        symlink(outside.path(), fixture.path().join("folder/outside")).unwrap();
        symlink(fixture.path(), fixture.path().join("folder/cycle")).unwrap();
        symlink(
            outside.path().join("missing"),
            fixture.path().join("folder/broken"),
        )
        .unwrap();
        symlink(fixture.path().join("keep.txt"), fixture.path().join("link")).unwrap();
        assert!(mutate_file(root, "link", "delete", "").is_err());
        assert!(mutate_file(root, "folder/outside/keep.txt", "delete", "").is_err());
        mutate_file(root, "folder", "delete", "").unwrap();
        assert!(!fixture.path().join("folder").exists());
        assert_eq!(
            std::fs::read(outside.path().join("keep.txt")).unwrap(),
            b"outside"
        );
        assert_eq!(
            std::fs::read(fixture.path().join("keep.txt")).unwrap(),
            b"inside"
        );
    }
    #[test]
    fn mutation_conflicts_distinguish_operations_and_allow_unchanged_names() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        mutate_file(root, "", "file", "a").unwrap();
        mutate_file(root, "", "directory", "b").unwrap();
        for action in ["file", "directory"] {
            let file_conflict = mutate_file(root, "", action, "a").unwrap_err();
            let folder_conflict = mutate_file(root, "", action, "b").unwrap_err();
            assert_ne!(file_conflict, folder_conflict);
        }
        assert_ne!(
            mutate_file(root, "a", "rename", "b").unwrap_err(),
            mutate_file(root, "b", "rename", "a").unwrap_err()
        );
        mutate_file(root, "a", "rename", "a").unwrap();
        mutate_file(root, "b", "rename", "b").unwrap();
        assert!(dir.path().join("a").is_file());
        assert!(dir.path().join("b").is_dir());
    }
    #[test]
    #[cfg(unix)]
    fn links_and_retargeted_parents_do_not_accept_saves() {
        use std::os::unix::fs::symlink;
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().to_str().unwrap();
        for folder in ["a", "b"] {
            std::fs::create_dir(temp.path().join(folder)).unwrap();
            std::fs::write(temp.path().join(folder).join("note"), "same").unwrap();
        }
        for (name, suffix) in [("alias", "/note"), ("parent", "")] {
            let file = if suffix.is_empty() {
                "parent/note"
            } else {
                "alias"
            };
            symlink(format!("a{suffix}"), temp.path().join(name)).unwrap();
            let doc = read(dir, file).unwrap();
            assert!(doc.readonly);
            symlink(format!("b{suffix}"), temp.path().join("next")).unwrap();
            std::fs::rename(temp.path().join("next"), temp.path().join(name)).unwrap();
            for force in [false, true] {
                assert!(save(dir, file, "edited", &doc.version, force).is_err());
            }
            assert_eq!(
                std::fs::read_to_string(temp.path().join("b/note")).unwrap(),
                "same"
            );
        }
    }

    #[test]
    fn save_preserves_bytes_permissions_and_rejects_external_changes() {
        let dir = tempfile::tempdir().expect("fixture");
        let root = dir.path().to_str().expect("path");
        let path = dir.path().join("中文 file.txt");
        std::fs::write(&path, "\u{feff}first\r\nsecond\r\n").expect("fixture");
        let opened = read(root, "中文 file.txt").expect("read");
        assert!(opened.bom);
        assert_eq!(opened.line_ending, "\r\n");
        assert_eq!(opened.text, "first\r\nsecond\r\n");
        let saved = save(
            root,
            "中文 file.txt",
            "\u{feff}edited\r\n",
            &opened.version,
            false,
        )
        .expect("save");
        assert_eq!(
            std::fs::read(&path).expect("bytes"),
            "\u{feff}edited\r\n".as_bytes()
        );
        std::fs::write(&path, "outside").expect("external edit");
        assert!(save(root, "中文 file.txt", "overwrite", &saved, false)
            .expect_err("conflict")
            .starts_with("CONFLICT:"));
        assert_eq!(
            std::fs::read_to_string(&path).expect("preserved"),
            "outside"
        );
        save(root, "中文 file.txt", "confirmed", &saved, true).expect("explicit overwrite");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).expect("mode");
            let opened = read(root, "中文 file.txt").expect("read");
            save(root, "中文 file.txt", "executable", &opened.version, false).expect("save");
            assert_eq!(
                std::fs::metadata(&path)
                    .expect("metadata")
                    .permissions()
                    .mode()
                    & 0o777,
                0o755
            );
        }
    }
    #[test]
    fn search_obeys_ignores_and_returns_unicode_line_numbers() {
        let dir = tempfile::tempdir().expect("fixture");
        let root = dir.path().to_str().expect("path");
        std::fs::write(dir.path().join(".gitignore"), "ignored/\n").expect("ignore");
        std::fs::create_dir(dir.path().join("ignored")).expect("folder");
        std::fs::write(dir.path().join("ignored/file.txt"), "针").expect("file");
        std::fs::write(dir.path().join("visible.txt"), "first\n针 and NEEDLE\n").expect("file");
        std::fs::write(dir.path().join(".hidden"), "针").expect("hidden");
        let found = search(root, "针", true, false, false).expect("search");
        assert_eq!(found.matches.len(), 1);
        assert_eq!(found.matches[0].line, 2);
        assert_eq!(
            search(root, "needle", true, false, false)
                .expect("search")
                .matches
                .len(),
            1
        );
        assert!(search(root, "needle", true, true, false)
            .expect("search")
            .matches
            .is_empty());
        assert_eq!(
            search(root, "针", true, false, true)
                .expect("hidden")
                .matches
                .len(),
            2
        );
        assert!(list(root, "", false)
            .expect("list")
            .entries
            .iter()
            .all(|entry| entry.name != "ignored"));
    }
    #[test]
    fn file_tree_shows_ignored_dotfiles_and_directory_contents() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        std::fs::write(
            dir.path().join(".gitignore"),
            ".env\n.settings/\nbuild.log\n",
        )
        .unwrap();
        for folder in [
            ".settings/nested",
            ".git",
            ".uterm-editor-staging",
            ".ubench-editor-staging",
        ] {
            std::fs::create_dir_all(dir.path().join(folder)).unwrap();
        }
        for file in [
            ".env",
            ".DS_Store",
            ".settings/.DS_Store",
            ".settings/nested/options.json",
            "build.log",
            "main.txt",
        ] {
            std::fs::write(dir.path().join(file), "fixture").unwrap();
        }

        let names = |folder, hidden| {
            list(root, folder, hidden)
                .unwrap()
                .entries
                .into_iter()
                .map(|entry| entry.name)
                .collect::<Vec<_>>()
        };
        assert_eq!(
            names("", true),
            [".settings", ".env", ".gitignore", "main.txt"]
        );
        assert_eq!(names(".settings", true), ["nested"]);
        assert_eq!(names(".settings/nested", true), ["options.json"]);
        assert_eq!(names("", false), ["main.txt"]);
        assert!(search(root, ".env", false, false, true)
            .unwrap()
            .matches
            .is_empty());
    }

    #[test]
    fn finder_metadata_stays_on_disk_but_out_of_the_tree_and_quick_open() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        let folder = dir.path().join("src/main/java");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join(".DS_Store"), "metadata").unwrap();
        std::fs::write(folder.join(".DS_Store.bak"), "backup").unwrap();
        std::fs::create_dir(dir.path().join(".DS_Store")).unwrap();

        let listing = list(root, "src/main/java", true).unwrap();
        assert_eq!(listing.entries.len(), 1);
        assert_eq!(listing.entries[0].name, ".DS_Store.bak");
        assert_eq!(listing.skipped, 0);
        assert!(list(root, "", true)
            .unwrap()
            .entries
            .iter()
            .any(|entry| entry.name == ".DS_Store" && entry.directory));
        let found = search(root, ".DS_Store", false, false, true).unwrap();
        assert_eq!(found.matches.len(), 1);
        assert_eq!(found.matches[0].path, "src/main/java/.DS_Store.bak");
        assert_eq!(
            std::fs::read(folder.join(".DS_Store")).unwrap(),
            b"metadata"
        );
    }

    #[test]
    fn search_line_numbers_match_all_supported_editor_line_endings() {
        let dir = tempfile::tempdir().expect("fixture");
        let root = dir.path().to_str().expect("path");
        for separator in ["\n", "\r\n", "\r"] {
            std::fs::write(
                dir.path().join("source.txt"),
                ["first", "", "needle", "last"].join(separator),
            )
            .expect("file");
            let found = search(root, "needle", true, true, false).expect("search");
            assert_eq!(found.matches.len(), 1);
            assert_eq!(found.matches[0].line, 3);
            assert_eq!(found.matches[0].text, "needle");
        }
    }
    #[test]
    fn rejects_traversal_binary_large_and_mixed_newlines() {
        let dir = tempfile::tempdir().expect("fixture");
        let root = dir.path().to_str().expect("path");
        assert!(resolve(root, "../outside").is_err());
        assert!(resolve(root, "/outside").is_err());
        std::fs::write(dir.path().join("binary"), [0, 1, 2]).expect("file");
        assert!(read(root, "binary").is_err());
        std::fs::write(dir.path().join("large"), vec![b'a'; TEXT_LIMIT + 1]).expect("file");
        assert!(read(root, "large").is_err());
        std::fs::write(dir.path().join("mixed"), "a\r\nb\nc").expect("file");
        assert!(read(root, "mixed").expect("mixed").readonly);
        #[cfg(unix)]
        {
            let outside = tempfile::tempdir().expect("outside");
            std::fs::write(outside.path().join("file"), "untouched").expect("file");
            std::os::unix::fs::symlink(outside.path().join("file"), dir.path().join("link"))
                .expect("link");
            assert!(read(root, "link").is_err());
            assert!(save(root, "link", "bad", "", true).is_err());
        }
    }
    #[test]
    fn system_documents_stay_inside_the_root_and_cannot_launch_programs() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("repo");
        std::fs::create_dir(&project).unwrap();
        let root = project.to_str().unwrap();
        std::fs::write(project.join("分析 报告.MD"), "aaa").unwrap();
        std::fs::write(project.join("script.cmd"), "bbb").unwrap();
        std::fs::write(dir.path().join("outside.md"), "ccc").unwrap();
        assert!(system_document(root, "分析 报告.MD").is_ok());
        for name in ["script.cmd", "../outside.md", "missing.md", ""] {
            assert!(system_document(root, name).is_err());
        }
        #[cfg(unix)]
        for target in ["script.cmd", "../outside.md"] {
            let alias = format!("{}.md", target.rsplit('/').next().unwrap());
            std::os::unix::fs::symlink(target, project.join(&alias)).unwrap();
            assert!(system_document(root, &alias).is_err());
        }
    }

    #[test]
    fn reads_pdf_as_a_readonly_preview() {
        let dir = tempfile::tempdir().expect("fixture");
        let root = dir.path().to_str().expect("path");
        std::fs::write(dir.path().join("document.pdf"), b"%PDF-1.7\nexample").expect("file");

        let opened = read(root, "document.pdf").expect("read");

        assert_eq!(opened.kind, "pdf");
        assert!(opened.readonly);
        assert_eq!(
            opened.text,
            "data:application/pdf;base64,JVBERi0xLjcKZXhhbXBsZQ=="
        );
    }
}

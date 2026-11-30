use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{
    atomic::{AtomicU8, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;

const RUNNING: u8 = 0;
const CANCELLED: u8 = 1;
const COMMITTING: u8 = 2;
const CANCEL_MESSAGE: &str = "项目复制已取消。";
const COLLISION: &str = "目标目录已存在，请改用其他名称。";
const LINKED_GIT: &str = "仓库使用外部或共享 Git 数据，请选择复制当前文件。";

#[derive(Serialize)]
struct DirectoryProject {
    directory: String,
    name: String,
}

#[derive(Serialize)]
pub struct DirectoryScan {
    root: String,
    projects: Vec<DirectoryProject>,
}

fn path_string(path: &Path) -> Result<String, String> {
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| "目录名称无法转换为文本。".into())
}

fn workspace_root(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() || !crate::files::reject_copy_link(path)?.is_dir() {
        return Err("请输入已存在目录的绝对路径。".into());
    }
    path.canonicalize().map_err(|error| error.to_string())
}

fn hidden_entry(name: &str, metadata: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x2 != 0 {
            return true;
        }
    }
    let _ = metadata;
    name.starts_with('.')
}

fn scan_directory(path: &Path) -> Result<DirectoryScan, String> {
    let root = workspace_root(path)?;
    let mut projects = Vec::new();
    for entry in fs::read_dir(&root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let metadata = fs::symlink_metadata(entry.path()).map_err(|error| error.to_string())?;
        if metadata.is_dir()
            && !crate::files::unsafe_copy_entry(&metadata)
            && !hidden_entry(name, &metadata)
        {
            projects.push(DirectoryProject {
                directory: path_string(&entry.path())?,
                name: name.to_owned(),
            });
        }
    }
    projects.sort_by_cached_key(|project| (project.name.to_lowercase(), project.name.clone()));
    Ok(DirectoryScan {
        root: path_string(&root)?,
        projects,
    })
}

#[tauri::command]
pub async fn directory_workspace_scan(root: String) -> Result<DirectoryScan, String> {
    tauri::async_runtime::spawn_blocking(move || scan_directory(Path::new(&root)))
        .await
        .map_err(|error| error.to_string())?
}

#[derive(Default)]
pub struct ProjectCopies(Mutex<HashMap<String, Arc<AtomicU8>>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyProjectRequest {
    source: String,
    target_root: String,
    name: String,
    files_only: bool,
    skip_dependencies: bool,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyProgress {
    files: u64,
    bytes: u64,
    skipped: u64,
}

#[derive(Serialize)]
pub struct CopyProjectResult {
    project: DirectoryProject,
    progress: CopyProgress,
}

#[tauri::command]
pub async fn directory_project_copy(
    state: tauri::State<'_, ProjectCopies>,
    id: String,
    request: CopyProjectRequest,
    progress: Channel<CopyProgress>,
) -> Result<CopyProjectResult, String> {
    if id.is_empty() || id.len() > 100 {
        return Err("复制任务标识无效。".into());
    }
    let control = Arc::new(AtomicU8::new(RUNNING));
    {
        let mut jobs = state.0.lock().map_err(|error| error.to_string())?;
        if jobs.contains_key(&id) {
            return Err("此项目复制任务正在运行。".into());
        }
        jobs.insert(id.clone(), control.clone());
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        copy_project(&request, &control, |value| {
            let _ = progress.send(value.clone());
        })
    })
    .await;
    state
        .0
        .lock()
        .map_err(|error| error.to_string())?
        .remove(&id);
    result.map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn directory_project_cancel(state: tauri::State<'_, ProjectCopies>, id: String) -> bool {
    state.0.lock().ok().is_some_and(|jobs| {
        jobs.get(&id).is_some_and(|control| {
            control
                .compare_exchange(RUNNING, CANCELLED, Ordering::AcqRel, Ordering::Acquire)
                .is_ok()
        })
    })
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.trim() == name
        && !name.starts_with('.')
        && !name.ends_with('.')
        && !name.contains(['/', '\\', ':', '<', '>', '"', '|', '?', '*'])
        && !name.chars().any(char::is_control)
        && {
            let stem = name
                .split('.')
                .next()
                .unwrap_or_default()
                .to_ascii_uppercase();
            !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
                && !["COM", "LPT"].iter().any(|prefix| {
                    stem.strip_prefix(prefix).is_some_and(|suffix| {
                        matches!(
                            suffix,
                            "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                        )
                    })
                })
        }
}

fn check_cancel(control: &AtomicU8) -> Result<(), String> {
    if control.load(Ordering::Acquire) == CANCELLED {
        return Err(CANCEL_MESSAGE.into());
    }
    Ok(())
}

fn validate_git_config(source: &Path, relative_config: &Path) -> Result<(), String> {
    // A checkout-relative name avoids passing an extended Windows path to Git's config reader.
    // 使用相对于检出目录的路径，避免 Git 的配置读取器收到 Windows 扩展路径。
    let config = path_string(relative_config)?;
    #[cfg(windows)]
    let config = config.replace('\\', "/");
    let raw = crate::git::run(
        &path_string(source)?,
        &[
            "config",
            "--no-includes",
            "--file",
            &config,
            "--null",
            "--list",
        ],
    )?;
    let entries = std::str::from_utf8(&raw).map_err(|error| error.to_string())?;
    if entries.split('\0').any(|entry| {
        let key = entry.split('\n').next().unwrap_or_default();
        key == "core.worktree" || key.starts_with("include.") || key.starts_with("includeif.")
    }) {
        return Err(LINKED_GIT.into());
    }
    Ok(())
}

fn validate_git_pointer(source: &Path, path: &Path) -> Result<(), String> {
    let text = crate::files::read_bytes(path, 4096)?;
    let text = std::str::from_utf8(&text).map_err(|_| LINKED_GIT)?;
    let relative = Path::new(text.trim().strip_prefix("gitdir: ").ok_or(LINKED_GIT)?);
    let parent = path.parent().ok_or(LINKED_GIT)?;
    let gitdir = parent
        .join(relative)
        .canonicalize()
        .map_err(|_| LINKED_GIT)?;
    if relative.is_absolute() || !gitdir.starts_with(source.join(".git")) {
        return Err(LINKED_GIT.into());
    }
    Ok(())
}

fn copy_project(
    request: &CopyProjectRequest,
    control: &AtomicU8,
    mut emit: impl FnMut(&CopyProgress),
) -> Result<CopyProjectResult, String> {
    if !valid_name(&request.name) {
        return Err("请输入有效的项目目录名。".into());
    }
    let source = workspace_root(Path::new(&request.source))?;
    let root = workspace_root(Path::new(&request.target_root))?;
    if root != Path::new(&request.target_root) || root.starts_with(&source) {
        return Err("复制目标无效，不能复制到自身或子目录。".into());
    }
    let target = root.join(&request.name);
    if target.try_exists().map_err(|error| error.to_string())?
        || fs::symlink_metadata(&target).is_ok()
    {
        return Err(COLLISION.into());
    }
    if !request.files_only {
        match fs::symlink_metadata(source.join(".git")) {
            Ok(metadata) if metadata.is_dir() && !crate::files::unsafe_copy_entry(&metadata) => {}
            Ok(_) => return Err(LINKED_GIT.into()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
    }

    let progress = CopyProgress::default();
    emit(&progress);
    let staging = tempfile::Builder::new()
        .prefix(".uterm-project-copy-")
        .tempdir_in(&root)
        .map_err(|error| error.to_string())?;
    let staged = staging.path().join("content");
    fs::create_dir(&staged).map_err(|error| error.to_string())?;
    let mut tree = CopyTree {
        source: &source,
        staged: &staged,
        control,
        request,
        progress,
        last_emit: Instant::now(),
        emit: &mut emit,
    };
    tree.copy()?;
    let progress = tree.progress;
    emit(&progress);
    if workspace_root(&root)? != root {
        return Err("复制目标目录已更改。".into());
    }
    control
        .compare_exchange(RUNNING, COMMITTING, Ordering::AcqRel, Ordering::Acquire)
        .map_err(|_| CANCEL_MESSAGE)?;
    // A same-volume no-replace rename publishes the completed directory in one operation.
    // 在同一卷内以禁止覆盖的重命名一次性发布完整目录。
    publish_directory(&staged, &target).map_err(|error| {
        if error.kind() == io::ErrorKind::AlreadyExists || fs::symlink_metadata(&target).is_ok() {
            COLLISION.into()
        } else {
            error.to_string()
        }
    })?;
    Ok(CopyProjectResult {
        project: DirectoryProject {
            directory: path_string(&target)?,
            name: request.name.clone(),
        },
        progress,
    })
}

struct CopyTree<'a> {
    source: &'a Path,
    staged: &'a Path,
    control: &'a AtomicU8,
    request: &'a CopyProjectRequest,
    progress: CopyProgress,
    last_emit: Instant,
    emit: &'a mut dyn FnMut(&CopyProgress),
}

impl CopyTree<'_> {
    fn copy(&mut self) -> Result<(), String> {
        let error = |error: io::Error| error.to_string();
        let mut directories = vec![fs::read_dir(self.source).map_err(error)?];
        while let Some(directory) = directories.last_mut() {
            check_cancel(self.control)?;
            let Some(entry) = directory.next() else {
                directories.pop();
                continue;
            };
            let path = entry.map_err(error)?.path();
            let relative = path
                .strip_prefix(self.source)
                .map_err(|error| error.to_string())?;
            let git_data = relative
                .components()
                .any(|component| component == Component::Normal(".git".as_ref()));
            let name = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or_default();
            if (self.request.files_only && git_data)
                || relative == Path::new(".git/worktrees")
                || (self.request.skip_dependencies
                    && !git_data
                    && matches!(name, "node_modules" | ".venv" | "__pycache__"))
            {
                self.skip();
                continue;
            }
            let metadata = fs::symlink_metadata(&path).map_err(error)?;
            if crate::files::unsafe_copy_entry(&metadata) {
                if git_data {
                    return Err(LINKED_GIT.into());
                }
                self.skip();
                continue;
            }
            if path.canonicalize().map_err(error)? != path {
                return Err("复制期间项目路径已更改。".into());
            }
            let target = self.staged.join(relative);
            if metadata.is_dir() {
                fs::create_dir(&target).map_err(error)?;
                directories.push(fs::read_dir(&path).map_err(error)?);
            } else {
                if git_data {
                    if name.ends_with(".lock") {
                        return Err("Git 正在修改仓库，请稍后重试。".into());
                    }
                    if matches!(name, "commondir" | "gitdir")
                        || relative.ends_with("objects/info/alternates")
                        || relative.ends_with("objects/info/http-alternates")
                    {
                        return Err(LINKED_GIT.into());
                    }
                    if name == ".git" {
                        validate_git_pointer(self.source, &path)?;
                    } else if matches!(name, "config" | "config.worktree") {
                        validate_git_config(self.source, relative)?;
                    }
                }
                self.copy_file(&path, &target, &metadata)
                    .map_err(|error| error.to_string())?;
            }
        }
        Ok(())
    }

    fn tick(&mut self) {
        if self.last_emit.elapsed() >= Duration::from_millis(125) {
            (self.emit)(&self.progress);
            self.last_emit = Instant::now();
        }
    }

    fn skip(&mut self) {
        self.progress.skipped += 1;
        self.tick();
    }

    fn copy_file(&mut self, source: &Path, target: &Path, metadata: &Metadata) -> io::Result<()> {
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
            options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
        }
        let mut input = options.open(source)?;
        let opened = input.metadata()?;
        if !opened.is_file() || crate::files::unsafe_copy_entry(&opened) {
            return Err(io::Error::other("复制期间项目路径已更改。"));
        }
        let mut output = File::create_new(target)?;
        let mut buffer = [0; 64 * 1024];
        let bytes_before = self.progress.bytes;
        loop {
            check_cancel(self.control).map_err(io::Error::other)?;
            let count = input.read(&mut buffer)?;
            if count == 0 {
                break;
            }
            output.write_all(&buffer[..count])?;
            self.progress.bytes += count as u64;
            self.tick();
        }
        let after = input.metadata()?;
        if metadata.len() != after.len()
            || after.len() != self.progress.bytes - bytes_before
            || metadata.modified().ok() != after.modified().ok()
        {
            return Err(io::Error::other("复制期间源文件已更改，请保存后重试。"));
        }
        #[cfg(unix)]
        output.set_permissions(metadata.permissions())?;
        self.progress.files += 1;
        self.tick();
        Ok(())
    }
}

#[cfg(unix)]
fn publish_directory(source: &Path, target: &Path) -> io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let source = CString::new(source.as_os_str().as_bytes())?;
    let target = CString::new(target.as_os_str().as_bytes())?;
    #[cfg(target_os = "linux")]
    let result = unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            source.as_ptr(),
            libc::AT_FDCWD,
            target.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    #[cfg(target_os = "macos")]
    let result = unsafe { libc::renamex_np(source.as_ptr(), target.as_ptr(), libc::RENAME_EXCL) };
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    let result = -1;
    if result == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(windows)]
fn publish_directory(source: &Path, target: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;
    let encode = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain([0])
            .collect::<Vec<_>>()
    };
    let source = encode(source);
    let target = encode(target);
    let result = unsafe { MoveFileExW(source.as_ptr(), target.as_ptr(), 0) };
    if result == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let temporary = tempfile::tempdir().unwrap();
        let source = temporary.path().join("源项目");
        let root = temporary.path().join("target workspace");
        fs::create_dir(&source).unwrap();
        fs::create_dir(&root).unwrap();
        (
            temporary,
            source.canonicalize().unwrap(),
            root.canonicalize().unwrap(),
        )
    }

    fn request(source: &Path, root: &Path) -> CopyProjectRequest {
        CopyProjectRequest {
            source: path_string(source).unwrap(),
            target_root: path_string(root).unwrap(),
            name: "project".into(),
            files_only: false,
            skip_dependencies: false,
        }
    }

    #[test]
    fn scan_includes_plain_immediate_directories_and_excludes_staging() {
        let (_temp, source, root) = fixture();
        fs::create_dir_all(root.join("你好/nested")).unwrap();
        fs::create_dir(root.join(".uterm-project-copy-ab12")).unwrap();
        fs::write(root.join("README.md"), "file").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(source, root.join("linked")).unwrap();
        #[cfg(not(unix))]
        drop(source);

        let scan = scan_directory(&root).unwrap();
        assert_eq!(scan.root, path_string(&root).unwrap());
        assert_eq!(scan.projects.len(), 1);
        assert_eq!(scan.projects[0].name, "你好");
    }

    #[test]
    fn copy_preserves_git_history_and_working_files_without_overwriting() {
        let (_temp, source, root) = fixture();
        let source_path = path_string(&source).unwrap();
        crate::git::run(&source_path, &["init", "-q"]).unwrap();
        fs::write(source.join("data.txt"), "original").unwrap();
        crate::git::run(&source_path, &["add", "--", "data.txt"]).unwrap();
        crate::git::run(
            &source_path,
            &[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "-c",
                "commit.gpgSign=false",
                "commit",
                "-qm",
                "fixture",
            ],
        )
        .unwrap();
        fs::write(source.join("data.txt"), "working").unwrap();
        fs::write(source.join(".env"), "untracked").unwrap();
        fs::create_dir_all(source.join(".git/worktrees/other")).unwrap();
        let request = request(&source, &root);
        let result = copy_project(&request, &AtomicU8::new(RUNNING), |_| {}).unwrap();
        let target = PathBuf::from(result.project.directory);
        assert_eq!(
            fs::read_to_string(target.join("data.txt")).unwrap(),
            "working"
        );
        assert_eq!(
            fs::read_to_string(target.join(".env")).unwrap(),
            "untracked"
        );
        assert!(!target.join(".git/worktrees").exists());
        let commit = |path: &Path| {
            crate::git::run(&path_string(path).unwrap(), &["rev-parse", "HEAD"]).unwrap()
        };
        assert_eq!(commit(&source), commit(&target));
        assert_eq!(
            copy_project(&request, &AtomicU8::new(RUNNING), |_| {})
                .err()
                .as_deref(),
            Some(COLLISION)
        );
        assert_eq!(scan_directory(&root).unwrap().projects.len(), 1);
    }

    #[test]
    fn linked_checkout_uses_snapshot_and_cancellation_discards_staging() {
        let (_temp, source, root) = fixture();
        fs::write(source.join(".git"), "gitdir: ../external").unwrap();
        fs::write(source.join("file"), "worktree data").unwrap();
        let mut request = request(&source, &root);
        assert_eq!(
            copy_project(&request, &AtomicU8::new(RUNNING), |_| {})
                .err()
                .as_deref(),
            Some(LINKED_GIT)
        );
        request.files_only = true;
        let control = AtomicU8::new(RUNNING);
        let cancelled = copy_project(&request, &control, |_| {
            control.store(CANCELLED, Ordering::Release)
        });
        assert_eq!(cancelled.err().as_deref(), Some(CANCEL_MESSAGE));
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        let result = copy_project(&request, &AtomicU8::new(RUNNING), |_| {}).unwrap();
        let copied = PathBuf::from(result.project.directory);
        assert!(!copied.join(".git").exists());
        assert_eq!(fs::read(copied.join("file")).unwrap(), b"worktree data");
        assert!(source.join(".git").exists());
    }

    #[test]
    fn final_publish_does_not_replace_even_an_empty_target() {
        let (_temp, source, root) = fixture();
        let target = root.join("existing");
        fs::create_dir(&target).unwrap();
        fs::write(source.join("data"), "contents").unwrap();
        assert!(publish_directory(&source, &target).is_err());
        assert!(!target.join("data").exists());
        assert!(source.join("data").is_file());
        let nested = source.join("nested");
        fs::create_dir(&nested).unwrap();
        assert!(copy_project(&request(&source, &nested), &AtomicU8::new(RUNNING), |_| {}).is_err());
    }
}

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

mod clone;

const RUNNING: u8 = 0;
const CANCELLED: u8 = 1;
const COMMITTING: u8 = 2;
const CANCEL_MESSAGE: &str = "项目复制已取消。";
const COLLISION: &str = "目标目录已存在，请改用其他名称。";
const LINKED_GIT: &str = "无法独立复制此仓库的 Git 元数据，可选择仅复制当前文件。";

#[derive(Serialize)]
pub struct DirectoryProject {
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
pub struct ProjectJobs(Mutex<HashMap<String, Arc<AtomicU8>>>);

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
pub async fn directory_project_clone(
    state: tauri::State<'_, ProjectJobs>,
    id: String,
    source: String,
    target_root: String,
    name: String,
) -> Result<DirectoryProject, String> {
    project_job(&state, id, move |control| {
        clone::clone_project(&source, Path::new(&target_root), &name, control)
    })
    .await
}

#[tauri::command]
pub async fn directory_project_copy(
    state: tauri::State<'_, ProjectJobs>,
    id: String,
    request: CopyProjectRequest,
    progress: Channel<CopyProgress>,
) -> Result<CopyProjectResult, String> {
    project_job(&state, id, move |control| {
        copy_project(&request, control, |value| {
            let _ = progress.send(value.clone());
        })
    })
    .await
}

async fn project_job<T: Send + 'static>(
    state: &ProjectJobs,
    id: String,
    run: impl FnOnce(&AtomicU8) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    if id.is_empty() || id.len() > 100 {
        return Err("项目任务标识无效。".into());
    }
    let control = Arc::new(AtomicU8::new(RUNNING));
    {
        let mut jobs = state.0.lock().map_err(|error| error.to_string())?;
        if jobs.contains_key(&id) {
            return Err("此项目任务正在运行。".into());
        }
        jobs.insert(id.clone(), control.clone());
    }
    let result = tauri::async_runtime::spawn_blocking(move || run(&control)).await;
    state
        .0
        .lock()
        .map_err(|error| error.to_string())?
        .remove(&id);
    result.map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn directory_project_cancel(state: tauri::State<'_, ProjectJobs>, id: String) -> bool {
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

struct GitDirectories {
    common: PathBuf,
    checkout: PathBuf,
}

fn external_git_directories(
    source: &Path,
    control: &AtomicU8,
) -> Result<Option<GitDirectories>, String> {
    match fs::symlink_metadata(source.join(".git")) {
        Ok(metadata) if crate::files::unsafe_copy_entry(&metadata) => return Err(LINKED_GIT.into()),
        Ok(metadata) if metadata.is_dir() => return Ok(None),
        Ok(_) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    }
    let source_path = path_string(source)?;
    let git_dir = |argument| -> Result<PathBuf, String> {
        check_cancel(control)?;
        let bytes = crate::git::run(
            &source_path,
            &["rev-parse", "--path-format=absolute", argument],
        )
        .map_err(|_| LINKED_GIT)?;
        let name = std::str::from_utf8(&bytes).map_err(|_| LINKED_GIT)?;
        let name = name.strip_suffix('\n').unwrap_or(name);
        #[cfg(windows)]
        let name = name.strip_suffix('\r').unwrap_or(name);
        workspace_root(Path::new(name)).map_err(|_| LINKED_GIT.into())
    };
    let checkout = git_dir("--absolute-git-dir")?;
    let common = git_dir("--git-common-dir")?;
    if git_dir("--show-toplevel")? != source
        || (checkout != common && checkout.parent() != Some(common.join("worktrees").as_path()))
        || (checkout != common && common.join("reftable").exists())
    {
        return Err(LINKED_GIT.into());
    }
    Ok(Some(GitDirectories { common, checkout }))
}

#[derive(Clone, Copy)]
enum CopyScope {
    Project { external_git: bool },
    Repository,
    WorktreeShared,
    WorktreeLocal,
}

fn shared_worktree_metadata(relative: &Path) -> bool {
    let top = relative.iter().next().and_then(|name| name.to_str());
    let shared_refs = |path: &Path| {
        !["refs/bisect", "refs/rewritten", "refs/worktree"]
            .iter()
            .any(|namespace| path.starts_with(namespace))
    };
    match top {
        Some("logs") => {
            relative == Path::new("logs")
                || relative
                    .strip_prefix("logs")
                    .is_ok_and(|path| path.starts_with("refs") && shared_refs(path))
        }
        Some("refs") => shared_refs(relative),
        Some("info") => relative != Path::new("info/sparse-checkout"),
        Some(
            "branches" | "config" | "description" | "hooks" | "lfs" | "modules" | "objects"
            | "packed-refs" | "remotes" | "rr-cache" | "shallow" | "svn",
        ) => true,
        _ => false,
    }
}

fn copy_project(
    request: &CopyProjectRequest,
    control: &AtomicU8,
    mut emit: impl FnMut(&CopyProgress),
) -> Result<CopyProjectResult, String> {
    let source = workspace_root(Path::new(&request.source))?;
    let root = workspace_root(Path::new(&request.target_root))?;
    if root != Path::new(&request.target_root) || root.starts_with(&source) {
        return Err("复制目标无效，不能复制到自身或子目录。".into());
    }
    let target = project_destination(&root, &request.name)?;
    let progress = CopyProgress::default();
    emit(&progress);
    let git_directories = if request.files_only {
        None
    } else {
        external_git_directories(&source, control)?
    };
    if git_directories
        .as_ref()
        .is_some_and(|git| root.starts_with(&git.common) || root.starts_with(&git.checkout))
    {
        return Err("复制目标无效，不能复制到自身或子目录。".into());
    }

    check_cancel(control)?;
    let staging = tempfile::Builder::new()
        .prefix(".ubench-project-copy-")
        .tempdir_in(&root)
        .map_err(|error| error.to_string())?;
    let staged = staging.path().join("content");
    fs::create_dir(&staged).map_err(|error| error.to_string())?;
    let mut tree = CopyTree {
        control,
        request,
        progress,
        last_emit: Instant::now(),
        emit: &mut emit,
    };
    tree.copy(
        &source,
        &staged,
        CopyScope::Project {
            external_git: git_directories.is_some(),
        },
    )?;
    if let Some(git) = git_directories {
        let staged_git = staged.join(".git");
        fs::create_dir(&staged_git).map_err(|error| error.to_string())?;
        if git.common == git.checkout {
            tree.copy(&git.common, &staged_git, CopyScope::Repository)?;
        } else {
            tree.copy(&git.common, &staged_git, CopyScope::WorktreeShared)?;
            tree.copy(&git.checkout, &staged_git, CopyScope::WorktreeLocal)?;
        }
        check_cancel(control)?;
        crate::git::run(
            &path_string(&staged)?,
            &["config", "--file", ".git/config", "core.bare", "false"],
        )?;
    }
    let progress = tree.progress;
    emit(&progress);
    let project = publish_project(&root, &staged, &target, control, CANCEL_MESSAGE)?;
    Ok(CopyProjectResult { project, progress })
}

fn project_destination(root: &Path, name: &str) -> Result<PathBuf, String> {
    if !valid_name(name) {
        return Err("请输入有效的项目目录名。".into());
    }
    let target = root.join(name);
    if target.try_exists().map_err(|error| error.to_string())?
        || fs::symlink_metadata(&target).is_ok()
    {
        return Err(COLLISION.into());
    }
    Ok(target)
}

fn publish_project(
    root: &Path,
    staged: &Path,
    target: &Path,
    control: &AtomicU8,
    cancelled: &str,
) -> Result<DirectoryProject, String> {
    if workspace_root(root)? != root {
        return Err("工作区根目录已更改。".into());
    }
    control
        .compare_exchange(RUNNING, COMMITTING, Ordering::AcqRel, Ordering::Acquire)
        .map_err(|_| cancelled)?;
    // A same-volume no-replace rename publishes the completed directory in one operation.
    // 在同一卷内以禁止覆盖的重命名一次性发布完整目录。
    publish_directory(staged, target).map_err(|error| {
        if error.kind() == io::ErrorKind::AlreadyExists || fs::symlink_metadata(target).is_ok() {
            COLLISION.into()
        } else {
            error.to_string()
        }
    })?;
    Ok(DirectoryProject {
        directory: path_string(target)?,
        name: target
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_owned(),
    })
}

struct CopyTree<'a> {
    control: &'a AtomicU8,
    request: &'a CopyProjectRequest,
    progress: CopyProgress,
    last_emit: Instant,
    emit: &'a mut dyn FnMut(&CopyProgress),
}

impl CopyTree<'_> {
    fn copy(&mut self, source: &Path, staged: &Path, scope: CopyScope) -> Result<(), String> {
        let error = |error: io::Error| error.to_string();
        if workspace_root(source)? != source {
            return Err("复制期间项目路径已更改。".into());
        }
        let mut directories = vec![fs::read_dir(source).map_err(error)?];
        while let Some(directory) = directories.last_mut() {
            check_cancel(self.control)?;
            let Some(entry) = directory.next() else {
                directories.pop();
                continue;
            };
            let path = entry.map_err(error)?.path();
            let relative = path
                .strip_prefix(source)
                .map_err(|error| error.to_string())?;
            let project_files = matches!(scope, CopyScope::Project { .. });
            let git_data = !project_files
                || relative
                    .components()
                    .any(|component| component == Component::Normal(".git".as_ref()));
            let omit = match scope {
                CopyScope::Project { external_git } => {
                    (self.request.files_only && git_data)
                        || (external_git && relative == Path::new(".git"))
                        || relative == Path::new(".git/worktrees")
                }
                CopyScope::Repository => relative == Path::new("worktrees"),
                CopyScope::WorktreeShared => !shared_worktree_metadata(relative),
                CopyScope::WorktreeLocal => {
                    relative == Path::new("commondir") || relative == Path::new("gitdir")
                }
            };
            let name = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or_default();
            if omit {
                self.skip();
                continue;
            }
            let metadata = fs::symlink_metadata(&path).map_err(error)?;
            if self.request.skip_dependencies
                && !git_data
                && metadata.is_dir()
                && matches!(name, "node_modules" | ".venv" | "__pycache__")
            {
                self.skip();
                continue;
            }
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
            let target = staged.join(relative);
            if metadata.is_dir() {
                if matches!(scope, CopyScope::WorktreeLocal) {
                    fs::create_dir_all(&target).map_err(error)?;
                } else {
                    fs::create_dir(&target).map_err(error)?;
                }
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
                        validate_git_pointer(source, &path)?;
                    } else if matches!(name, "config" | "config.worktree") {
                        validate_git_config(source, relative)?;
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
        fs::create_dir(root.join(".ubench-project-copy-ab12")).unwrap();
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
        fs::write(source.join(".gitignore"), ".env\n.settings/\n").unwrap();
        fs::write(source.join(".env"), "untracked").unwrap();
        fs::create_dir(source.join(".settings")).unwrap();
        fs::write(source.join(".settings/options.json"), "{}").unwrap();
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
        assert_eq!(
            fs::read_to_string(target.join(".settings/options.json")).unwrap(),
            "{}"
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
    fn dependency_filter_preserves_files_with_matching_names() {
        let (_temp, source, root) = fixture();
        fs::write(source.join(".venv"), "file").unwrap();
        fs::create_dir_all(source.join("node_modules/dep")).unwrap();
        let mut request = request(&source, &root);
        request.skip_dependencies = true;

        let result = copy_project(&request, &AtomicU8::new(RUNNING), |_| {}).unwrap();
        let target = PathBuf::from(result.project.directory);
        assert_eq!(fs::read_to_string(target.join(".venv")).unwrap(), "file");
        assert!(!target.join("node_modules").exists());
        assert_eq!(result.progress.skipped, 1);
    }

    #[test]
    fn copy_linked_worktree_creates_an_independent_repository() {
        let (temp, source, root) = fixture();
        let git = |directory: &Path, arguments: &[&str]| {
            crate::git::run(&path_string(directory).unwrap(), arguments).unwrap()
        };
        let commit = |directory: &Path, message| {
            git(
                directory,
                &[
                    "-c",
                    "user.name=Fixture",
                    "-c",
                    "user.email=fixture@example.invalid",
                    "-c",
                    "commit.gpgSign=false",
                    "commit",
                    "-qm",
                    message,
                ],
            );
        };
        git(&source, &["init", "-q", "--initial-branch=main"]);
        fs::write(source.join("file"), "base").unwrap();
        git(&source, &["add", "file"]);
        commit(&source, "base");
        git(
            &source,
            &[
                "remote",
                "add",
                "origin",
                "https://example.invalid/fixture.git",
            ],
        );
        git(&source, &["update-ref", "refs/worktree/main-only", "HEAD"]);
        let checkout = temp.path().join("工作树 with spaces");
        git(
            &source,
            &[
                "worktree",
                "add",
                "-qb",
                "feature",
                checkout.to_str().unwrap(),
            ],
        );
        fs::write(checkout.join("file"), "feature").unwrap();
        git(&checkout, &["add", "file"]);
        commit(&checkout, "feature");
        git(&checkout, &["update-ref", "refs/worktree/local", "HEAD"]);
        fs::write(checkout.join(".env"), "staged").unwrap();
        git(&checkout, &["add", ".env"]);
        fs::write(checkout.join(".env"), "working").unwrap();

        let head = git(&checkout, &["rev-parse", "HEAD"]);
        let status = git(&checkout, &["status", "--porcelain=v1"]);
        let result =
            copy_project(&request(&checkout, &root), &AtomicU8::new(RUNNING), |_| {}).unwrap();
        let target = PathBuf::from(result.project.directory);
        assert!(target.join(".git").is_dir());
        assert!(!target.join(".git/commondir").exists());
        assert!(!target.join(".git/gitdir").exists());
        assert!(!target.join(".git/worktrees").exists());
        assert!(source.join(".git/worktrees").is_dir());
        fs::rename(source.join(".git"), source.join("original-git")).unwrap();
        assert_eq!(
            git(&target, &["symbolic-ref", "--short", "HEAD"]).trim_ascii(),
            b"feature"
        );
        assert_eq!(git(&target, &["rev-parse", "HEAD"]), head);
        assert_eq!(git(&target, &["rev-parse", "refs/worktree/local"]), head);
        assert!(!target.join(".git/refs/worktree/main-only").exists());
        assert_eq!(git(&target, &["show", ":.env"]), b"staged");
        assert_eq!(git(&target, &["status", "--porcelain=v1"]), status);
        assert_eq!(
            git(&target, &["remote", "get-url", "origin"]).trim_ascii(),
            b"https://example.invalid/fixture.git"
        );
    }

    #[test]
    fn copy_checkout_with_separate_git_directory_keeps_unborn_head() {
        let (temp, source, root) = fixture();
        let git_dir = temp.path().join("separate metadata");
        crate::git::run(
            source.to_str().unwrap(),
            &[
                "init",
                "-q",
                "--initial-branch=trunk",
                "--separate-git-dir",
                git_dir.to_str().unwrap(),
            ],
        )
        .unwrap();
        let result =
            copy_project(&request(&source, &root), &AtomicU8::new(RUNNING), |_| {}).unwrap();
        let target = PathBuf::from(&result.project.directory);
        assert!(target.join(".git").is_dir());
        assert_eq!(
            crate::git::run(
                &result.project.directory,
                &["symbolic-ref", "--short", "HEAD"]
            )
            .unwrap()
            .trim_ascii(),
            b"trunk"
        );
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

use crate::database_components::{Artifact, InstallPackage};
use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

const MAX_TOOL_HOME_DEPTH: usize = 6;
const MAX_ENTRIES_PER_DIRECTORY: usize = 10000;
const MAX_EXTRACTED_BYTES: u64 = 1024 * 1024 * 1024;

#[derive(Default)]
pub struct Components {
    busy: AtomicBool,
    cancelled: AtomicBool,
}
#[derive(Serialize)]
pub struct Item {
    id: String,
    version: String,
    size: u64,
    source: String,
    installed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    home: Option<String>,
    downloaded: u64,
}
#[derive(Serialize)]
pub struct Status {
    items: Vec<Item>,
    busy: bool,
    picker_cancelled: bool,
}
fn catalog(navigation: bool) -> Result<HashMap<String, Artifact>> {
    if navigation {
        return Ok(serde_json::from_str(include_str!(
            "../../components/navigation/catalog.json"
        ))?);
    }
    if !cfg!(any(windows, target_os = "macos")) {
        bail!("JAVA_PLATFORM_UNSUPPORTED");
    }
    let catalog: HashMap<String, HashMap<String, Artifact>> =
        serde_json::from_str(include_str!("../../components/java/catalog.json"))?;
    let target = format!(
        "{}-{}",
        if cfg!(target_os = "macos") {
            "mac"
        } else {
            "windows"
        },
        if cfg!(target_arch = "aarch64") {
            "aarch64"
        } else {
            "x64"
        }
    );
    catalog
        .get(&target)
        .cloned()
        .context("JAVA_PLATFORM_UNSUPPORTED")
}
fn status(app: &tauri::AppHandle, navigation: bool) -> Result<Status> {
    let root = crate::java::managed_root(app)?;
    let mut items: Vec<_> = catalog(navigation)?
        .into_iter()
        .map(|(id, artifact)| {
            let home = installed_home(&root, &id);
            let downloaded = fs::metadata(
                root.join("downloads")
                    .join(format!("{}.part", artifact.sha256)),
            )
            .map(|value| value.len().min(artifact.size))
            .unwrap_or_default();
            Item {
                id,
                version: artifact.version,
                size: artifact.size,
                source: artifact.url,
                installed: home.is_some(),
                home,
                downloaded,
            }
        })
        .collect();
    items.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(Status {
        items,
        picker_cancelled: false,
        busy: app.state::<Components>().busy.load(Ordering::SeqCst),
    })
}
fn tool_present(home: &Path, id: &str) -> bool {
    match id {
        "jdtls" => home.join("plugins").is_dir() && home.join("config_win/config.ini").is_file(),
        "pyright" => {
            home.join("langserver.index.js").is_file()
                && home.join("dist/typeshed-fallback/stdlib").is_dir()
        }
        "maven" => home
            .join(if cfg!(windows) {
                "bin/mvn.cmd"
            } else {
                "bin/mvn"
            })
            .is_file(),
        _ => home
            .join(if cfg!(windows) {
                "bin/javac.exe"
            } else {
                "bin/javac"
            })
            .is_file(),
    }
}
pub(crate) fn navigation_home(app: &tauri::AppHandle, id: &str) -> Result<PathBuf> {
    let artifact = catalog(true)?
        .remove(id)
        .context("NAVIGATION_COMPONENT_REQUIRED")?;
    let root = crate::java::managed_root(app)?.join(id);
    let home = fs::read_to_string(root.join("home.txt"))
        .map_err(|_| anyhow::anyhow!("NAVIGATION_COMPONENT_REQUIRED"))?;
    let home = PathBuf::from(home.trim()).canonicalize()?;
    if !home.starts_with(root.join(artifact.sha256).canonicalize()?) || !tool_present(&home, id) {
        bail!("NAVIGATION_COMPONENT_REQUIRED");
    }
    Ok(home)
}
pub(crate) fn installed_home(root: &Path, id: &str) -> Option<String> {
    let pointer = fs::read_to_string(root.join(id).join("home.txt")).ok()?;
    let home = pointer.trim();
    (Path::new(home).is_absolute() && tool_present(Path::new(home), id)).then(|| home.to_owned())
}
fn find_tool_home(root: &Path, id: &str, depth: usize) -> Option<PathBuf> {
    if depth > MAX_TOOL_HOME_DEPTH {
        return None;
    }
    if tool_present(root, id) {
        return Some(root.into());
    }
    for entry in fs::read_dir(root)
        .ok()?
        .flatten()
        .take(MAX_ENTRIES_PER_DIRECTORY)
    {
        if entry.file_type().ok()?.is_dir() {
            if let Some(path) = find_tool_home(&entry.path(), id, depth + 1) {
                return Some(path);
            }
        }
    }
    None
}
async fn install(
    app: &tauri::AppHandle,
    id: &str,
    source: Option<PathBuf>,
    navigation: bool,
) -> Result<()> {
    let artifact = catalog(navigation)?
        .remove(id)
        .context("JAVA_COMPONENT_MISSING")?;
    let root = crate::java::managed_root(app)?;
    fs::create_dir_all(&root)?;
    let downloaded = if source.is_none() {
        Some(download_archive(app, id, &artifact, &root).await?)
    } else {
        None
    };
    let app = app.clone();
    let id = id.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        install_archive(
            &root,
            &id,
            &artifact,
            source,
            downloaded,
            &app.state::<Components>().cancelled,
        )
    })
    .await??;
    Ok(())
}
async fn download_archive(
    app: &tauri::AppHandle,
    id: &str,
    artifact: &Artifact,
    root: &Path,
) -> Result<PathBuf> {
    let mut downloaded = None;
    for attempt in 0..crate::downloads::ATTEMPTS {
        match crate::database_components::download_file(
            root,
            artifact,
            &app.state::<Components>().cancelled,
            |received| {
                app.emit(
                    "java-component-progress",
                    serde_json::json!({"id":id,"received":received,"total":artifact.size}),
                )?;
                Ok(())
            },
        )
        .await
        {
            Ok(file) => {
                downloaded = Some(file);
                break;
            }
            Err(error)
                if crate::downloads::retryable(&error)
                    && attempt + 1 < crate::downloads::ATTEMPTS =>
            {
                crate::downloads::delay(attempt, &app.state::<Components>().cancelled).await?
            }
            Err(error) => return Err(error),
        }
    }
    let mut file = downloaded.context("DOWNLOAD_NETWORK")?;
    let artifact = artifact.clone();
    let path = tauri::async_runtime::spawn_blocking(move || {
        if !crate::database_components::valid_file(file.as_file_mut(), &artifact)? {
            bail!("DB_COMPONENT_HASH");
        }
        // Release temporary ownership only after verification so installation failures keep the cache.
        // 仅在校验通过后释放临时文件所有权，使安装失败时仍保留下载缓存。
        let (_, path) = file.keep().map_err(|error| anyhow::anyhow!(error.error))?;
        Ok::<_, anyhow::Error>(path)
    })
    .await??;
    crate::downloads::prune(path.parent().context("DOWNLOAD_STORAGE")?, &path).await?;
    Ok(path)
}
fn install_archive(
    root: &Path,
    id: &str,
    artifact: &Artifact,
    source: Option<PathBuf>,
    downloaded: Option<PathBuf>,
    cancelled: &AtomicBool,
) -> Result<()> {
    if cancelled.load(Ordering::SeqCst) {
        bail!("DB_COMPONENT_CANCELLED");
    }
    let mut package = InstallPackage::open(root, artifact, source, downloaded)?;
    if cancelled.load(Ordering::SeqCst) {
        bail!("DB_COMPONENT_CANCELLED");
    }
    if !crate::database_components::valid_file(package.file(), artifact)? {
        bail!("DB_COMPONENT_HASH");
    }
    let install_root = root.join(id);
    fs::create_dir_all(&install_root)?;
    let destination = install_root.join(&artifact.sha256);
    if !destination.exists() {
        let stage = tempfile::Builder::new()
            .prefix("install-")
            .tempdir_in(&install_root)?;
        crate::database_components::extract_bounded(
            package.file(),
            &artifact.filename,
            stage.path(),
            MAX_EXTRACTED_BYTES,
            !matches!(id, "jdtls" | "pyright"),
        )?;
        if cancelled.load(Ordering::SeqCst) {
            bail!("DB_COMPONENT_CANCELLED");
        }
        find_tool_home(stage.path(), id, 0).context("JAVA_COMPONENT_INVALID")?;
        fs::rename(stage.path(), &destination)?;
    }
    let home = find_tool_home(&destination, id, 0).context("JAVA_COMPONENT_INVALID")?;
    if !matches!(id, "maven" | "jdtls" | "pyright") {
        crate::java::probe(&home)?;
    }
    if cancelled.load(Ordering::SeqCst) {
        bail!("DB_COMPONENT_CANCELLED");
    }
    let mut pointer = tempfile::NamedTempFile::new_in(&install_root)?;
    pointer.write_all(home.to_str().context("JAVA_PROJECT_INVALID")?.as_bytes())?;
    pointer.as_file().sync_all()?;
    pointer
        .persist(install_root.join("home.txt"))
        .map_err(|_| anyhow::anyhow!("DOWNLOAD_STORAGE"))?;
    Ok::<_, anyhow::Error>(())
}
#[tauri::command]
pub async fn java_components(
    app: tauri::AppHandle,
    action: String,
    id: Option<String>,
) -> Result<Status, String> {
    component_action(app, action, id, false).await
}

#[tauri::command]
pub async fn navigation_components(
    app: tauri::AppHandle,
    action: String,
    id: Option<String>,
) -> Result<Status, String> {
    component_action(app, action, id, true).await
}

async fn component_action(
    app: tauri::AppHandle,
    action: String,
    id: Option<String>,
    navigation: bool,
) -> Result<Status, String> {
    if action == "status" {
        return tauri::async_runtime::spawn_blocking(move || status(&app, navigation))
            .await
            .map_err(|_| "JAVA_OPERATION_FAILED")?
            .map_err(|error| error.to_string());
    }
    if action == "cancel" {
        app.state::<Components>()
            .cancelled
            .store(true, Ordering::SeqCst);
        return status(&app, navigation).map_err(|error| error.to_string());
    }
    if !["install", "import"].contains(&action.as_str()) {
        return Err("JAVA_TASK_INVALID".into());
    }
    let source = if action == "import" {
        let Some(path) = app.dialog().file().blocking_pick_file() else {
            return Ok(Status {
                picker_cancelled: true,
                ..status(&app, navigation).map_err(|error| error.to_string())?
            });
        };
        Some(path.into_path().map_err(|_| "JAVA_PROJECT_INVALID")?)
    } else {
        None
    };
    let id = id.ok_or("JAVA_COMPONENT_MISSING")?;
    let components = app.state::<Components>();
    if components
        .busy
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("JAVA_TASK_BUSY".into());
    }
    components.cancelled.store(false, Ordering::SeqCst);
    let result = install(&app, &id, source, navigation).await;
    components.busy.store(false, Ordering::SeqCst);
    app.emit("java-components-changed", ())
        .map_err(|error| error.to_string())?;
    result.map_err(|error| error.to_string())?;
    status(&app, navigation).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn managed_maven_home_requires_an_installed_launcher() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let home = root.join("maven/version/apache-maven");
        fs::create_dir_all(home.join("bin")).unwrap();
        assert_eq!(installed_home(root, "maven"), None);
        fs::write(root.join("maven/home.txt"), home.to_str().unwrap()).unwrap();
        assert_eq!(installed_home(root, "maven"), None);
        fs::write(
            home.join(if cfg!(windows) {
                "bin/mvn.cmd"
            } else {
                "bin/mvn"
            }),
            "",
        )
        .unwrap();
        assert_eq!(installed_home(root, "maven").as_deref(), home.to_str());
    }

    #[test]
    fn failed_installation_keeps_verified_download_and_cleans_import_staging() {
        use sha2::{Digest, Sha256};
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let source = root.join("archive.zip");
        let bytes = b"verified archive with invalid zip contents";
        fs::write(&source, bytes).unwrap();
        let artifact = Artifact {
            version: "test".into(),
            filename: "maven.zip".into(),
            size: bytes.len() as u64,
            sha256: format!("{:x}", Sha256::digest(bytes)),
            url: "https://example.invalid/maven.zip".into(),
        };
        let cancelled = AtomicBool::new(false);
        assert!(install_archive(
            root,
            "maven",
            &artifact,
            None,
            Some(source.clone()),
            &cancelled,
        )
        .is_err());
        assert_eq!(fs::read(&source).unwrap(), bytes);
        assert!(install_archive(
            root,
            "maven",
            &artifact,
            Some(source.clone()),
            None,
            &cancelled,
        )
        .is_err());
        assert_eq!(fs::read_dir(root).unwrap().count(), 2);
        assert_eq!(fs::read_dir(root.join("maven")).unwrap().count(), 0);
    }
    #[test]
    fn catalog_has_full_jdks_and_maven_without_bundled_archives() {
        let catalog: HashMap<String, HashMap<String, Artifact>> =
            serde_json::from_str(include_str!("../../components/java/catalog.json")).unwrap();
        for target in ["windows-x64", "mac-x64", "mac-aarch64"] {
            for id in ["jdk-8", "jdk-11", "jdk-17", "jdk-21", "maven"] {
                let artifact = &catalog[target][id];
                assert!(artifact.url.starts_with("https://"));
                assert_eq!(artifact.sha256.len(), 64);
                assert!(artifact.size > 1_000_000 && artifact.size < 400_000_000);
            }
        }
    }
}

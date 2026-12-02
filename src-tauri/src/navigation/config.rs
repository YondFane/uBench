use super::{display_path, Language};
use anyhow::{anyhow, bail, Context, Result};
use quick_xml::events::{BytesEnd, BytesStart, BytesText, Event};
use quick_xml::{Reader, Writer};
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::Manager;
use utermd_local::{resolve_program, BackgroundChild};

pub(super) struct Launch {
    pub command: Command,
    pub settings: Value,
    pub dependencies: Vec<PathBuf>,
    pub settings_file: Option<tempfile::NamedTempFile>,
}

pub(super) fn launch(
    app: &tauri::AppHandle,
    directory: &Path,
    language: Language,
    reset: bool,
) -> Result<Launch> {
    match language {
        Language::Java => java(app, directory, reset),
        Language::Python => python(app, directory),
    }
}

fn java(app: &tauri::AppHandle, directory: &Path, reset: bool) -> Result<Launch> {
    if !directory.join("pom.xml").is_file() {
        bail!("NAVIGATION_MAVEN_REQUIRED");
    }
    let home = crate::java_components::navigation_home(app, "jdtls")?;
    let (project, maven, jdks) =
        crate::java::navigation_configuration(app, &display_path(directory))?;
    let jdk = jdks
        .iter()
        .find(|entry| entry.available && entry.version == 21)
        .context("NAVIGATION_JDK_REQUIRED")?;
    let chosen = if project.java_home.is_empty() {
        jdks.iter()
            .find(|entry| entry.available && entry.version == project.java_version)
            .cloned()
    } else {
        crate::java::probe(Path::new(&project.java_home))
            .ok()
            .filter(|entry| entry.version == project.java_version)
    }
    .context("NAVIGATION_PROJECT_JDK_REQUIRED")?;
    let mut runtimes = vec![];
    for version in [8, 11, 17, 21] {
        let runtime = if version == chosen.version {
            Some(&chosen)
        } else {
            jdks.iter()
                .find(|entry| entry.available && entry.version == version)
        };
        if let Some(runtime) = runtime {
            let name = if version == 8 {
                "JavaSE-1.8".into()
            } else {
                format!("JavaSE-{version}")
            };
            runtimes.push(
                json!({"name":name, "path":runtime.home, "default":version == chosen.version}),
            );
        }
    }
    let digest = hash_directory(directory);
    let data = app
        .path()
        .app_cache_dir()?
        .join("navigation-v1/jdtls-1.61.0")
        .join(digest);
    if reset && data.exists() {
        fs::remove_dir_all(&data)?;
    }
    let platform = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => "config_win",
        ("macos", "aarch64") => "config_mac_arm",
        ("macos", "x86_64") => "config_mac",
        ("linux", "aarch64") => "config_linux_arm",
        ("linux", "x86_64") => "config_linux",
        _ => bail!("NAVIGATION_PLATFORM_UNSUPPORTED"),
    };
    let configuration = data.join("configuration");
    fs::create_dir_all(&configuration)?;
    fs::copy(
        home.join(platform).join("config.ini"),
        configuration.join("config.ini"),
    )?;
    let launcher = fs::read_dir(home.join("plugins"))?
        .filter_map(Result::ok)
        .find(|entry| {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            name.starts_with("org.eclipse.equinox.launcher_") && name.ends_with(".jar")
        })
        .context("NAVIGATION_COMPONENT_REQUIRED")?
        .path();
    let mut user_settings = if maven.settings.is_empty() {
        app.path().home_dir()?.join(".m2/settings.xml")
    } else {
        PathBuf::from(&maven.settings)
    };
    if !maven.settings.is_empty() && !user_settings.is_file() {
        bail!("NAVIGATION_MAVEN_SETTINGS");
    }
    let mut settings_file = None;
    if !maven.repository.is_empty() {
        if !Path::new(&maven.repository).is_absolute() {
            bail!("NAVIGATION_MAVEN_SETTINGS");
        }
        let xml = if user_settings.is_file() {
            crate::files::read_bytes(&user_settings, 2 * 1024 * 1024)
                .map_err(|_| anyhow!("NAVIGATION_MAVEN_SETTINGS"))?
        } else {
            b"<settings></settings>".to_vec()
        };
        let mut file = tempfile::NamedTempFile::new_in(&data)?;
        file.write_all(&with_local_repository(&xml, &maven.repository)?)?;
        user_settings = file.path().to_owned();
        settings_file = Some(file);
    }
    let mut settings = json!({
        "java": {
            "autobuild":{"enabled":false},
            "import":{"gradle":{"enabled":false},"maven":{"enabled":true,"offline":{"enabled":project.offline}}},
            "configuration":{"runtimes":runtimes,"updateBuildConfiguration":"automatic"},
            "maven":{"downloadSources":false},
            "contentProvider":{"preferred":["sourceContentProvider"]}
        }
    });
    if user_settings.is_file() {
        settings["java"]["configuration"]["maven"]["userSettings"] =
            json!(display_path(&user_settings));
    }
    if !maven.home.is_empty() {
        let global = Path::new(&maven.home).join("conf/settings.xml");
        if global.is_file() {
            settings["java"]["configuration"]["maven"]["globalSettings"] =
                json!(display_path(&global));
        }
    }
    let mut command = Command::new(Path::new(&jdk.home).join(if cfg!(windows) {
        "bin/java.exe"
    } else {
        "bin/java"
    }));
    command
        .current_dir(directory)
        .args([
            "-Declipse.application=org.eclipse.jdt.ls.core.id1",
            "-Declipse.product=org.eclipse.jdt.ls.core.product",
            "-Dosgi.bundles.defaultStartLevel=4",
            "-Djava.import.generatesMetadataFilesAtProjectRoot=false",
            "-Xms64m",
            "-Xmx768m",
            "--add-modules=ALL-SYSTEM",
            "--add-opens",
            "java.base/java.util=ALL-UNNAMED",
            "--add-opens",
            "java.base/java.lang=ALL-UNNAMED",
        ])
        .arg("-jar")
        .arg(launcher)
        .arg("-install")
        .arg(display_path(&home))
        .arg("-configuration")
        .arg(display_path(&configuration))
        .arg("-data")
        .arg(display_path(&data.join("workspace")));
    Ok(Launch {
        command,
        settings,
        dependencies: vec![],
        settings_file,
    })
}

fn hash_directory(directory: &Path) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(display_path(directory).as_bytes()))
}

fn with_local_repository(xml: &[u8], repository: &str) -> Result<Vec<u8>> {
    let mut reader = Reader::from_reader(xml);
    let mut writer = Writer::new(Vec::new());
    let mut depth = 0;
    let mut replaced = false;
    let mut tag = "localRepository".to_string();
    loop {
        let event = reader.read_event().context("NAVIGATION_MAVEN_SETTINGS")?;
        match &event {
            Event::Start(element) | Event::Empty(element) if depth == 0 => {
                if element.local_name().as_ref() != b"settings" {
                    bail!("NAVIGATION_MAVEN_SETTINGS");
                }
                if let Some((prefix, _)) =
                    std::str::from_utf8(element.name().as_ref())?.split_once(':')
                {
                    tag = format!("{prefix}:localRepository");
                }
                if matches!(event, Event::Empty(_)) {
                    writer.write_event(Event::Start(element.clone()))?;
                    write_repository(&mut writer, &tag, repository)?;
                    writer.write_event(Event::End(element.to_end()))?;
                    break;
                }
                depth += 1;
            }
            Event::Start(element) | Event::Empty(element)
                if depth == 1 && element.local_name().as_ref() == b"localRepository" =>
            {
                if matches!(event, Event::Start(_)) {
                    reader
                        .read_to_end(element.name())
                        .context("NAVIGATION_MAVEN_SETTINGS")?;
                }
                if !replaced {
                    write_repository(&mut writer, &tag, repository)?;
                    replaced = true;
                }
                continue;
            }
            Event::Start(_) => depth += 1,
            Event::End(_) => {
                if depth == 1 && !replaced {
                    write_repository(&mut writer, &tag, repository)?;
                }
                depth -= 1;
            }
            Event::DocType(_) => bail!("NAVIGATION_MAVEN_SETTINGS"),
            Event::Eof => break,
            _ => {}
        }
        writer.write_event(event)?;
    }
    if depth != 0 || writer.get_ref().is_empty() {
        bail!("NAVIGATION_MAVEN_SETTINGS");
    }
    Ok(writer.into_inner())
}

fn write_repository(writer: &mut Writer<Vec<u8>>, tag: &str, path: &str) -> Result<()> {
    writer.write_event(Event::Start(BytesStart::new(tag)))?;
    writer.write_event(Event::Text(BytesText::new(path)))?;
    writer.write_event(Event::End(BytesEnd::new(tag)))?;
    Ok(())
}

fn python(app: &tauri::AppHandle, directory: &Path) -> Result<Launch> {
    let home = crate::java_components::navigation_home(app, "pyright")?;
    let node = resolve_program("node").context("NAVIGATION_NODE_REQUIRED")?;
    let executable = crate::python::navigation_interpreter(app, directory)?;
    let mut dependencies = python_libraries(&executable)?;
    dependencies.push(home.join("dist/typeshed-fallback").canonicalize()?);
    let mut command = Command::new(node);
    command
        .current_dir(directory)
        .arg(home.join("langserver.index.js"))
        .arg("--stdio");
    let settings = json!({"python":{
        "pythonPath":display_path(&executable),
        "analysis":{"diagnosticMode":"openFilesOnly"}
    }});
    Ok(Launch {
        command,
        settings,
        dependencies,
        settings_file: None,
    })
}

fn python_libraries(executable: &Path) -> Result<Vec<PathBuf>> {
    let mut command = Command::new(executable);
    let mut child = BackgroundChild::spawn(command.args([
        "-I", "-S", "-c",
        "import json, sys, sysconfig; print(json.dumps([sysconfig.get_path(k) for k in ('stdlib','platstdlib','purelib','platlib')]))",
    ]).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()))
        .context("NAVIGATION_PYTHON_REQUIRED")?;
    let started = Instant::now();
    loop {
        if let Some(status) = child.try_wait()? {
            if !status.success() {
                bail!("NAVIGATION_PYTHON_REQUIRED");
            }
            break;
        }
        if started.elapsed() > Duration::from_secs(5) {
            bail!("NAVIGATION_PYTHON_REQUIRED");
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let mut output = String::new();
    child
        .take_stdout()
        .context("NAVIGATION_PYTHON_REQUIRED")?
        .take(8192)
        .read_to_string(&mut output)?;
    let mut roots =
        serde_json::from_str::<Vec<PathBuf>>(&output).context("NAVIGATION_PYTHON_REQUIRED")?;
    if let Some(venv) = executable
        .parent()
        .and_then(Path::parent)
        .filter(|path| path.join("pyvenv.cfg").is_file())
    {
        roots.extend([venv.join("lib"), venv.join("Lib")]);
    }
    Ok(roots
        .into_iter()
        .filter_map(|path| path.canonicalize().ok())
        .filter(|path| path.is_dir() && path.parent().is_some())
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maven_repo_override_preserves_mirrors_and_other_settings() {
        let input = br#"<settings><mirrors><mirror><id>private</id></mirror></mirrors><localRepository>old</localRepository></settings>"#;
        let output =
            String::from_utf8(with_local_repository(input, "/repo & src").unwrap()).unwrap();
        assert!(output.contains("<localRepository>/repo &amp; src</localRepository>"));
        assert!(output.contains("<mirrors><mirror><id>private</id></mirror></mirrors>"));
        assert!(!output.contains(">old<"));
        assert!(with_local_repository(b"<other/>", "/repo").is_err());
    }
}

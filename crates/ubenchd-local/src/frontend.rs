use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
#[derive(Serialize)]
pub struct ProjectInfo {
    pub scripts: BTreeMap<String, String>,
    pub manager: String,
    pub managers: Vec<String>,
    pub node_version: String,
}
fn manager_paths() -> Vec<PathBuf> {
    if cfg!(target_os = "macos") {
        crate::process::command_path()
            .into_iter()
            .filter(|dir| dir.is_absolute())
            .collect()
    } else {
        std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect()
    }
}

fn executable(name: &str, paths: &[PathBuf]) -> Option<PathBuf> {
    paths.iter().find_map(|dir| {
        let path = dir.join(format!("{name}{}", if cfg!(windows) { ".exe" } else { "" }));
        let metadata = path.metadata().ok()?;
        if !metadata.is_file() {
            return None;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if metadata.permissions().mode() & 0o111 == 0 {
                return None;
            }
        }
        path.canonicalize().ok()
    })
}
fn resolve_manager(manager: &str, paths: &[PathBuf]) -> Result<(PathBuf, Vec<String>)> {
    if !["npm", "pnpm", "yarn", "bun"].contains(&manager) {
        bail!("FRONTEND_MANAGER_MISSING");
    }
    if let Some(path) = executable(manager, paths) {
        return Ok((path, vec![]));
    }
    if cfg!(windows) {
        let node = executable("node", paths).context("FRONTEND_MANAGER_MISSING")?;
        let entry = match manager {
            "npm" => "node_modules/npm/bin/npm-cli.js",
            "pnpm" => "node_modules/pnpm/bin/pnpm.cjs",
            "yarn" => "node_modules/yarn/bin/yarn.js",
            _ => bail!("FRONTEND_MANAGER_MISSING"),
        };
        for dir in paths {
            let path = dir.join(entry);
            if path.is_file() {
                return Ok((node, vec![path.to_string_lossy().into_owned()]));
            }
        }
    }
    bail!("FRONTEND_MANAGER_MISSING")
}

fn manager_with_task_path(
    manager: &str,
    paths: Vec<PathBuf>,
    environment: &mut HashMap<String, String>,
) -> Result<(PathBuf, Vec<String>)> {
    let mut task_paths: Vec<_> = environment
        .get("PATH")
        .into_iter()
        .flat_map(|path| std::env::split_paths(path))
        .filter(|dir| dir.is_absolute())
        .collect();
    for dir in paths {
        if !task_paths.contains(&dir) {
            task_paths.push(dir);
        }
    }
    let command = resolve_manager(manager, &task_paths)?;
    // The background host may have a different PATH from the desktop app.
    // 后台宿主的 PATH 可能与桌面应用不同。
    environment.insert(
        "PATH".into(),
        std::env::join_paths(task_paths)?
            .to_string_lossy()
            .into_owned(),
    );
    Ok(command)
}

pub fn manager_command(
    manager: &str,
    environment: &mut HashMap<String, String>,
) -> Result<(PathBuf, Vec<String>)> {
    let paths = manager_paths();
    if cfg!(target_os = "macos") {
        manager_with_task_path(manager, paths, environment)
    } else {
        resolve_manager(manager, &paths)
    }
}
pub fn root(directory: &str) -> Result<PathBuf> {
    let root = Path::new(directory).canonicalize()?;
    if !root.is_dir() {
        bail!("FRONTEND_PROJECT_INVALID");
    }
    Ok(root)
}
fn package(root: &Path) -> Result<serde_json::Value> {
    let path = root.join("package.json");
    let meta = path
        .symlink_metadata()
        .context("FRONTEND_PACKAGE_MISSING")?;
    if !meta.is_file() || meta.len() > 2 * 1024 * 1024 || !path.canonicalize()?.starts_with(root) {
        bail!("FRONTEND_PROJECT_INVALID");
    }
    serde_json::from_slice(&std::fs::read(path)?).context("FRONTEND_PACKAGE_INVALID")
}

fn preferred_manager(root: &Path, value: &serde_json::Value) -> Option<String> {
    if let Some(manager) = value
        .get("packageManager")
        .and_then(|v| v.as_str())
        .and_then(|v| v.split('@').next())
        .filter(|m| ["npm", "pnpm", "yarn", "bun"].contains(m))
    {
        return Some(manager.to_owned());
    }
    [
        ("pnpm-lock.yaml", "pnpm"),
        ("pnpm-workspace.yaml", "pnpm"),
        ("yarn.lock", "yarn"),
        ("bun.lock", "bun"),
        ("bun.lockb", "bun"),
        ("package-lock.json", "npm"),
    ]
    .iter()
    .find(|(file, _)| {
        root.join(file)
            .symlink_metadata()
            .is_ok_and(|m| m.is_file())
    })
    .map(|(_, manager)| (*manager).into())
}

pub fn project_in(base: &Path, root: &Path) -> Result<ProjectInfo> {
    if !root.starts_with(base) {
        bail!("FRONTEND_PROJECT_INVALID");
    }
    let value = package(root)?;
    let scripts = value
        .get("scripts")
        .and_then(|v| v.as_object())
        .map(|v| {
            v.iter()
                .filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.into())))
                .collect()
        })
        .unwrap_or_default();
    let paths = manager_paths();
    let managers: Vec<String> = ["npm", "pnpm", "yarn", "bun"]
        .iter()
        .filter(|m| resolve_manager(m, &paths).is_ok())
        .map(|m| (*m).into())
        .collect();
    let manager = preferred_manager(root, &value)
        .or_else(|| {
            root.ancestors()
                .skip(1)
                .take_while(|dir| dir.starts_with(base))
                .find_map(|dir| preferred_manager(dir, &package(dir).unwrap_or_default()))
        })
        .unwrap_or_else(|| "npm".into());
    Ok(ProjectInfo {
        scripts,
        manager,
        managers,
        node_version: executable("node", &paths)
            .map(|_| "Node.js".into())
            .unwrap_or_default(),
    })
}

pub fn script_arguments(
    manager: &str,
    script: Option<&str>,
    scripts: &BTreeMap<String, String>,
    arguments: &[String],
) -> Result<Vec<String>> {
    if !["npm", "pnpm", "yarn", "bun"].contains(&manager) {
        bail!("FRONTEND_MANAGER_MISSING");
    }
    let Some(script) = script else {
        if !arguments.is_empty() {
            bail!("FRONTEND_SCRIPT_INVALID");
        }
        return Ok(vec!["install".into()]);
    };
    if !scripts.contains_key(script)
        || script.starts_with('-')
        || script.chars().any(char::is_control)
    {
        bail!("FRONTEND_SCRIPT_INVALID");
    }
    let mut args = vec!["run".into(), script.into()];
    if manager == "npm" {
        args.push("--".into());
    }
    args.extend_from_slice(arguments);
    Ok(args)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Temp(PathBuf);
    impl Temp {
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn tempdir() -> Result<Temp> {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&path)?;
        Ok(Temp(path.canonicalize()?))
    }

    #[cfg(unix)]
    #[test]
    fn homebrew_style_npm_finds_node_when_the_host_inherits_a_minimal_path() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        use std::process::Command;

        let temp = tempdir().unwrap();
        let bin = temp.path().join("homebrew/bin");
        let cli = temp
            .path()
            .join("homebrew/lib/node_modules/npm/bin/npm-cli.js");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::create_dir_all(cli.parent().unwrap()).unwrap();
        std::fs::write(&cli, "#!/usr/bin/env node\n").unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
        symlink(&cli, bin.join("npm")).unwrap();
        let node = bin.join("node");
        std::fs::write(&node, "#!/bin/sh\nprintf '%s\\n' \"$2\"\n").unwrap();
        std::fs::set_permissions(&node, std::fs::Permissions::from_mode(0o755)).unwrap();

        let desktop_bin = temp.path().join("desktop bin");
        assert!(resolve_manager("npm", std::slice::from_ref(&desktop_bin)).is_err());
        let desktop_paths = vec![desktop_bin.clone(), bin];
        assert_eq!(resolve_manager("npm", &desktop_paths).unwrap().0, cli);

        let mut environment =
            HashMap::from([("PATH".into(), desktop_bin.to_str().unwrap().into())]);
        let (program, arguments) =
            manager_with_task_path("npm", desktop_paths, &mut environment).unwrap();
        let output = Command::new(program)
            .env_clear()
            .envs(environment)
            .args(arguments)
            .arg("run")
            .output()
            .unwrap();
        assert!(output.status.success(), "{:?}", output);
        assert_eq!(output.stdout, b"run\n");
    }

    #[test]
    fn script_arguments_are_literal_and_package_manager_specific() {
        let scripts = BTreeMap::from([
            ("dev".into(), "vite".into()),
            ("--bad".into(), "bad".into()),
        ]);
        let extra = vec!["literal & %PATH% 中文".into(), "".into()];
        assert_eq!(
            script_arguments("npm", Some("dev"), &scripts, &extra).unwrap(),
            vec!["run", "dev", "--", "literal & %PATH% 中文", ""]
        );
        assert_eq!(
            script_arguments("pnpm", Some("dev"), &scripts, &extra).unwrap(),
            vec!["run", "dev", "literal & %PATH% 中文", ""]
        );
        assert!(script_arguments("npm", Some("missing"), &scripts, &[]).is_err());
        assert!(script_arguments("npm", Some("--bad"), &scripts, &[]).is_err());
        assert!(script_arguments("npm", None, &scripts, &extra).is_err());
        assert_eq!(
            script_arguments("bun", None, &scripts, &[]).unwrap(),
            vec!["install"]
        );
    }
    #[test]
    fn package_manager_precedence_and_script_metadata() {
        let temp = tempdir().unwrap();
        std::fs::write(temp.path().join("package.json"), r#"{"packageManager":"yarn@4.0.0","scripts":{"dev":"vite","build":"vite build","invalid":1}}"#).unwrap();
        std::fs::write(temp.path().join("pnpm-lock.yaml"), "").unwrap();
        let info = project_in(temp.path(), temp.path()).unwrap();
        assert_eq!(info.manager, "yarn");
        assert_eq!(info.scripts.len(), 2);
        std::fs::write(temp.path().join("package.json"), "{}").unwrap();
        assert_eq!(
            project_in(temp.path(), temp.path()).unwrap().manager,
            "pnpm"
        );
        std::fs::remove_file(temp.path().join("pnpm-lock.yaml")).unwrap();
        assert_eq!(project_in(temp.path(), temp.path()).unwrap().manager, "npm");
    }
    #[test]
    fn missing_invalid_and_escaped_package_files_are_rejected() {
        let temp = tempdir().unwrap();
        assert!(project_in(temp.path(), temp.path()).is_err());
        std::fs::write(temp.path().join("package.json"), "invalid").unwrap();
        assert!(project_in(temp.path(), temp.path()).is_err());
        #[cfg(unix)]
        {
            std::fs::remove_file(temp.path().join("package.json")).unwrap();
            let outside = tempdir().unwrap();
            std::fs::write(outside.path().join("package.json"), "{}").unwrap();
            std::os::unix::fs::symlink(
                outside.path().join("package.json"),
                temp.path().join("package.json"),
            )
            .unwrap();
            assert!(project_in(temp.path(), temp.path()).is_err());
        }
        assert!(resolve_manager("npm; echo injected", &[]).is_err());
    }
}

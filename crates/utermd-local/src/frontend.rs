use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
#[derive(Serialize)]
pub struct ProjectInfo {
    pub scripts: BTreeMap<String, String>,
    pub manager: String,
    pub managers: Vec<String>,
    pub node_version: String,
}
fn executable(name: &str) -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?).find_map(|dir| {
        let path = dir.join(format!("{name}{}", if cfg!(windows) { ".exe" } else { "" }));
        path.is_file().then(|| path.canonicalize().ok()).flatten()
    })
}
pub fn manager_command(manager: &str) -> Result<(PathBuf, Vec<String>)> {
    if !["npm", "pnpm", "yarn", "bun"].contains(&manager) {
        bail!("FRONTEND_MANAGER_MISSING");
    }
    if let Some(path) = executable(manager) {
        return Ok((path, vec![]));
    }
    if cfg!(windows) {
        let node = executable("node").context("FRONTEND_MANAGER_MISSING")?;
        let entry = match manager {
            "npm" => "node_modules/npm/bin/npm-cli.js",
            "pnpm" => "node_modules/pnpm/bin/pnpm.cjs",
            "yarn" => "node_modules/yarn/bin/yarn.js",
            _ => bail!("FRONTEND_MANAGER_MISSING"),
        };
        for dir in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
            let path = dir.join(entry);
            if path.is_file() {
                return Ok((node, vec![path.to_string_lossy().into_owned()]));
            }
        }
    }
    bail!("FRONTEND_MANAGER_MISSING")
}
pub fn root(directory: &str) -> Result<PathBuf> {
    let root = Path::new(directory).canonicalize()?;
    if !root.is_dir() {
        bail!("FRONTEND_PROJECT_INVALID");
    }
    Ok(root)
}
pub fn project(root: &Path) -> Result<ProjectInfo> {
    let path = root
        .join("package.json")
        .canonicalize()
        .context("FRONTEND_PACKAGE_MISSING")?;
    if !path.starts_with(root) || path.metadata()?.len() > 2 * 1024 * 1024 {
        bail!("FRONTEND_PROJECT_INVALID");
    }
    let value: serde_json::Value = serde_json::from_slice(&std::fs::read(path)?)?;
    let scripts = value
        .get("scripts")
        .and_then(|v| v.as_object())
        .map(|v| {
            v.iter()
                .filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.into())))
                .collect()
        })
        .unwrap_or_default();
    let managers: Vec<String> = ["npm", "pnpm", "yarn", "bun"]
        .iter()
        .filter(|m| manager_command(m).is_ok())
        .map(|m| (*m).into())
        .collect();
    let preferred = value
        .get("packageManager")
        .and_then(|v| v.as_str())
        .and_then(|v| v.split('@').next())
        .filter(|m| ["npm", "pnpm", "yarn", "bun"].contains(m));
    let manager = preferred.map(str::to_owned).unwrap_or_else(|| {
        [
            ("pnpm-lock.yaml", "pnpm"),
            ("yarn.lock", "yarn"),
            ("bun.lock", "bun"),
            ("bun.lockb", "bun"),
            ("package-lock.json", "npm"),
        ]
        .iter()
        .find(|(f, _)| root.join(f).exists())
        .map(|(_, m)| (*m).into())
        .unwrap_or_else(|| "npm".into())
    });
    Ok(ProjectInfo {
        scripts,
        manager,
        managers,
        node_version: executable("node")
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
        let info = project(temp.path()).unwrap();
        assert_eq!(info.manager, "yarn");
        assert_eq!(info.scripts.len(), 2);
        std::fs::write(temp.path().join("package.json"), "{}").unwrap();
        assert_eq!(project(temp.path()).unwrap().manager, "pnpm");
        std::fs::remove_file(temp.path().join("pnpm-lock.yaml")).unwrap();
        assert_eq!(project(temp.path()).unwrap().manager, "npm");
    }
    #[test]
    fn missing_invalid_and_escaped_package_files_are_rejected() {
        let temp = tempdir().unwrap();
        assert!(project(temp.path()).is_err());
        std::fs::write(temp.path().join("package.json"), "invalid").unwrap();
        assert!(project(temp.path()).is_err());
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
            assert!(project(temp.path()).is_err());
        }
        assert!(manager_command("npm; echo injected").is_err());
    }
}

use anyhow::{bail, Result};
use globset::{GlobBuilder, GlobSet, GlobSetBuilder};
use serde::Serialize;
use std::collections::VecDeque;
use std::fs;
use std::path::{Component, Path, PathBuf};
use utermd_local::frontend::root;

const DEPTH: usize = 8;
const ENTRY_LIMIT: usize = 20_000;
const PACKAGE_LIMIT: usize = 512;

#[derive(Debug, Default, Serialize)]
pub(super) struct Packages {
    pub directories: Vec<String>,
    pub truncated: bool,
}

fn link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    meta.is_symlink()
}

fn manifest(path: &Path) -> Option<Vec<u8>> {
    let meta = path.symlink_metadata().ok()?;
    if link(&meta) || !meta.is_file() || meta.len() > 2 * 1024 * 1024 {
        return None;
    }
    fs::read(path).ok()
}

struct Workspaces {
    members: GlobSet,
    excluded: GlobSet,
    prefixes: Vec<String>,
    root_scripts: bool,
}

impl Workspaces {
    fn read(directory: &Path) -> Self {
        let package = manifest(&directory.join("package.json"))
            .and_then(|data| serde_json::from_slice::<serde_json::Value>(&data).ok())
            .unwrap_or_default();
        let pnpm = manifest(&directory.join("pnpm-workspace.yaml"))
            .and_then(|data| serde_yaml_ng::from_slice::<serde_json::Value>(&data).ok())
            .unwrap_or_default();
        let workspaces = &package["workspaces"];
        let mut members = GlobSetBuilder::new();
        let mut excluded = GlobSetBuilder::new();
        let mut prefixes = Vec::new();
        for pattern in [&pnpm["packages"], &workspaces["packages"], workspaces]
            .into_iter()
            .filter_map(|list| list.as_array())
            .flatten()
            .filter_map(|value| value.as_str())
            .take(256)
        {
            let negative = pattern.starts_with('!');
            let pattern = pattern
                .trim_start_matches('!')
                .trim_start_matches("./")
                .trim_end_matches('/');
            if pattern.is_empty() || pattern.len() > 512 {
                continue;
            }
            let Ok(glob) = GlobBuilder::new(pattern).literal_separator(true).build() else {
                continue;
            };
            if negative {
                excluded.add(glob);
            } else {
                members.add(glob);
                let prefix = pattern
                    .split(['*', '?', '[', '{'])
                    .next()
                    .unwrap_or_default();
                if !prefix.is_empty() {
                    prefixes.push(prefix.to_owned());
                }
            }
        }
        Self {
            members: members.build().unwrap_or_default(),
            excluded: excluded.build().unwrap_or_default(),
            prefixes,
            root_scripts: package["scripts"]
                .as_object()
                .is_some_and(|scripts| scripts.values().any(|s| s.is_string())),
        }
    }

    fn priority(&self, path: &str) -> bool {
        self.members.is_match(path)
            || self
                .prefixes
                .iter()
                .any(|prefix| prefix.starts_with(path) || path.starts_with(prefix))
    }
}

fn ignored(name: &str) -> bool {
    matches!(
        name,
        ".git"
            | ".hg"
            | ".svn"
            | "node_modules"
            | ".pnpm"
            | ".yarn"
            | "bower_components"
            | "target"
            | "dist"
            | "build"
            | "out"
            | "coverage"
            | ".next"
            | ".nuxt"
            | ".output"
            | ".cache"
            | ".turbo"
            | ".venv"
            | "venv"
            | "__pycache__"
            | ".idea"
            | ".vscode"
    )
}

pub(super) fn scan(directory: &Path) -> Result<Packages> {
    let workspace = Workspaces::read(directory);
    let mut packages = Packages::default();
    let mut priority = VecDeque::from([(String::from("."), 0)]);
    let mut other = VecDeque::new();
    let mut visited = 0;
    while let Some((path, depth)) = priority.pop_front().or_else(|| other.pop_front()) {
        let dir = directory.join(&path);
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(e) if depth == 0 => return Err(e.into()),
            Err(_) => {
                packages.truncated = true;
                continue;
            }
        };
        if dir
            .join("package.json")
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && !link(&m))
            && (depth == 0 || !workspace.excluded.is_match(&path))
        {
            packages.directories.push(path.clone());
            if packages.directories.len() >= PACKAGE_LIMIT {
                packages.truncated = true;
                break;
            }
        }
        for entry in entries {
            visited += 1;
            if visited > ENTRY_LIMIT {
                packages.truncated = true;
                break;
            }
            let Ok(entry) = entry else {
                packages.truncated = true;
                continue;
            };
            if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                continue;
            }
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if ignored(&name) || !entry.metadata().is_ok_and(|meta| !link(&meta)) {
                continue;
            }
            if depth >= DEPTH {
                packages.truncated = true;
                continue;
            }
            let child = if depth == 0 {
                name
            } else {
                format!("{path}/{name}")
            };
            let queue = if workspace.priority(&child) {
                &mut priority
            } else {
                &mut other
            };
            queue.push_back((child, depth + 1));
        }
        if visited > ENTRY_LIMIT {
            break;
        }
    }
    packages.directories.sort_by_cached_key(|path| {
        let rank = if path == "." {
            if workspace.root_scripts {
                0
            } else {
                3
            }
        } else if workspace.members.is_match(path) {
            1
        } else {
            2
        };
        (rank, path.clone())
    });
    Ok(packages)
}

// Revalidate before reading metadata and again before each install or launch.
// 读取配置及每次安装或启动前都重新校验目录。
pub(super) fn resolve(directory: &str, relative: Option<&str>) -> Result<(PathBuf, PathBuf)> {
    let base = root(directory)?;
    let mut path = base.clone();
    for component in Path::new(relative.unwrap_or(".")).components() {
        match component {
            Component::CurDir => continue,
            Component::Normal(name) => path.push(name),
            _ => bail!("FRONTEND_OUTSIDE_PROJECT"),
        }
        let meta = path
            .symlink_metadata()
            .map_err(|_| anyhow::anyhow!("FRONTEND_PACKAGE_MISSING"))?;
        if !meta.is_dir() || link(&meta) {
            bail!("FRONTEND_OUTSIDE_PROJECT");
        }
    }
    let path = path.canonicalize()?;
    if !path.starts_with(&base) {
        bail!("FRONTEND_OUTSIDE_PROJECT");
    }
    Ok((base, path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use utermd_local::frontend::project_in;
    fn package(dir: &Path, path: &str, data: &str) {
        fs::create_dir_all(dir.join(path)).unwrap();
        fs::write(dir.join(path).join("package.json"), data).unwrap();
    }

    #[test]
    fn detects_nested_packages_before_python_exit_and_limits_depth() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path();
        fs::write(base.join("main.py"), "").unwrap();
        for path in [
            "node_modules/pkg",
            "dist",
            "app/build/ui",
            ".git/ui",
            "foo/.next",
            "app/src/main/ui",
            "a/b/c/d/e/f/g/h",
            "a/b/c/d/e/f/g/h/i",
        ] {
            package(base, path, "{}");
        }
        let capabilities = super::super::detect(base.to_str().unwrap()).unwrap();
        assert!(capabilities.languages.frontend && capabilities.languages.python);
        assert_eq!(
            capabilities.frontend_packages.directories,
            ["a/b/c/d/e/f/g/h", "app/src/main/ui"]
        );
        assert!(capabilities.frontend_packages.truncated);
        let (root, sub) = resolve(base.to_str().unwrap(), Some("a/b/c/d/e/f/g/h/i")).unwrap();
        assert!(project_in(&root, &sub).is_ok());
    }

    #[test]
    fn workspace_patterns_rank_members_and_resolve_nearest_manager() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path();
        package(
            base,
            ".",
            r#"{"workspaces":{"packages":["apps/*","!apps/private"]},"packageManager":"yarn@4"}"#,
        );
        fs::write(
            base.join("pnpm-workspace.yaml"),
            "packages:\n  - 'tools/**'\n  - '!**/example'\n",
        )
        .unwrap();
        for path in [
            "apps/ui",
            "apps/private",
            "apps/ui/nested",
            "tools/one/web",
            "tools/example",
            "aaa",
        ] {
            package(base, path, r#"{"scripts":{"dev":"vite"}} "#);
        }
        assert_eq!(
            scan(base).unwrap().directories,
            ["apps/ui", "tools/one/web", "aaa", "apps/ui/nested", "."]
        );
        let (root, sub) = resolve(base.to_str().unwrap(), Some("apps/ui")).unwrap();
        let info = project_in(&root, &sub).unwrap();
        assert_eq!(info.manager, "yarn");
        assert_eq!(info.scripts["dev"], "vite");
        fs::write(sub.join("pnpm-lock.yaml"), "").unwrap();
        assert_eq!(project_in(&root, &sub).unwrap().manager, "pnpm");
        package(
            base,
            ".",
            r#"{"workspaces":["tools/*/web"],"scripts":{"dev":"custom"}}"#,
        );
        fs::remove_file(base.join("pnpm-workspace.yaml")).unwrap();
        assert_eq!(
            &scan(base).unwrap().directories[..2],
            [".", "tools/one/web"]
        );
    }

    #[test]
    fn manual_and_replaced_paths_cannot_escape_the_project() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path();
        let directory = base.to_str().unwrap();
        let outside = tempfile::tempdir().unwrap();
        package(outside.path(), ".", "{}");
        assert!(resolve(directory, Some("../other")).is_err());
        assert!(resolve(directory, Some(outside.path().to_str().unwrap())).is_err());
        package(base, "web", "{}");
        assert!(resolve(directory, Some("web")).is_ok());
        fs::rename(base.join("web"), base.join("moved")).unwrap();
        assert!(resolve(directory, Some("web")).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(outside.path(), base.join("web")).unwrap();
            assert!(resolve(directory, Some("web")).is_err());
            assert_eq!(scan(base).unwrap().directories, ["moved"]);
        }
    }
}

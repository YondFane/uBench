use anyhow::Result;
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct RunCapabilities {
    pub java: bool,
    pub python: bool,
    pub frontend: bool,
    pub truncated: bool,
}

pub fn detect(directory: &Path) -> Result<RunCapabilities> {
    let root = directory.canonicalize()?;
    let entries = std::fs::read_dir(&root)?;
    let root_file = |name: &str| {
        std::fs::symlink_metadata(root.join(name)).is_ok_and(|metadata| metadata.is_file())
    };
    let mut result = RunCapabilities {
        java: root_file("pom.xml"),
        frontend: root_file("package.json"),
        ..RunCapabilities::default()
    };
    let mut pending = vec![];
    let mut visited = 0;
    fn scan(
        entries: std::fs::ReadDir,
        depth: usize,
        pending: &mut Vec<(std::path::PathBuf, usize)>,
        visited: &mut usize,
        result: &mut RunCapabilities,
    ) -> Result<()> {
        for entry in entries {
            *visited += 1;
            if *visited > 2000 {
                result.truncated = true;
                break;
            }
            let entry = entry?;
            let kind = entry.file_type()?;
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if kind.is_symlink() {
                continue;
            }
            if kind.is_file() {
                if depth == 0 {
                    result.java |= name == "pom.xml";
                    result.frontend |= name == "package.json";
                }
                result.python |= name.ends_with(".py")
                    || (depth == 0
                        && ([
                            "pyproject.toml",
                            "setup.py",
                            "setup.cfg",
                            "Pipfile",
                            "poetry.lock",
                            "uv.lock",
                            "environment.yml",
                            ".python-version",
                        ]
                        .contains(&name.as_ref())
                            || (name.starts_with("requirements") && name.ends_with(".txt"))));
            } else if kind.is_dir()
                && ![
                    ".git",
                    "node_modules",
                    "target",
                    "dist",
                    "build",
                    "venv",
                    ".venv",
                    "__pycache__",
                    ".idea",
                    ".vscode",
                ]
                .contains(&name.as_ref())
            {
                if depth < 4 {
                    pending.push((entry.path(), depth + 1));
                } else {
                    result.truncated = true;
                }
            }
        }
        Ok(())
    }
    scan(entries, 0, &mut pending, &mut visited, &mut result)?;
    while let Some((path, depth)) = pending.pop() {
        if visited > 2000 || result.python {
            break;
        }
        scan(
            std::fs::read_dir(path)?,
            depth,
            &mut pending,
            &mut visited,
            &mut result,
        )?;
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mixed_roots_worktrees_and_dependency_directories_are_independent() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(root.join("node_modules/dependency")).unwrap();
        std::fs::write(root.join("node_modules/dependency/main.py"), "").unwrap();
        assert_eq!(detect(&root).unwrap(), RunCapabilities::default());
        std::fs::write(root.join("pom.xml"), "").unwrap();
        std::fs::write(root.join("package.json"), "{}").unwrap();
        std::fs::create_dir_all(root.join("src/package")).unwrap();
        std::fs::write(root.join("src/package/main.py"), "").unwrap();
        let info = detect(&root).unwrap();
        assert!(info.java && info.python && info.frontend);
        std::fs::create_dir_all(root.join("worktree")).unwrap();
        std::fs::write(root.join("worktree/pyproject.toml"), "").unwrap();
        let info = detect(&root.join("worktree")).unwrap();
        assert!(info.python && !info.java && !info.frontend);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn deep_sources_report_an_incomplete_scan() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let deep = root.join("a/b/c/d/e");
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(deep.join("main.py"), "").unwrap();
        let info = detect(&root).unwrap();
        assert!(!info.python && info.truncated);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn python_manifests_enable_empty_projects_and_symlinks_are_not_followed() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("requirements-dev.txt"), "").unwrap();
        assert!(detect(&root).unwrap().python);
        std::fs::remove_file(root.join("requirements-dev.txt")).unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("/", root.join("outside")).unwrap();
            assert_eq!(detect(&root).unwrap(), RunCapabilities::default());
        }
        assert!(detect(&root.join("missing")).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}

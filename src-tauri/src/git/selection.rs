use super::{
    git_command, load_diff, revision, root, run, run_command_with_input, text, Change, Diff, LIMIT,
};
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Serialize)]
pub(crate) struct SelectionChange {
    #[serde(flatten)]
    change: Change,
    before: Option<String>,
    after: Option<String>,
}

struct FileVersion {
    path: String,
    commit: String,
    mode: String,
    object: String,
}

type FileChange = (Option<FileVersion>, Option<FileVersion>);
const INVALID_HISTORY: &str = "无法读取所选提交的文件变更。";

fn apply_commit(files: &mut BTreeMap<String, FileChange>, changes: &mut Vec<FileChange>) {
    // Read each old path before adding the new paths from the same commit.
    // 先读取同一提交的所有旧路径，再写入新路径。
    for (before, after) in changes.iter_mut() {
        let path = &before.as_ref().or(after.as_ref()).unwrap().path;
        if let Some((earliest, _)) = files.remove(path) {
            *before = earliest;
        }
    }
    for (before, after) in changes.drain(..) {
        if let Some(version) = after.as_ref().or(before.as_ref()) {
            let path = version.path.clone();
            if after.is_some() || !files.contains_key(&path) {
                files.insert(path, (before, after));
            }
        }
    }
}

fn selected_files(directory: &str, commits: &[String]) -> Result<Vec<SelectionChange>, String> {
    if commits.len() < 2
        || commits.iter().any(|id| {
            !matches!(id.len(), 40 | 64) || !id.bytes().all(|byte| byte.is_ascii_hexdigit())
        })
    {
        return Err(INVALID_HISTORY.into());
    }

    let refs = commits.iter().rev().cloned().collect::<Vec<_>>().join("\n") + "\n";
    let output = run_command_with_input(
        git_command(
            directory,
            &[
                "log",
                "--no-walk=unsorted",
                "--root",
                "--diff-merges=first-parent",
                "--no-show-signature",
                "--no-notes",
                "--no-ext-diff",
                "--no-textconv",
                "--no-abbrev",
                "--format=%x00%H%x00%P",
                "--raw",
                "--find-renames",
                "-l1000",
                "-r",
                "-z",
                "--stdin",
            ],
        ),
        Some(refs.into_bytes()),
    )?;
    if output.len() > LIMIT {
        return Err("文件列表过大，请在终端中查看。".into());
    }
    let output = std::str::from_utf8(&output).map_err(|_| "Git 路径包含无法显示的字符。")?;
    let mut fields = output.split_terminator('\0');
    let mut files = BTreeMap::new();
    let mut changes = Vec::new();
    let mut commit = "";
    let mut parent = "";
    while let Some(field) = fields.next() {
        if field.is_empty() {
            apply_commit(&mut files, &mut changes);
            commit = fields.next().ok_or(INVALID_HISTORY)?;
            parent = fields
                .next()
                .ok_or(INVALID_HISTORY)?
                .split_whitespace()
                .next()
                .unwrap_or("");
            continue;
        }
        let mut parts = field
            .trim_start_matches(['\n', '\r'])
            .strip_prefix(':')
            .ok_or(INVALID_HISTORY)?
            .split_whitespace();
        let old_mode = parts.next().ok_or(INVALID_HISTORY)?;
        let new_mode = parts.next().ok_or(INVALID_HISTORY)?;
        let old_object = parts.next().ok_or(INVALID_HISTORY)?;
        let new_object = parts.next().ok_or(INVALID_HISTORY)?;
        let status = parts.next().ok_or(INVALID_HISTORY)?;
        let old_path = fields.next().ok_or(INVALID_HISTORY)?;
        let new_path = if status.starts_with(['R', 'C']) {
            fields.next().ok_or(INVALID_HISTORY)?
        } else {
            old_path
        };
        let before = (old_mode != "000000" && !status.starts_with('C')).then(|| FileVersion {
            path: old_path.into(),
            commit: parent.into(),
            mode: old_mode.into(),
            object: old_object.into(),
        });
        let after = (new_mode != "000000").then(|| FileVersion {
            path: new_path.into(),
            commit: commit.into(),
            mode: new_mode.into(),
            object: new_object.into(),
        });
        if before.is_none() && after.is_none() {
            return Err(INVALID_HISTORY.into());
        }
        changes.push((before, after));
    }
    apply_commit(&mut files, &mut changes);

    Ok(files
        .into_iter()
        .filter_map(|(path, (before, after))| {
            let (index, original) = match (&before, &after) {
                (None, Some(_)) => ("A", None),
                (Some(_), None) => ("D", None),
                (Some(before), Some(after)) if before.path != after.path => {
                    ("R", Some(before.path.clone()))
                }
                (Some(before), Some(after))
                    if before.object != after.object || before.mode != after.mode =>
                {
                    ("M", None)
                }
                _ => return None,
            };
            Some(SelectionChange {
                change: Change {
                    path,
                    original,
                    index: index.into(),
                    working: " ".into(),
                },
                before: before.map(|version| version.commit),
                after: after.map(|version| version.commit),
            })
        })
        .collect())
}

fn selection_patch(
    directory: &str,
    before: Option<&str>,
    after: Option<&str>,
    path: &str,
    original: Option<&str>,
    context: &str,
) -> Result<Vec<u8>, String> {
    let root = root(directory)?;
    let before = before.map(|id| revision(&root, id)).transpose()?;
    let after = after.map(|id| revision(&root, id)).transpose()?;
    let diff_args = [
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--diff-algorithm=histogram",
        context,
    ];
    let mut args = diff_args.to_vec();
    if let (Some(before), Some(after), Some(original)) = (&before, &after, original) {
        let old = format!("{before}:{original}");
        let new = format!("{after}:{path}");
        args.extend([&old, &new, "--"]);
        if let Ok(bytes) = run(&root, &args) {
            if !bytes.is_empty() {
                return Ok(bytes);
            }
            let name = |path: &str| serde_json::to_string(path).unwrap_or_default();
            let patch = format!("rename from {}\nrename to {}", name(original), name(path));
            return Ok(patch.into_bytes());
        }
        // Gitlinks may name commits absent from this repository's object store.
        // 子模块引用的提交可能不在当前仓库的对象库中。
        args = diff_args.to_vec();
        args.extend(["--find-renames", before, after, "--", original, path]);
        return run(&root, &args);
    }
    let empty_tree = if before.is_none() || after.is_none() {
        text(run_command_with_input(
            git_command(&root, &["hash-object", "-t", "tree", "--stdin"]),
            Some(Vec::new()),
        )?)
    } else {
        String::new()
    };
    args.extend([
        before.as_deref().unwrap_or(&empty_tree),
        after.as_deref().unwrap_or(&empty_tree),
        "--",
        path,
    ]);
    run(&root, &args)
}

#[tauri::command]
pub(crate) async fn git_selection_files(
    directory: String,
    commits: Vec<String>,
) -> Result<Vec<SelectionChange>, String> {
    tauri::async_runtime::spawn_blocking(move || selected_files(&directory, &commits))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn git_selection_diff(
    directory: String,
    before: Option<String>,
    after: Option<String>,
    path: String,
    original: Option<String>,
    full_file: Option<bool>,
) -> Result<Diff, String> {
    tauri::async_runtime::spawn_blocking(move || {
        load_diff(full_file.unwrap_or_default(), |context| {
            selection_patch(
                &directory,
                before.as_deref(),
                after.as_deref(),
                &path,
                original.as_deref(),
                context,
            )
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn selection_diff(
        directory: &str,
        before: Option<&str>,
        after: Option<&str>,
        path: &str,
        original: Option<&str>,
    ) -> Result<Diff, String> {
        load_diff(true, |context| {
            selection_patch(directory, before, after, path, original, context)
        })
    }

    #[test]
    fn combines_selected_file_versions_without_unselected_paths() {
        let fixture = tempfile::tempdir().unwrap();
        let directory = fixture.path().to_str().unwrap();
        let git = |args: &[&str]| text(run(directory, args).unwrap());
        let write = |name: &str, value: &str| {
            std::fs::write(fixture.path().join(name), value).unwrap();
        };
        let commit = |subject: &str| {
            git(&["add", "-A"]);
            git(&[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "-c",
                "commit.gpgSign=false",
                "commit",
                "-qm",
                subject,
            ]);
            git(&["rev-parse", "HEAD"])
        };
        git(&["init", "-q"]);
        write("same.txt", "before\n");
        write("old.txt", "rename me\nshared content\n");
        write("removed.txt", "remove me\n");
        write("restored.txt", "original\n");
        let base = commit("Base");
        write("same.txt", "first\n");
        write("temp.txt", "only temporary\n");
        write("restored.txt", "temporary edit\n");
        git(&["mv", "old.txt", "intermediate.txt"]);
        let first = commit("First selected");
        write("unselected.txt", "outside the selection\n");
        write("same.txt", "between\n");
        let middle = commit("Unselected");
        write("same.txt", "last\n");
        write("added.txt", "new\n");
        write("old.txt", "a separate file under the old name\n");
        write("restored.txt", "original\n");
        git(&["rm", "temp.txt", "removed.txt"]);
        git(&["mv", "intermediate.txt", "new.txt"]);
        let last = commit("Last selected");

        let selected = selected_files(directory, &[last.clone(), first.clone()]).unwrap();
        let paths: Vec<_> = selected
            .iter()
            .map(|file| file.change.path.as_str())
            .collect();
        assert_eq!(
            paths,
            ["added.txt", "new.txt", "old.txt", "removed.txt", "same.txt"]
        );
        let file = |path: &str| {
            selected
                .iter()
                .find(|file| file.change.path == path)
                .unwrap()
        };
        let read_diff = |file: &SelectionChange| {
            selection_diff(
                directory,
                file.before.as_deref(),
                file.after.as_deref(),
                &file.change.path,
                file.change.original.as_deref(),
            )
            .unwrap()
            .text
        };
        assert_eq!(file("same.txt").before.as_deref(), Some(base.as_str()));
        assert_eq!(file("same.txt").after.as_deref(), Some(last.as_str()));
        let combined = read_diff(file("same.txt"));
        assert!(
            combined.contains("-before") && combined.contains("+last"),
            "{combined}"
        );
        assert!(!combined.contains("between"), "{combined}");
        assert_eq!(file("new.txt").change.original.as_deref(), Some("old.txt"));
        let rename = read_diff(file("new.txt"));
        assert!(
            rename.contains("rename from") && !rename.contains("separate file"),
            "{rename}"
        );
        assert!(read_diff(file("added.txt")).contains("+new"));
        assert!(read_diff(file("removed.txt")).contains("-remove me"));
        assert!(read_diff(file("old.txt")).contains("+a separate file"));
        assert!(
            selected_files(directory, &[last.clone(), middle, first.clone()])
                .unwrap()
                .iter()
                .any(|file| file.change.path == "unselected.txt")
        );
        let root_selection = selected_files(directory, &[first, base]).unwrap();
        assert!(root_selection.iter().all(|file| file.before.is_none()));
        assert!(read_diff(&root_selection[0]).contains("new file mode"));
    }
}

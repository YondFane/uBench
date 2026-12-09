use super::{revision, root, run, LIMIT};

fn range(value: &str) -> Option<(i64, i64)> {
    let (start, count) = value.split_once(',').unwrap_or((value, "1"));
    Some((start.parse().ok()?, count.parse().ok()?))
}

fn working_line(patch: &str, line: u32) -> u32 {
    let line = i64::from(line);
    let mut shift = 0;
    for hunk in patch.lines().filter_map(|row| row.strip_prefix("@@ -")) {
        let Some((before, rest)) = hunk.split_once(" +") else {
            continue;
        };
        let Some((after, _)) = rest.split_once(" @@") else {
            continue;
        };
        let (Some((old_start, old_count)), Some((new_start, new_count))) =
            (range(before), range(after))
        else {
            continue;
        };
        let old_first = old_start + i64::from(old_count == 0);
        let new_first = new_start + i64::from(new_count == 0);
        if line < old_first {
            break;
        }
        if line < old_first + old_count {
            return (new_first + (line - old_first).min((new_count - 1).max(0))).max(1) as u32;
        }
        shift = new_first + new_count - old_first - old_count;
    }
    (line + shift).clamp(1, i64::from(u32::MAX)) as u32
}

fn source_line(
    directory: &str,
    path: &str,
    line: u32,
    reference: Option<&str>,
    from_index: bool,
) -> Result<u32, String> {
    let directory = root(directory)?;
    let (_, file) =
        crate::files::resolve(&directory, path).map_err(|_| "无法打开工作区中的源文件。")?;
    if !file.is_file() {
        return Err("无法打开工作区中的源文件。".into());
    }
    if reference.is_none() && !from_index {
        return Ok(line.max(1));
    }
    let base = reference
        .map(|reference| revision(&directory, reference))
        .transpose()?;
    let mut args = vec![
        "diff",
        "--unified=0",
        "--inter-hunk-context=0",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--no-renames",
    ];
    if let Some(base) = base.as_deref() {
        args.push(base);
    }
    args.extend(["--", path]);

    let patch = run(&directory, &args)?;
    if patch.len() > LIMIT {
        return Err("源文件差异过大，无法定位行号。".into());
    }
    Ok(working_line(&String::from_utf8_lossy(&patch), line))
}

#[tauri::command]
pub(crate) async fn git_source_line(
    directory: String,
    path: String,
    line: u32,
    reference: Option<String>,
    from_index: bool,
) -> Result<u32, String> {
    tauri::async_runtime::spawn_blocking(move || {
        source_line(&directory, &path, line, reference.as_deref(), from_index)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_the_index_and_historical_commit_to_the_current_checkout() {
        let temp = tempfile::tempdir().unwrap();
        let directory = temp.path().to_str().unwrap();
        let file = temp.path().join("space name.txt");
        run(directory, &["init", "-q"]).unwrap();
        std::fs::write(&file, "first\nsecond\nthird\n").unwrap();
        run(directory, &["add", "--", "space name.txt"]).unwrap();
        run(
            directory,
            &[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-qm",
                "Base",
            ],
        )
        .unwrap();
        std::fs::write(&file, "staged\nfirst\nsecond\nthird\n").unwrap();
        run(directory, &["add", "--", "space name.txt"]).unwrap();
        std::fs::write(&file, "working\nstaged\nfirst\nthird\n").unwrap();
        assert_eq!(
            source_line(directory, "space name.txt", 2, None, true).unwrap(),
            3
        );
        assert_eq!(
            source_line(directory, "space name.txt", 1, Some("HEAD"), false).unwrap(),
            3
        );
        assert_eq!(
            source_line(directory, "space name.txt", 2, Some("HEAD"), false).unwrap(),
            4
        );
        assert_eq!(
            source_line(directory, "space name.txt", 3, None, false).unwrap(),
            3
        );
        assert!(source_line(directory, "../outside", 3, None, false).is_err());
        assert!(source_line(directory, "missing.txt", 3, None, false).is_err());
    }
}

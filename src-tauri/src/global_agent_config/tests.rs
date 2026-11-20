use super::*;
use std::path::Path;
use tempfile::TempDir;

pub(super) fn fixture(path: &Path) -> Store {
    let path = path.canonicalize().unwrap();
    Store::new(
        Roots {
            claude: path.join("claude-config"),
            codex: path.join("codex-home"),
            agents: path.join(".agents"),
        },
        path.join("data/history"),
    )
}

pub(super) fn key(area: Area, name: &str) -> Key {
    Key {
        area,
        name: name.to_owned(),
    }
}

fn put(path: &Path, bytes: impl AsRef<[u8]>) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

fn manifest(name: &str) -> String {
    format!("---\nname: {name}\ndescription: |\n  Example with Unicode 示例\n---\n\n# Example\n")
}

#[test]
fn global_discovery_and_readonly_locations() {
    let temp = TempDir::new().unwrap();
    let store = fixture(temp.path());
    let roots = &store.roots;
    let claude = key(Area::ClaudeMemory, "CLAUDE.md");
    let rules = key(Area::ClaudeRule, "nested/规则.md");
    let codex = key(Area::CodexInstructions, "AGENTS.md");
    let override_key = key(Area::CodexOverride, "AGENTS.override.md");
    let synced = key(Area::ClaudeSyncedSkill, "sample");
    let legacy = key(Area::CodexLegacySkill, "sample");
    let current = key(Area::CodexSkill, "sample");
    for rule in [&claude, &rules, &codex, &override_key] {
        put(&roots.resolve(rule).unwrap(), "instruction");
    }
    for skill in [&synced, &legacy, &current] {
        put(
            &roots.resolve(skill).unwrap().join("SKILL.md"),
            manifest("sample"),
        );
    }
    put(&temp.path().join("project/AGENTS.md"), "project");
    put(&roots.codex.join("auth.json"), "secret");
    let result = roots.list(Vec::new());
    assert_eq!(result.resources.len(), 7);
    assert!(result.warnings.is_empty());
    for item in &result.resources {
        assert_eq!(item.read_only, item.key.area.read_only());
        assert_eq!(item.path, roots.resolve(&item.key).unwrap());
    }
    for locked in [synced, legacy] {
        let denied = mutate(
            &store,
            locked,
            Mutation::Delete {
                expected: "stale".into(),
            },
            None,
        );
        assert!(matches!(
            denied,
            Err(Error {
                code: "readonly",
                ..
            })
        ));
    }
    for (area, value) in [
        (Area::ClaudeSkill, "synced"),
        (Area::ClaudeSkill, "SYNCED"),
        (Area::ClaudeSkill, "nested/skill"),
        (Area::ClaudeRule, "../outside.md"),
        (Area::ClaudeRule, "dir/../outside.md"),
        (Area::ClaudeRule, "NUL.md"),
        (Area::ClaudeRule, "dir\\outside.md"),
        (Area::ClaudeRule, "/outside.md"),
        (Area::CodexInstructions, "auth.json"),
    ] {
        assert!(roots.resolve(&key(area, value)).is_err(), "{value}");
    }
}

#[test]
fn inventory_lists_most_recent_skill_manifests_and_rules_first() {
    use std::{fs::FileTimes, time::Duration};

    let temp = TempDir::new().unwrap();
    let store = fixture(temp.path());
    let roots = &store.roots;
    let skill = roots.resolve(&key(Area::CodexSkill, "zulu")).unwrap();
    let manifest_path = skill.join("SKILL.md");
    let companion = skill.join("notes.txt");
    let rule = roots.resolve(&key(Area::ClaudeRule, "alpha.md")).unwrap();
    let instructions = roots
        .resolve(&key(Area::CodexInstructions, "AGENTS.md"))
        .unwrap();
    let write_at = |path: &Path, text: &str, seconds: u64| {
        put(path, text);
        fs::OpenOptions::new()
            .write(true)
            .open(path)
            .unwrap()
            .set_times(FileTimes::new().set_modified(
                SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000 + seconds),
            ))
            .unwrap();
    };

    write_at(&manifest_path, &manifest("zulu"), 1);
    write_at(&companion, "more recent companion", 10);
    write_at(&rule, "same time as the skill", 1);
    write_at(&instructions, "most recent", 5);
    let keys = || {
        roots
            .list(Vec::new())
            .resources
            .into_iter()
            .map(|item| item.key)
            .collect::<Vec<_>>()
    };
    let skill_key = key(Area::CodexSkill, "zulu");
    let rule_key = key(Area::ClaudeRule, "alpha.md");
    let instructions_key = key(Area::CodexInstructions, "AGENTS.md");
    assert_eq!(
        keys(),
        [
            instructions_key.clone(),
            rule_key.clone(),
            skill_key.clone()
        ]
    );
    write_at(&manifest_path, &manifest("zulu"), 6);
    assert_eq!(keys(), [skill_key, instructions_key, rule_key]);
}

#[test]
fn edit_all_files_and_restore_byte_for_byte() {
    let temp = TempDir::new().unwrap();
    let store = fixture(temp.path());
    let key = key(Area::CodexSkill, "sample");
    let path = store.roots.resolve(&key).unwrap();
    let content = manifest("sample");
    let created = mutate(
        &store,
        key.clone(),
        Mutation::Create {
            content: content.clone(),
        },
        None,
    )
    .unwrap();
    assert_eq!(
        created.document.unwrap().content.as_deref(),
        Some(content.as_str())
    );
    assert!(matches!(
        mutate(
            &store,
            key.clone(),
            Mutation::Create {
                content: String::new()
            },
            None
        ),
        Err(Error { code: "exists", .. })
    ));
    let script = path.join("scripts/setup.sh");
    let binary = path.join("assets/asset.bin");
    let raw_bytes = [0, 1, 255];
    put(&script, b"\xef\xbb\xbf#!/bin/sh\r\n");
    put(&binary, raw_bytes);
    fs::create_dir(path.join("empty")).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&script, fs::Permissions::from_mode(0o751)).unwrap();
    }
    let before = store.read(&key, &path).unwrap().unwrap().fingerprint();
    let next = format!("{content}\nnew line");
    let saved = mutate(
        &store,
        key.clone(),
        Mutation::Save {
            expected: before.clone(),
            edits: BTreeMap::from([
                ("SKILL.md".into(), next.clone()),
                (
                    "scripts/setup.sh".into(),
                    "\u{feff}#!/bin/sh\r\nexit 0\r\n".into(),
                ),
            ]),
        },
        Some("SKILL.md".into()),
    )
    .unwrap()
    .document
    .unwrap();
    assert_eq!(saved.content.as_deref(), Some(next.as_str()));
    assert_eq!(fs::read(&binary).unwrap(), raw_bytes);
    assert!(path.join("empty").is_dir());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(&script).unwrap().permissions().mode() & 0o777,
            0o751
        );
    }
    assert!(saved
        .files
        .iter()
        .any(|file| file.path == "assets/asset.bin" && !file.editable && file.size == 3));
    let delete = mutate(
        &store,
        key.clone(),
        Mutation::Delete {
            expected: saved.fingerprint.clone(),
        },
        None,
    )
    .unwrap();
    assert!(delete.document.is_none());
    assert!(!path.exists());
    let backup = store.history().unwrap().remove(0);
    let live = mutate(
        &store,
        key.clone(),
        Mutation::Restore {
            expected: None,
            record: serde_json::to_value(backup).unwrap()["id"]
                .as_str()
                .unwrap()
                .into(),
        },
        None,
    )
    .unwrap()
    .document
    .unwrap();
    assert_eq!(live.fingerprint, saved.fingerprint);
    assert_eq!(fs::read(&binary).unwrap(), raw_bytes);
    assert_eq!(
        fs::read(&script).unwrap(),
        b"\xef\xbb\xbf#!/bin/sh\r\nexit 0\r\n"
    );
    assert!(store.history().unwrap().iter().any(|record| store
        .backup(
            &key,
            serde_json::to_value(record).unwrap()["id"]
                .as_str()
                .unwrap()
        )
        .unwrap()
        .is_some_and(|snapshot| snapshot.fingerprint() == before)));
}

#[test]
fn stale_and_invalid_changes_keep_external_content() {
    let temp = TempDir::new().unwrap();
    let store = fixture(temp.path());
    let key = key(Area::ClaudeSkill, "sample");
    let path = store.roots.resolve(&key).unwrap();
    put(&path.join("SKILL.md"), manifest("sample"));
    let snapshot = store.read(&key, &path).unwrap().unwrap();
    let companion = path.join("notes.txt");
    put(&companion, "external");
    let invalid = mutate(
        &store,
        key.clone(),
        Mutation::Save {
            expected: snapshot.fingerprint(),
            edits: BTreeMap::from([("SKILL.md".into(), manifest("sample"))]),
        },
        None,
    );
    assert!(matches!(
        invalid,
        Err(Error {
            code: "conflict",
            ..
        })
    ));
    let snapshot = store.read(&key, &path).unwrap().unwrap();
    let invalid = mutate(
        &store,
        key.clone(),
        Mutation::Save {
            expected: snapshot.fingerprint(),
            edits: BTreeMap::from([("SKILL.md".into(), manifest("different"))]),
        },
        None,
    );
    assert!(matches!(
        invalid,
        Err(Error {
            code: "manifest",
            ..
        })
    ));
    assert_eq!(fs::read_to_string(&companion).unwrap(), "external");
    assert!(store.history().unwrap().is_empty());
}

#[cfg(unix)]
#[test]
fn linked_directories_and_auxiliary_files_cannot_be_written() {
    use std::os::unix::fs::symlink;
    let temp = TempDir::new().unwrap();
    let store = fixture(temp.path());
    let key = key(Area::CodexSkill, "sample");
    let path = store.roots.resolve(&key).unwrap();
    let source = temp.path().join("project");
    put(&source.join("SKILL.md"), manifest("sample"));
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    symlink(&source, &path).unwrap();
    let results = store.roots.list(Vec::new());
    assert_eq!(results.resources[0].read_only, Some("linked"));
    assert!(matches!(
        store.read(&key, &path),
        Err(Error { code: "linked", .. })
    ));
    let denied = mutate(
        &store,
        key.clone(),
        Mutation::Delete {
            expected: "stale".into(),
        },
        None,
    );
    assert!(matches!(denied, Err(Error { code: "linked", .. })));
    fs::remove_file(&path).unwrap();
    put(&path.join("SKILL.md"), manifest("sample"));
    symlink(&source, path.join("linked")).unwrap();
    assert!(matches!(
        store.read(&key, &path),
        Err(Error { code: "linked", .. })
    ));
    assert_eq!(
        fs::read_to_string(source.join("SKILL.md")).unwrap(),
        manifest("sample")
    );
}

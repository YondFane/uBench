// SPDX-License-Identifier: MIT
// Global paths adapted from SkillDock. See NOTICE.
// 全局路径改编自 SkillDock，见 NOTICE。
mod snapshot;
mod store;
#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};
use snapshot::{linked, metadata, relative, safe_path, valid_name, Snapshot};
use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::SystemTime,
};
use store::{Action, Record, Store};
use tauri::{AppHandle, Manager};

#[derive(Debug, Serialize)]
pub(crate) struct Error {
    code: &'static str,
    detail: Option<String>,
}
type Result<T> = std::result::Result<T, Error>;

fn error(code: &'static str) -> Error {
    Error { code, detail: None }
}

impl From<io::Error> for Error {
    fn from(reason: io::Error) -> Self {
        Self {
            code: "io",
            detail: Some(reason.to_string()),
        }
    }
}

impl From<serde_json::Error> for Error {
    fn from(reason: serde_json::Error) -> Self {
        Self {
            code: "history",
            detail: Some(reason.to_string()),
        }
    }
}

#[derive(Default)]
pub(crate) struct AgentConfigState {
    active: AtomicBool,
    operations: Mutex<()>,
}

impl AgentConfigState {
    pub(crate) fn active(&self) -> bool {
        self.active.load(Ordering::SeqCst)
    }
}

#[tauri::command]
pub(crate) fn agent_config_guard(app: AppHandle, active: bool) {
    app.state::<AgentConfigState>()
        .active
        .store(active, Ordering::SeqCst);
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Area {
    ClaudeSkill,
    ClaudeDisabledSkill,
    ClaudeSyncedSkill,
    ClaudeMemory,
    ClaudeRule,
    CodexSkill,
    CodexDisabledSkill,
    CodexLegacySkill,
    CodexInstructions,
    CodexOverride,
}

impl Area {
    const ALL: [Self; 10] = [
        Self::ClaudeSkill,
        Self::ClaudeDisabledSkill,
        Self::ClaudeSyncedSkill,
        Self::ClaudeMemory,
        Self::ClaudeRule,
        Self::CodexSkill,
        Self::CodexDisabledSkill,
        Self::CodexLegacySkill,
        Self::CodexInstructions,
        Self::CodexOverride,
    ];

    fn skill(self) -> bool {
        matches!(
            self,
            Self::ClaudeSkill
                | Self::ClaudeDisabledSkill
                | Self::ClaudeSyncedSkill
                | Self::CodexSkill
                | Self::CodexDisabledSkill
                | Self::CodexLegacySkill
        )
    }

    fn disabled(self) -> bool {
        matches!(self, Self::ClaudeDisabledSkill | Self::CodexDisabledSkill)
    }

    fn reserved(self, name: &str) -> bool {
        matches!(self, Self::ClaudeSkill | Self::ClaudeDisabledSkill)
            && name.eq_ignore_ascii_case("synced")
    }

    fn built_in(self) -> Option<&'static str> {
        match self {
            Self::ClaudeMemory => Some("CLAUDE.md"),
            Self::CodexInstructions => Some("AGENTS.md"),
            Self::CodexOverride => Some("AGENTS.override.md"),
            _ => None,
        }
    }

    fn read_only(self) -> Option<&'static str> {
        match self {
            Self::ClaudeSyncedSkill => Some("synced"),
            Self::CodexLegacySkill => Some("legacy"),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Key {
    area: Area,
    name: String,
}

impl Key {
    fn counterpart(&self) -> Option<Key> {
        let area = match self.area {
            Area::ClaudeSkill => Area::ClaudeDisabledSkill,
            Area::ClaudeDisabledSkill => Area::ClaudeSkill,
            Area::CodexSkill => Area::CodexDisabledSkill,
            Area::CodexDisabledSkill => Area::CodexSkill,
            _ => return None,
        };
        Some(Key {
            area,
            name: self.name.clone(),
        })
    }

    fn single_name(&self) -> &str {
        self.name.rsplit('/').next().unwrap_or(&self.name)
    }

    fn primary(&self) -> &str {
        if self.area.skill() {
            "SKILL.md"
        } else {
            self.single_name()
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Resource {
    key: Key,
    path: PathBuf,
    read_only: Option<&'static str>,
}

fn file_modified(info: &fs::Metadata) -> Option<SystemTime> {
    if info.is_file() && !linked(info) {
        info.modified().ok()
    } else {
        None
    }
}

#[derive(Serialize)]
pub(crate) struct Inventory {
    resources: Vec<Resource>,
    warnings: Vec<Error>,
    locations: Vec<Location>,
}

#[derive(Serialize)]
struct Location {
    area: Area,
    path: PathBuf,
}

struct Roots {
    claude: PathBuf,
    codex: PathBuf,
    agents: PathBuf,
}

impl Roots {
    fn base(&self, area: Area) -> PathBuf {
        match area {
            Area::ClaudeSkill => self.claude.join("skills"),
            Area::ClaudeDisabledSkill => self.claude.join(".ubench-disabled-skills"),
            Area::ClaudeSyncedSkill => self.claude.join("skills").join("synced"),
            Area::ClaudeRule => self.claude.join("rules"),
            Area::ClaudeMemory => self.claude.clone(),
            Area::CodexSkill => self.agents.join("skills"),
            Area::CodexDisabledSkill => self.agents.join(".ubench-disabled-skills"),
            Area::CodexLegacySkill => self.codex.join("skills"),
            Area::CodexInstructions | Area::CodexOverride => self.codex.clone(),
        }
    }

    fn resolve(&self, key: &Key) -> Result<PathBuf> {
        let valid = if let Some(name) = key.area.built_in() {
            name == key.name
        } else if key.area.skill() {
            valid_name(&key.name) && !key.area.reserved(&key.name)
        } else {
            Path::new(&key.name)
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
        };
        if !valid {
            return Err(error("path"));
        }
        Ok(self.base(key.area).join(relative(&key.name)?))
    }

    fn list(&self, warnings: Vec<Error>) -> Inventory {
        let mut resources = Vec::new();
        let mut list = Inventory {
            resources: Vec::new(),
            warnings,
            locations: Vec::new(),
        };
        for area in Area::ALL {
            let base = self.base(area);
            list.locations.push(Location {
                area,
                path: if let Some(name) = area.built_in() {
                    base.join(name)
                } else {
                    base.clone()
                },
            });
            if let Err(mut reason) = self.discover(area, &base, &mut resources) {
                reason.detail = Some(base.to_string_lossy().into_owned());
                list.warnings.push(reason);
            }
        }
        resources.sort_by(|(a_time, a), (b_time, b)| {
            b_time
                .cmp(a_time)
                .then_with(|| a.key.name.to_lowercase().cmp(&b.key.name.to_lowercase()))
                .then_with(|| a.path.cmp(&b.path))
        });
        list.resources = resources
            .into_iter()
            .map(|(_, resource)| resource)
            .collect();
        list
    }

    fn discover(
        &self,
        area: Area,
        base: &Path,
        output: &mut Vec<(Option<SystemTime>, Resource)>,
    ) -> Result<()> {
        safe_path(base)?;
        if let Some(name) = area.built_in() {
            let key = Key {
                area,
                name: name.to_owned(),
            };
            let path = self.resolve(&key)?;
            if let Some(info) = metadata(&path)? {
                if info.is_file() || linked(&info) {
                    output.push((
                        file_modified(&info),
                        Resource {
                            key,
                            path,
                            read_only: linked(&info).then_some("linked"),
                        },
                    ));
                }
            }
            return Ok(());
        }
        let mut dirs = vec![(base.to_owned(), String::new(), 0)];
        let mut scanned = 0;
        while let Some((dir, prefix, depth)) = dirs.pop() {
            safe_path(&dir)?;
            if metadata(&dir)?.is_none() {
                continue;
            }
            for item in fs::read_dir(&dir)? {
                scanned += 1;
                if scanned > 5_000 {
                    return Err(error("limit"));
                }
                let item = item?;
                let file_name = item.file_name();
                let Some(name) = file_name.to_str().filter(|name| valid_name(name)) else {
                    continue;
                };
                let path = item.path();
                let info = fs::symlink_metadata(&path)?;
                let is_link = linked(&info);
                let modified = if area.skill() {
                    if area.reserved(name) {
                        continue;
                    }
                    if is_link {
                        None
                    } else {
                        if !info.is_dir() {
                            continue;
                        }
                        let Some(manifest) = metadata(&path.join("SKILL.md"))? else {
                            continue;
                        };
                        file_modified(&manifest)
                    }
                } else {
                    if !is_link && info.is_dir() {
                        if depth < 30 {
                            dirs.push((path, format!("{prefix}{name}/"), depth + 1));
                        }
                        continue;
                    }
                    if !(is_link || info.is_file())
                        || !Path::new(name)
                            .extension()
                            .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
                    {
                        continue;
                    }
                    file_modified(&info)
                };
                output.push((
                    modified,
                    Resource {
                        key: Key {
                            area,
                            name: format!("{prefix}{name}"),
                        },
                        path,
                        read_only: if is_link {
                            Some("linked")
                        } else {
                            area.read_only()
                        },
                    },
                ));
            }
        }
        Ok(())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Document {
    fingerprint: String,
    files: Vec<File>,
    selected_file: String,
    content: Option<String>,
}

#[derive(Serialize)]
struct File {
    path: String,
    size: usize,
    editable: bool,
    fingerprint: String,
}

fn document(snapshot: &Snapshot, file: Option<&str>, key: &Key) -> Document {
    let selected_file = file
        .filter(|file| snapshot.files.contains_key(*file))
        .or_else(|| {
            snapshot
                .files
                .contains_key(key.primary())
                .then_some(key.primary())
        })
        .or_else(|| snapshot.files.keys().next().map(String::as_str))
        .unwrap_or("");
    Document {
        fingerprint: snapshot.fingerprint(),
        files: snapshot
            .files
            .iter()
            .map(|(path, entry)| {
                use sha2::{Digest, Sha256};
                File {
                    path: path.clone(),
                    size: entry.bytes.len(),
                    editable: entry.text().is_some(),
                    fingerprint: format!("{:x}", Sha256::digest(&entry.bytes)),
                }
            })
            .collect(),
        selected_file: selected_file.to_owned(),
        content: snapshot
            .files
            .get(selected_file)
            .and_then(|entry| entry.text())
            .map(str::to_owned),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Review {
    before: Option<Document>,
    after: Option<Document>,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub(crate) enum Mutation {
    Create {
        content: String,
    },
    Save {
        expected: String,
        edits: BTreeMap<String, String>,
    },
    SetEnabled {
        expected: String,
        enabled: bool,
    },
    Delete {
        expected: String,
    },
    Restore {
        expected: Option<String>,
        record: String,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MutationResult {
    resource: Resource,
    document: Option<Document>,
}

fn detected_root(name: &str, fallback: PathBuf, warnings: &mut Vec<Error>) -> PathBuf {
    let Some(value) = std::env::var_os(name).filter(|value| !value.is_empty()) else {
        return fallback;
    };
    let path = PathBuf::from(value);
    if !path.is_absolute()
        || path
            .components()
            .any(|part| part == std::path::Component::ParentDir)
    {
        warnings.push(Error {
            code: "environment",
            detail: Some(name.to_owned()),
        });
        return fallback;
    }
    path
}

fn run<T: Send + 'static>(
    app: AppHandle,
    command: impl FnOnce(Store, Vec<Error>) -> Result<T> + Send + 'static,
) -> impl std::future::Future<Output = Result<T>> {
    async move {
        tauri::async_runtime::spawn_blocking(move || {
            let state = app.state::<AgentConfigState>();
            let _lock = state.operations.lock().map_err(|_| error("io"))?;
            let home = app.path().home_dir().map_err(|_| error("environment"))?;
            let data = app.path().app_data_dir().map_err(|_| error("history"))?;
            #[cfg(debug_assertions)]
            let home = if app.config().identifier == "sh.uterm.desktop.qa.agentconfig" {
                std::env::var_os("UTERM_AGENT_CONFIG_QA_HOME")
                    .map(PathBuf::from)
                    .filter(|home| home.is_absolute())
                    .unwrap_or(home)
            } else {
                home
            };
            let mut warnings = Vec::new();
            let roots = Roots {
                claude: detected_root("CLAUDE_CONFIG_DIR", home.join(".claude"), &mut warnings),
                codex: detected_root("CODEX_HOME", home.join(".codex"), &mut warnings),
                agents: home.join(".agents"),
            };
            let store = Store::new(roots, data.join("agent-config").join("history"));
            command(store, warnings)
        })
        .await
        .map_err(|_| error("io"))?
    }
}

pub(crate) fn recover_at_startup(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        match run(app, |store, _| store.recover()).await {
            Ok(warnings) => {
                for reason in warnings {
                    eprintln!("Global configuration recovery: {reason:?}");
                }
            }
            Err(reason) => eprintln!("Global configuration recovery: {reason:?}"),
        }
    });
}

#[tauri::command]
pub(crate) async fn agent_config_list(app: AppHandle) -> Result<Inventory> {
    run(app, |store, mut warnings| {
        match store.recover() {
            Ok(recovery_warnings) => warnings.extend(recovery_warnings),
            Err(reason) => warnings.push(reason),
        }
        Ok(store.roots.list(warnings))
    })
    .await
}

#[tauri::command]
pub(crate) async fn agent_config_read(
    app: AppHandle,
    key: Key,
    file: Option<String>,
) -> Result<Document> {
    run(app, move |store, _| {
        let path = store.roots.resolve(&key)?;
        let snapshot = store.read(&key, &path)?.ok_or_else(|| error("missing"))?;
        Ok(document(&snapshot, file.as_deref(), &key))
    })
    .await
}

#[tauri::command]
pub(crate) async fn agent_config_history(app: AppHandle) -> Result<Vec<Record>> {
    run(app, |store, _| store.history()).await
}

#[tauri::command]
pub(crate) async fn agent_config_review(
    app: AppHandle,
    key: Key,
    file: Option<String>,
    record: Option<String>,
) -> Result<Review> {
    run(app, move |store, _| {
        let current = store.read(&key, &store.roots.resolve(&key)?)?;
        let previous = record
            .map(|id| store.backup(&key, &id))
            .transpose()?
            .flatten();
        Ok(Review {
            before: current
                .as_ref()
                .map(|value| document(value, file.as_deref(), &key)),
            after: previous
                .as_ref()
                .map(|value| document(value, file.as_deref(), &key)),
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn agent_config_mutate(
    app: AppHandle,
    key: Key,
    mutation: Mutation,
    file: Option<String>,
) -> Result<MutationResult> {
    run(app, move |store, _| mutate(&store, key, mutation, file)).await
}

fn mutate(
    store: &Store,
    key: Key,
    mutation: Mutation,
    file: Option<String>,
) -> Result<MutationResult> {
    if key.area.read_only().is_some() {
        return Err(error("readonly"));
    }
    let path = store.roots.resolve(&key)?;
    let current = store.read(&key, &path)?;
    let fingerprint = current.as_ref().map(Snapshot::fingerprint);
    let (action, after) = match mutation {
        Mutation::SetEnabled { expected, enabled } => {
            let next = key.counterpart().ok_or_else(|| error("readonly"))?;
            if key.area.disabled() != enabled || fingerprint.as_deref() != Some(&expected) {
                return Err(error("conflict"));
            }
            let destination = store.roots.resolve(&next)?;
            store.move_skill(&key, &path, &destination, &expected)?;
            return Ok(MutationResult {
                document: current
                    .as_ref()
                    .map(|value| document(value, file.as_deref(), &next)),
                resource: Resource {
                    key: next,
                    path: destination,
                    read_only: None,
                },
            });
        }
        Mutation::Create { content } => {
            if key.area.disabled() {
                return Err(error("readonly"));
            }
            if current.is_some() {
                return Err(error("exists"));
            }
            snapshot::validate_text(&content)?;
            if key.area.skill() && snapshot::skill_metadata(&content)?.0 != key.name {
                return Err(error("manifest"));
            }
            (
                Action::Create,
                Some(Snapshot::new_file(key.primary().to_owned(), content)),
            )
        }
        Mutation::Save { expected, edits } => {
            if fingerprint.as_deref() != Some(&expected) {
                return Err(error("conflict"));
            }
            let mut next = current.clone().ok_or_else(|| error("missing"))?;
            let edit_primary = key.area.skill() && edits.contains_key(key.primary());
            next.edit(edits)?;
            if edit_primary {
                let manifest = next
                    .files
                    .get(key.primary())
                    .and_then(snapshot::Entry::text)
                    .ok_or_else(|| error("manifest"))?;
                if snapshot::skill_metadata(manifest)?.0 != key.name {
                    return Err(error("manifest"));
                }
            }
            (Action::Save, Some(next))
        }
        Mutation::Delete { expected } => {
            if fingerprint.as_deref() != Some(&expected) {
                return Err(error("conflict"));
            }
            (Action::Delete, None)
        }
        Mutation::Restore { expected, record } => {
            if fingerprint != expected {
                return Err(error("conflict"));
            }
            (Action::Restore, store.backup(&key, &record)?)
        }
    };
    if current.is_none() && after.is_some() {
        if let Some(other) = key.counterpart() {
            store.require_vacant(&store.roots.resolve(&other)?)?;
        }
    }
    let next = store.replace(&key, &path, action, current.as_ref(), after.as_ref())?;
    Ok(MutationResult {
        resource: Resource {
            key: key.clone(),
            path,
            read_only: None,
        },
        document: next
            .as_ref()
            .map(|value| document(value, file.as_deref(), &key)),
    })
}

mod config;
mod lsp;

use anyhow::{anyhow, bail, Context, Result};
use lsp::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Manager, Url};
use utermd_local::BackgroundChild;

const QUERY_TIMEOUT: Duration = Duration::from_secs(40);
const TEXT_LIMIT: usize = 2 * 1024 * 1024;
const MAX_RESULTS: usize = 1500;
type Process = Arc<Mutex<Option<BackgroundChild>>>;
type Workspace = (PathBuf, Language);

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    Java,
    Python,
}
impl Language {
    fn name(self) -> &'static str {
        match self {
            Self::Java => "java",
            Self::Python => "python",
        }
    }
    fn supports(self, path: &Path) -> bool {
        let extension = path.extension().and_then(|value| value.to_str());
        match self {
            Self::Java => extension.is_some_and(|value| value.eq_ignore_ascii_case("java")),
            Self::Python => extension.is_some_and(|value| {
                value.eq_ignore_ascii_case("py") || value.eq_ignore_ascii_case("pyi")
            }),
        }
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Query {
    Definition,
    References,
    Implementation,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
pub struct Position {
    line: u32,
    character: u32,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct Range {
    start: Position,
    end: Position,
}

#[derive(Deserialize)]
pub struct Buffer {
    path: String,
    text: String,
    saved: bool,
}

#[derive(Serialize)]
pub struct Location {
    path: String,
    range: Range,
    source: Option<String>,
    preview: String,
    preview_offset: u32,
}

#[derive(Serialize)]
pub struct Results {
    locations: Vec<Location>,
    truncated: bool,
}

#[derive(Clone)]
enum Source {
    File(PathBuf),
    Class(String),
}

struct Document {
    text: String,
    saved: bool,
    version: u64,
}
#[derive(Default)]
struct Documents {
    revision: u64,
    open: HashMap<String, Document>,
}

struct Session {
    root: PathBuf,
    language: Language,
    connection: Arc<Connection>,
    process: Process,
    documents: Mutex<Documents>,
    sources: Mutex<HashMap<String, Source>>,
    dependencies: Vec<PathBuf>,
    _settings_file: Option<tempfile::NamedTempFile>,
    capabilities: Value,
}

#[derive(Default)]
pub struct Navigation {
    sessions: Mutex<HashMap<String, Arc<Session>>>,
    starting: Mutex<HashMap<Workspace, Option<Process>>>,
    exiting: AtomicBool,
}

impl Navigation {
    fn session(&self, id: &str) -> Result<Arc<Session>> {
        self.sessions
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .context("NAVIGATION_STOPPED")
    }

    pub fn stop_all(&self) {
        self.exiting.store(true, Ordering::Release);
        let starting = std::mem::take(&mut *self.starting.lock().unwrap());
        for process in starting.into_values().flatten() {
            process.lock().unwrap().take();
        }
        let sessions = std::mem::take(&mut *self.sessions.lock().unwrap());
        for session in sessions.into_values() {
            session.stop();
        }
    }
}

impl Session {
    fn start(
        app: &tauri::AppHandle,
        root: PathBuf,
        language: Language,
        reset: bool,
    ) -> Result<Self> {
        let mut launch = config::launch(app, &root, language, reset)?;
        let (child, connection) = Connection::start(&mut launch.command, launch.settings.clone())?;
        let process = Arc::new(Mutex::new(Some(child)));
        {
            let state = app.state::<Navigation>();
            let mut starting = state.starting.lock().unwrap();
            *starting
                .get_mut(&(root.clone(), language))
                .context("NAVIGATION_STOPPED")? = Some(Arc::clone(&process));
        }
        let uri = file_uri(&root)?;
        let initialized = connection.request(
            "initialize",
            json!({
                "processId":std::process::id(),
                "clientInfo":{"name":"uBench"},
                "rootUri":uri,
                "workspaceFolders":[{"uri":uri,"name":root.file_name().unwrap_or_default().to_string_lossy()}],
                "capabilities":{
                    "general":{"positionEncodings":["utf-16"]},
                    "workspace":{"configuration":true},
                    "textDocument":{
                        "definition":{"linkSupport":true},
                        "implementation":{"linkSupport":true}
                    }
                },
                "initializationOptions":{
                    "settings":launch.settings,
                    "extendedClientCapabilities":{"classFileContentsSupport":language == Language::Java}
                }
            }),
            Duration::from_secs(120),
        )?;
        let capabilities = initialized["capabilities"].clone();
        if capabilities["positionEncoding"]
            .as_str()
            .is_some_and(|encoding| encoding != "utf-16")
        {
            bail!("NAVIGATION_UNSUPPORTED");
        }
        connection.notify("initialized", json!({}))?;
        connection.notify(
            "workspace/didChangeConfiguration",
            json!({"settings":launch.settings}),
        )?;
        if language == Language::Java {
            connection.wait_for_java_import()?;
        }
        Ok(Self {
            root,
            language,
            connection,
            process,
            documents: Mutex::default(),
            sources: Mutex::default(),
            dependencies: launch.dependencies,
            _settings_file: launch.settings_file,
            capabilities,
        })
    }

    fn stop(&self) {
        let mut process = self.process.lock().unwrap();
        if let Some(mut child) = process.take() {
            if self
                .connection
                .request("shutdown", Value::Null, Duration::from_secs(2))
                .is_ok()
            {
                let _ = self.connection.notify("exit", Value::Null);
                for _ in 0..20 {
                    if child.try_wait().ok().flatten().is_some() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(25));
                }
            }
            self.connection.alive.store(false, Ordering::Release);
        }
    }

    fn file(&self, path: &str) -> Result<PathBuf> {
        let (_, resolved) = crate::files::resolve(&display_path(&self.root), path)
            .map_err(|_| anyhow!("NAVIGATION_PATH_INVALID"))?;
        if !resolved.is_file()
            || !self.language.supports(&resolved)
            || self
                .dependencies
                .iter()
                .any(|root| resolved.starts_with(root))
        {
            bail!("NAVIGATION_PATH_INVALID");
        }
        Ok(resolved)
    }

    fn sync(&self, documents: &mut Documents, revision: u64, buffers: Vec<Buffer>) -> Result<bool> {
        if revision < documents.revision {
            return Ok(false);
        }
        if buffers.len() > 100 {
            bail!("NAVIGATION_TOO_LARGE");
        }
        let mut open = HashMap::new();
        for buffer in buffers {
            if buffer.text.len() > TEXT_LIMIT {
                bail!("NAVIGATION_TOO_LARGE");
            }
            let uri = file_uri(&self.file(&buffer.path)?)?;
            open.insert(uri, buffer);
        }
        for uri in documents.open.keys().filter(|uri| !open.contains_key(*uri)) {
            self.connection
                .notify("textDocument/didClose", json!({"textDocument":{"uri":uri}}))?;
        }
        documents.open.retain(|uri, _| open.contains_key(uri));
        for (uri, buffer) in open {
            let current = documents.open.get(&uri);
            if let Some(current) = current {
                let changed = current.text != buffer.text;
                let version = current.version + u64::from(changed);
                if changed {
                    self.connection.notify(
                        "textDocument/didChange",
                        json!({"textDocument":{"uri":uri,"version":version},"contentChanges":[{"text":buffer.text}]}),
                    )?;
                }
                let sync = &self.capabilities["textDocumentSync"]["save"];
                if buffer.saved
                    && (!current.saved || changed)
                    && !sync.is_null()
                    && sync != &Value::Bool(false)
                {
                    let mut saved = json!({"textDocument":{"uri":uri}});
                    if sync["includeText"] == Value::Bool(true) {
                        saved["text"] = json!(buffer.text);
                    }
                    self.connection.notify("textDocument/didSave", saved)?;
                }
                documents.open.insert(
                    uri,
                    Document {
                        text: buffer.text,
                        saved: buffer.saved,
                        version,
                    },
                );
            } else {
                self.connection.notify(
                    "textDocument/didOpen",
                    json!({"textDocument":{"uri":uri,"languageId":self.language.name(),"version":1,"text":buffer.text}}),
                )?;
                documents.open.insert(
                    uri,
                    Document {
                        text: buffer.text,
                        saved: buffer.saved,
                        version: 1,
                    },
                );
            }
        }
        documents.revision = revision;
        Ok(true)
    }

    fn query(
        &self,
        path: &str,
        position: Position,
        query: Query,
        revision: u64,
        buffers: Vec<Buffer>,
    ) -> Result<Results> {
        let file = self.file(path)?;
        let uri = file_uri(&file)?;
        let (method, capability) = match query {
            Query::Definition => ("textDocument/definition", "definitionProvider"),
            Query::References => ("textDocument/references", "referencesProvider"),
            Query::Implementation => ("textDocument/implementation", "implementationProvider"),
        };
        if self.capabilities[capability].is_null()
            || self.capabilities[capability] == Value::Bool(false)
        {
            bail!("NAVIGATION_UNSUPPORTED");
        }
        let mut documents = self.documents.lock().unwrap();
        if !self.sync(&mut documents, revision, buffers)? {
            bail!("NAVIGATION_CANCELLED");
        }
        let document = documents
            .open
            .get(&uri)
            .context("NAVIGATION_PATH_INVALID")?;
        if !document
            .text
            .split('\n')
            .nth(position.line as usize)
            .is_some_and(|line| position.character as usize <= line.encode_utf16().count())
        {
            bail!("NAVIGATION_PATH_INVALID");
        }
        let mut params = json!({"textDocument":{"uri":uri},"position":position});
        if matches!(query, Query::References) {
            params["context"] = json!({"includeDeclaration":false});
        }
        let value = self.connection.request(method, params, QUERY_TIMEOUT)?;
        self.locations(value, &documents)
    }

    fn locations(&self, value: Value, documents: &Documents) -> Result<Results> {
        let items = match value {
            Value::Array(items) => items,
            Value::Null => vec![],
            item => vec![item],
        };
        let mut found = BTreeMap::new();
        let mut tokens = self.sources.lock().unwrap();
        if tokens.len() > MAX_RESULTS * 4 {
            tokens.clear();
        }
        let truncated = items.len() > MAX_RESULTS;
        let mut previews = HashMap::<PathBuf, String>::new();
        let mut source_tokens = HashMap::<String, String>::new();
        let mut blocked_target = false;
        for item in items.into_iter().take(MAX_RESULTS) {
            let Some(uri) = item["targetUri"].as_str().or_else(|| item["uri"].as_str()) else {
                continue;
            };
            let range: Range = match serde_json::from_value(
                item.get("targetSelectionRange")
                    .unwrap_or(&item["range"])
                    .clone(),
            ) {
                Ok(range) => range,
                Err(_) => continue,
            };
            let Ok(parsed) = Url::parse(uri) else {
                continue;
            };
            let (path, source, preview) = if parsed.scheme() == "file" {
                let Some(path) = parsed
                    .to_file_path()
                    .ok()
                    .and_then(|path| path.canonicalize().ok())
                else {
                    continue;
                };
                if !path.is_file() || !self.language.supports(&path) {
                    continue;
                }
                let dependency = self.dependencies.iter().any(|root| path.starts_with(root));
                let relative = path.strip_prefix(&self.root).ok();
                if !dependency && relative.is_none() {
                    blocked_target = true;
                    continue;
                }
                let preview = if let Some(open) = documents.open.get(uri) {
                    excerpt(&open.text, range.start)
                } else {
                    if !previews.contains_key(&path) && previews.len() < 64 {
                        if let Ok(bytes) = crate::files::read_bytes(&path, 128 * 1024) {
                            if let Ok(text) = String::from_utf8(bytes) {
                                previews.insert(path.clone(), text);
                            }
                        }
                    }
                    previews
                        .get(&path)
                        .map_or_else(Default::default, |text| excerpt(text, range.start))
                };
                if dependency {
                    (display_path(&path), Some(Source::File(path)), preview)
                } else {
                    (
                        relative
                            .unwrap()
                            .to_string_lossy()
                            .replace(std::path::MAIN_SEPARATOR, "/"),
                        None,
                        preview,
                    )
                }
            } else if self.language == Language::Java
                && parsed.scheme() == "jdt"
                && parsed.host_str() == Some("contents")
            {
                (
                    class_name(&parsed),
                    Some(Source::Class(uri.into())),
                    Default::default(),
                )
            } else {
                blocked_target = true;
                continue;
            };
            let key = (uri.to_owned(), range.start.line, range.start.character);
            found.entry(key).or_insert_with(|| {
                let source = source.map(|source| {
                    source_tokens
                        .entry(uri.to_owned())
                        .or_insert_with(|| {
                            let token = uuid::Uuid::new_v4().to_string();
                            tokens.insert(token.clone(), source);
                            token
                        })
                        .clone()
                });
                Location {
                    path,
                    range,
                    source,
                    preview: preview.0,
                    preview_offset: preview.1,
                }
            });
        }
        if found.is_empty() && blocked_target {
            bail!("NAVIGATION_PATH_INVALID");
        }
        let mut locations: Vec<_> = found.into_values().collect();
        locations.sort_by(|a, b| {
            (&a.path, a.range.start.line, a.range.start.character).cmp(&(
                &b.path,
                b.range.start.line,
                b.range.start.character,
            ))
        });
        Ok(Results {
            locations,
            truncated,
        })
    }

    fn read_source(&self, token: &str) -> Result<crate::files::Document> {
        let source = self
            .sources
            .lock()
            .unwrap()
            .get(token)
            .cloned()
            .context("NAVIGATION_STOPPED")?;
        let bytes = match source {
            Source::File(path) => {
                let path = path.canonicalize()?;
                if !self.dependencies.iter().any(|root| path.starts_with(root))
                    || !self.language.supports(&path)
                {
                    bail!("NAVIGATION_PATH_INVALID");
                }
                crate::files::read_bytes(&path, TEXT_LIMIT)
                    .map_err(|_| anyhow!("NAVIGATION_SOURCE_MISSING"))?
            }
            Source::Class(uri) => {
                let value = self.connection.request(
                    "java/classFileContents",
                    json!({"uri":uri}),
                    QUERY_TIMEOUT,
                )?;
                let content = value
                    .as_str()
                    .filter(|value| has_java_source(value))
                    .context("NAVIGATION_SOURCE_MISSING")?;
                content.as_bytes().to_vec()
            }
        };
        crate::files::document_from_bytes(bytes, true)
            .map_err(|_| anyhow!("NAVIGATION_SOURCE_MISSING"))
    }
}

fn excerpt(text: &str, position: Position) -> (String, u32) {
    let line = text.lines().nth(position.line as usize).unwrap_or_default();
    let trimmed = line.trim_start();
    let mut offset = line[..line.len() - trimmed.len()].encode_utf16().count() as u32;
    let mut start = 0;
    if position.character.saturating_sub(offset) > 220 {
        for character in trimmed.chars() {
            let next = offset + character.len_utf16() as u32;
            if next > position.character.saturating_sub(60) {
                break;
            }
            offset = next;
            start += character.len_utf8();
        }
    }
    (
        trimmed[start..].trim_end().chars().take(280).collect(),
        offset,
    )
}

fn has_java_source(content: &str) -> bool {
    let content = content.trim_start();
    !content.is_empty()
        && !content.starts_with("// Source code is decompiled from a .class file")
        && !content.starts_with("// Failed to get sources.")
}

fn class_name(uri: &Url) -> String {
    let path = uri.path();
    let name = path.rsplit('/').next().unwrap_or("Source.class");
    let name = name.strip_suffix(".class").unwrap_or(name);
    let name = if name.ends_with(".java") {
        name.to_owned()
    } else {
        format!("{name}.java")
    };
    let path = path
        .rsplit_once('/')
        .map_or("", |(parent, _)| parent.trim_start_matches('/'));
    if path.is_empty() {
        name
    } else {
        format!("{path}/{name}")
    }
}

fn display_path(path: &Path) -> String {
    let value = path.to_string_lossy();
    if let Some(rest) = value.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else {
        value.strip_prefix(r"\\?\").unwrap_or(&value).to_owned()
    }
}

fn file_uri(path: &Path) -> Result<String> {
    Url::from_file_path(display_path(path))
        .map(|url| url.into())
        .map_err(|_| anyhow!("NAVIGATION_PATH_INVALID"))
}

async fn blocking<T: Send + 'static>(
    action: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(action)
        .await
        .map_err(|_| "NAVIGATION_STOPPED".to_string())?
        .map_err(|error| {
            let message = error.to_string();
            if message.starts_with("NAVIGATION_") {
                message
            } else {
                "NAVIGATION_START_FAILED".to_string()
            }
        })
}

#[tauri::command]
pub async fn navigation_start(
    app: tauri::AppHandle,
    directory: String,
    language: Language,
    reset: bool,
) -> Result<String, String> {
    blocking(move || {
        if !Path::new(&directory).is_absolute() {
            bail!("NAVIGATION_PATH_INVALID");
        }
        let (root, _) = crate::files::resolve(&directory, "")
            .map_err(|_| anyhow!("NAVIGATION_PATH_INVALID"))?;
        let state = app.state::<Navigation>();
        let key = (root.clone(), language);
        {
            let mut starting = state.starting.lock().unwrap();
            if state.exiting.load(Ordering::Acquire) {
                bail!("NAVIGATION_STOPPED");
            }
            if starting.contains_key(&key) {
                bail!("NAVIGATION_BUSY");
            }
            starting.insert(key.clone(), None);
        }
        let stale = {
            let mut sessions = state.sessions.lock().unwrap();
            let id = sessions
                .iter()
                .find(|(_, session)| session.root == root && session.language == language)
                .map(|(id, _)| id.clone());
            id.and_then(|id| sessions.remove(&id))
        };
        if let Some(previous) = stale {
            previous.stop();
        }
        let result = Session::start(&app, root, language, reset);
        let mut starting = state.starting.lock().unwrap();
        starting.remove(&key);
        let session = result?;
        if state.exiting.load(Ordering::Acquire) {
            session.stop();
            bail!("NAVIGATION_STOPPED");
        }
        let id = uuid::Uuid::new_v4().to_string();
        state
            .sessions
            .lock()
            .unwrap()
            .insert(id.clone(), Arc::new(session));
        Ok(id)
    })
    .await
}

#[tauri::command]
pub async fn navigation_sync(
    app: tauri::AppHandle,
    session: String,
    revision: u64,
    buffers: Vec<Buffer>,
) -> Result<(), String> {
    blocking(move || {
        let session = app.state::<Navigation>().session(&session)?;
        let mut documents = session.documents.lock().unwrap();
        session.sync(&mut documents, revision, buffers)?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn navigation_query(
    app: tauri::AppHandle,
    session: String,
    path: String,
    position: Position,
    query: Query,
    revision: u64,
    buffers: Vec<Buffer>,
) -> Result<Results, String> {
    blocking(move || {
        app.state::<Navigation>()
            .session(&session)?
            .query(&path, position, query, revision, buffers)
    })
    .await
}

#[tauri::command]
pub async fn navigation_source(
    app: tauri::AppHandle,
    session: String,
    source: String,
) -> Result<crate::files::Document, String> {
    blocking(move || {
        app.state::<Navigation>()
            .session(&session)?
            .read_source(&source)
    })
    .await
}

#[tauri::command]
pub async fn navigation_stop(app: tauri::AppHandle, session: String) -> Result<(), String> {
    blocking(move || {
        let registry = app.state::<Navigation>();
        let mut sessions = registry.sessions.lock().unwrap();
        if let Some(previous) = sessions.remove(&session) {
            previous.stop();
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn usage_excerpts_preserve_utf16_coordinates() {
        let (preview, offset) = excerpt(
            "    😀 checkAccess();",
            Position {
                line: 0,
                character: 7,
            },
        );
        assert_eq!(preview, "😀 checkAccess();");
        assert_eq!(offset, 4);
        let line = format!("{}hit()", "😀".repeat(150));
        let (preview, offset) = excerpt(
            &line,
            Position {
                line: 0,
                character: 300,
            },
        );
        assert_eq!(offset, 240);
        assert!(preview.ends_with("hit()"));
    }

    #[test]
    fn source_labels_preserve_project_and_archive_identity() {
        let source =
            Url::parse("jdt://contents/example.jar/org.example/Main.class?handle").unwrap();
        assert_eq!(class_name(&source), "example.jar/org.example/Main.java");
        let source = Url::parse("jdt://contents/example.jar/org.example/Main.java?handle").unwrap();
        assert_eq!(class_name(&source), "example.jar/org.example/Main.java");
        assert!(!has_java_source("// Source code is decompiled from a .class file using FernFlower decompiler.\nclass A {}"));
        assert!(!has_java_source(
            " // Failed to get sources. Instead, stub sources have been generated."
        ));
        assert!(has_java_source("package org.example;\nclass Main {}"));
        assert_eq!(
            display_path(Path::new(r"\\?\UNC\host\share\main.py")),
            r"\\host\share\main.py"
        );
    }
}

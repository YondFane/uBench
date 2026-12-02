use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::time::Duration;
use utermd_local::BackgroundChild;

const MAX_MESSAGE: usize = 16 * 1024 * 1024;
type Reply = mpsc::SyncSender<Result<Value>>;

pub(super) struct Connection {
    input: Mutex<ChildStdin>,
    requests: Mutex<HashMap<u64, Reply>>,
    sequence: AtomicU64,
    pub(super) alive: AtomicBool,
    settings: Value,
    ready: (Mutex<Option<bool>>, Condvar),
}

impl Connection {
    pub(super) fn start(
        command: &mut Command,
        settings: Value,
    ) -> Result<(BackgroundChild, Arc<Self>)> {
        let mut child = BackgroundChild::spawn(
            command
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null()),
        )
        .context("NAVIGATION_START_FAILED")?;
        let stdout = child.take_stdout().context("NAVIGATION_START_FAILED")?;
        let connection = Arc::new(Self {
            input: Mutex::new(child.take_stdin().context("NAVIGATION_START_FAILED")?),
            requests: Mutex::new(HashMap::new()),
            sequence: AtomicU64::new(1),
            alive: AtomicBool::new(true),
            settings,
            ready: (Mutex::new(None), Condvar::new()),
        });
        let reader = Arc::clone(&connection);
        std::thread::spawn(move || {
            let mut stdout = BufReader::new(stdout);
            while let Ok(Some(message)) = read_frame(&mut stdout) {
                if reader.receive(message).is_err() {
                    break;
                }
            }
            reader.alive.store(false, Ordering::Release);
            let ready = reader.ready.0.lock().unwrap();
            reader.ready.1.notify_all();
            drop(ready);
            reader.requests.lock().unwrap().clear();
        });
        Ok((child, connection))
    }

    pub(super) fn wait_for_java_import(&self) -> Result<()> {
        let (status, _) = self
            .ready
            .1
            .wait_timeout_while(
                self.ready.0.lock().unwrap(),
                Duration::from_secs(120),
                |status| status.is_none() && self.alive.load(Ordering::Acquire),
            )
            .unwrap();
        if !self.alive.load(Ordering::Acquire) {
            bail!("NAVIGATION_STOPPED");
        }
        match *status {
            Some(true) => Ok(()),
            Some(false) => bail!("NAVIGATION_INDEX_FAILED"),
            None => bail!("NAVIGATION_TIMEOUT"),
        }
    }

    pub(super) fn notify(&self, method: &str, params: Value) -> Result<()> {
        self.send(json!({"jsonrpc":"2.0", "method":method, "params":params}))
    }

    pub(super) fn request(&self, method: &str, params: Value, timeout: Duration) -> Result<Value> {
        if !self.alive.load(Ordering::Acquire) {
            bail!("NAVIGATION_STOPPED");
        }
        let id = self.sequence.fetch_add(1, Ordering::Relaxed);
        let (sender, receiver) = mpsc::sync_channel(1);
        self.requests.lock().unwrap().insert(id, sender);
        let result = self.send(json!({"jsonrpc":"2.0", "id":id, "method":method, "params":params}));
        if let Err(error) = result {
            self.requests.lock().unwrap().remove(&id);
            return Err(error);
        }
        match receiver.recv_timeout(timeout) {
            Ok(result) => result,
            Err(mpsc::RecvTimeoutError::Disconnected) => bail!("NAVIGATION_STOPPED"),
            Err(mpsc::RecvTimeoutError::Timeout) => {
                self.requests.lock().unwrap().remove(&id);
                let _ = self.notify("$/cancelRequest", json!({"id":id}));
                bail!("NAVIGATION_TIMEOUT");
            }
        }
    }

    fn send(&self, message: Value) -> Result<()> {
        let content = serde_json::to_vec(&message)?;
        if content.len() > MAX_MESSAGE {
            bail!("NAVIGATION_TOO_LARGE");
        }
        let mut input = self.input.lock().unwrap();
        write!(input, "Content-Length: {}\r\n\r\n", content.len())
            .and_then(|_| input.write_all(&content))
            .and_then(|_| input.flush())
            .context("NAVIGATION_STOPPED")?;
        Ok(())
    }

    fn receive(&self, message: Value) -> Result<()> {
        if let Some(method) = message["method"].as_str() {
            if message["id"].is_null() {
                if method == "language/status" {
                    if let Some(ready) = match message["params"]["type"].as_str() {
                        Some("Started") => Some(true),
                        Some("Error") => Some(false),
                        _ => None,
                    } {
                        let mut status = self.ready.0.lock().unwrap();
                        if status.is_none() {
                            *status = Some(ready);
                            self.ready.1.notify_all();
                        }
                    }
                }
                return Ok(());
            }
            let id = &message["id"];
            let result = match method {
                "workspace/configuration" => {
                    let values: Vec<_> = message["params"]["items"].as_array()
                        .into_iter().flatten()
                        .map(|item| {
                            item["section"].as_str().map_or_else(
                                || self.settings.clone(),
                                |section| section.split('.').fold(&self.settings, |value, key| &value[key]).clone(),
                            )
                        })
                        .collect();
                    json!(values)
                }
                "workspace/workspaceFolders" => Value::Null,
                "workspace/applyEdit" => json!({"applied":false}),
                "window/workDoneProgress/create" | "client/registerCapability"
                | "client/unregisterCapability" | "window/showMessageRequest" => Value::Null,
                _ => return self.send(json!({
                    "jsonrpc":"2.0", "id":id, "error":{"code":-32601, "message":"Unsupported client request"}
                })),
            };
            return self.send(json!({"jsonrpc":"2.0", "id":id, "result":result}));
        }
        if let Some(id) = message["id"].as_u64() {
            if let Some(sender) = self.requests.lock().unwrap().remove(&id) {
                let result = match message["error"]["code"].as_i64() {
                    Some(-32800 | -32801) => Err(anyhow::anyhow!("NAVIGATION_CANCELLED")),
                    Some(_) => Err(anyhow::anyhow!("NAVIGATION_QUERY_FAILED")),
                    None => Ok(message["result"].clone()),
                };
                let _ = sender.send(result);
            }
        }
        Ok(())
    }
}

fn read_frame(reader: &mut impl BufRead) -> Result<Option<Value>> {
    let mut length = None;
    for index in 0..16 {
        let mut line = String::new();
        let size = reader.take(4097).read_line(&mut line)?;
        if size == 0 && index == 0 {
            return Ok(None);
        }
        if size == 0 || size > 4096 || !line.ends_with("\r\n") {
            bail!("invalid LSP header");
        }
        if line == "\r\n" {
            let size = length.context("missing LSP length")?;
            let mut bytes = vec![0; size];
            reader.read_exact(&mut bytes)?;
            return Ok(Some(serde_json::from_slice(&bytes)?));
        }
        if let Some((key, value)) = line.split_once(':') {
            if key.eq_ignore_ascii_case("content-length") {
                let size = value.trim().parse::<usize>()?;
                if length.is_some() || size == 0 || size > MAX_MESSAGE {
                    bail!("invalid LSP length");
                }
                length = Some(size);
            }
        }
    }
    bail!("too many LSP headers");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_byte_framing_and_rejects_oversized_messages() {
        let payload = "{\"result\":\"中文\"}";
        let frame = format!("Content-Length: {}\r\n\r\n{payload}", payload.len());
        let mut bytes = frame.as_bytes();
        assert_eq!(read_frame(&mut bytes).unwrap().unwrap()["result"], "中文");
        assert_eq!(read_frame(&mut bytes).unwrap(), None);
        assert!(read_frame(&mut &b"Content-Length: 999999999\r\n\r\n"[..]).is_err());
        assert!(read_frame(&mut &b"Content-Length: 3\r\ncontent-length: 4\r\n\r\n"[..]).is_err());
    }
}

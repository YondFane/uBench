pub(super) mod recovery;
use super::*;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader};

const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;
// Codex echoes the entire user message twice. Each frame needs room for base64 and text.
// Codex 会回传两次完整用户消息，单帧需要容纳 Base64 编码后的图片和文字。
const LIMIT: u64 = 12 * 1024 * 1024;
const CLOSED: &str = "Codex App Server disconnected.";

fn receive(stdout: impl Read + Send + 'static, tx: SyncSender<Bytes>) {
    std::thread::spawn(move || {
        let mut lines = BufReader::new(stdout);
        loop {
            let mut buf = Vec::new();
            match lines.by_ref().take(LIMIT).read_until(b'\n', &mut buf) {
                Ok(n) if n > 0 && buf.ends_with(b"\n") => {
                    if tx.send((0, Ok(buf))).is_err() {
                        break;
                    }
                }
                _ => {
                    let _ = tx.send((0, Err(std::io::Error::other(CLOSED))));
                    break;
                }
            }
        }
    });
}

fn request(method: &str, id: u8, params: Value) -> Value {
    json!({"method":method,"id":id,"params":params})
}

pub(super) const POLICY: &str =
    "无法确认 Codex 的审批模式，已停止发送。请检查 CLI 版本和权限配置。";

impl Access {
    fn policy(
        self,
    ) -> (
        &'static str,
        &'static str,
        &'static str,
        Option<&'static str>,
    ) {
        match self {
            Self::Ask => ("on-request", "read-only", "readOnly", Some("user")),
            Self::Auto => (
                "on-request",
                "workspace-write",
                "workspaceWrite",
                Some("auto_review"),
            ),
            Self::Full => ("never", "danger-full-access", "dangerFullAccess", None),
        }
    }
    fn apply(self, params: &mut Value, setup: bool) {
        let (approval, sandbox, _, reviewer) = self.policy();
        params["approvalPolicy"] = json!(approval);
        if setup {
            params["sandbox"] = json!(sandbox);
        }
        if let Some(value) = reviewer {
            params["approvalsReviewer"] = json!(value);
        }
    }
    fn verified(self, result: &Value) -> bool {
        let (approval, _, sandbox, reviewer) = self.policy();
        result["approvalPolicy"] == approval
            && result["sandbox"]["type"] == sandbox
            && reviewer.is_none_or(|value| result["approvalsReviewer"] == value)
    }
}

fn open(job: &ThreadRequest, cwd: &Path, resume: Option<&str>) -> Value {
    let mut params = json!({"cwd":cwd,"approvalPolicy":if job.read_only {"never"}else{"on-request"},"sandbox":if job.read_only {"read-only"}else{"workspace-write"}});
    if let Some(access) = job.access {
        access.apply(&mut params, true);
    }
    if let Some(settings) = &job.codex {
        if !settings.model.is_empty() {
            params["model"] = json!(settings.model);
        }
        if !settings.effort.is_empty() {
            params["config"] = json!({"model_reasoning_effort":settings.effort});
        }
        params["serviceTier"] = json!(if settings.fast == Some(true) {
            "priority"
        } else {
            "default"
        });
    }
    if let Some(thread) = resume {
        params["threadId"] = json!(thread);
        params["excludeTurns"] = json!(true);
        request("thread/resume", 2, params)
    } else {
        request("thread/start", 2, params)
    }
}

pub(super) fn validate_images(job: &ThreadRequest) -> Result<()> {
    if !job.images.is_empty() && job.agent != "codex" {
        return Err("此 Agent 暂不支持图片，请切换到 Codex。".into());
    }
    validate_inline_images(&job.images)
}

pub(super) fn validate_inline_images(images: &[String]) -> Result<()> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    const INVALID: &str = "图片无效，请粘贴 PNG、JPEG、WebP 或 GIF 图片。";
    const LIMIT_ERROR: &str = "每条消息的图片合计不能超过 8 MiB。";
    if images.len() > 8 {
        return Err("每条消息最多附加 8 项。".into());
    }
    let mut remaining = MAX_IMAGE_BYTES;
    for image in images {
        let (prefix, data) = image.split_once(',').ok_or(INVALID)?;
        if data.len() > remaining.div_ceil(3) * 4 {
            return Err(LIMIT_ERROR.into());
        }
        let bytes = STANDARD.decode(data).map_err(|_| INVALID)?;
        remaining = remaining.checked_sub(bytes.len()).ok_or(LIMIT_ERROR)?;
        // Accept inline clipboard bytes only. Never let the provider fetch a URL or open a local path.
        // 仅接收剪贴板内联数据，不允许通过图片参数请求外部网址或打开本地路径。
        let valid = match prefix {
            "data:image/png;base64" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            "data:image/jpeg;base64" => bytes.starts_with(b"\xff\xd8\xff"),
            "data:image/webp;base64" => {
                bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP")
            }
            "data:image/gif;base64" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
            _ => false,
        };
        if !valid {
            return Err(INVALID.into());
        }
    }
    Ok(())
}

pub(super) fn user_input(text: &str, images: &[String]) -> Value {
    let mut input = Vec::with_capacity(1 + images.len());
    if !text.trim().is_empty() {
        input.push(json!({"type":"text","text":text,"text_elements":[]}));
    }
    input.extend(images.iter().map(|url| json!({"type":"image","url":url})));
    Value::Array(input)
}

fn start(job: &ThreadRequest, thread: &str) -> Value {
    let mut params = json!({"threadId":thread});
    params["input"] = user_input(&job.prompt, &job.images);
    if let Some(settings) = &job.codex {
        if !settings.effort.is_empty() {
            params["effort"] = json!(settings.effort);
        }
        params["serviceTier"] = json!(if settings.fast == Some(true) {
            "priority"
        } else {
            "default"
        });
    }
    if let Some(access) = job.access {
        access.apply(&mut params, false);
    }
    request("turn/start", 3, params)
}

fn matches_scope(result: &Value, cwd: &Path, read_only: bool, access: Option<Access>) -> bool {
    access.map_or_else(
        || {
            result["approvalPolicy"] == (if read_only { "never" } else { "on-request" })
                && result["sandbox"]["type"]
                    == if read_only {
                        "readOnly"
                    } else {
                        "workspaceWrite"
                    }
        },
        |mode| mode.verified(result),
    ) && result["cwd"]
        .as_str()
        .and_then(|p| Path::new(p).canonicalize().ok())
        .as_deref()
        == Some(cwd)
}

#[derive(Default)]
pub(super) struct Turn {
    pub(super) id: String,
    pub(super) thread: String,
    pub(super) timeline: Timeline,
    answer: String,
    error: String,
    completed: bool,
    auto_review: bool,
    interrupted: bool,
}

impl Turn {
    fn end_retry(&mut self, ms: u64, report: &mut impl FnMut(Frame)) {
        if self.timeline.retry_group.take().is_some() {
            let mut frame = Frame::event("turn", ms);
            frame.signal = Some(json!({"kind":"retryEnd"}));
            report(frame);
        }
    }
    fn notification(&mut self, method: &str, p: &Value, ms: u64, report: &mut impl FnMut(Frame)) {
        if self.id.is_empty() || p["threadId"] != self.thread {
            return;
        }
        if method == "turn/completed" {
            if p["turn"]["id"] != self.id {
                return;
            }
            self.end_retry(ms, report);
            self.completed = true;
            self.interrupted = p["turn"]["status"] == "interrupted";
            let ok = p["turn"]["status"] == "completed";
            if !ok && !self.interrupted {
                self.error = p["turn"]["error"]["message"]
                    .as_str()
                    .unwrap_or("Codex turn failed.")
                    .to_owned();
            }
            report(Frame::event(if ok { "complete" } else { "failed" }, ms));
            return;
        }
        if p["turnId"] != self.id {
            return;
        }
        if method == "item/agentMessage/delta"
            && p["delta"].as_str().is_some_and(|s| !s.trim().is_empty())
        {
            self.end_retry(ms, report);
        }
        match method {
            "thread/tokenUsage/updated" => {
                let usage = &p["tokenUsage"];
                let Some(used) = usage["last"]["totalTokens"].as_u64().filter(|v| *v > 0) else {
                    return;
                };
                let window = usage["modelContextWindow"].as_u64().filter(|v| *v > 0);
                let mut f = Frame::event("turn", ms);
                f.signal = Some(json!({"kind":"usage","used":used,"window":window}));
                report(f);
            }
            "item/started" | "item/completed" => {
                let item = &p["item"];
                let done = method == "item/completed";
                if item["type"] == "agentMessage"
                    && item["text"].as_str().is_some_and(|s| !s.trim().is_empty())
                {
                    self.end_retry(ms, report);
                }
                if done && item["type"] == "agentMessage" && item["phase"] != "commentary" {
                    self.answer = item["text"].as_str().unwrap_or_default().to_owned();
                }
                if let Some(activity) = self.timeline.item(item, done, ms) {
                    report(Frame::event(activity, ms));
                }
                self.timeline.flush(ms, true, report);
            }
            "error" => {
                let message = p["error"]["message"].as_str().unwrap_or_default();
                if p["willRetry"] == true {
                    self.timeline.retry(message, ms);
                    self.timeline.flush(ms, true, report);
                    report(Frame::event("warning", ms));
                } else {
                    self.end_retry(ms, report);
                    self.error = message.to_owned();
                }
            }
            _ => self.timeline.delta(method, p, ms),
        }
    }
}

use std::sync::mpsc::Receiver;
const UNAVAILABLE: &str = "无法确认 Codex 使用的模型，请刷新列表或明确选择模型。";
const RESUME: &str = "原会话不可用，请取消恢复选项后新建会话。";
pub(super) const WRITER_BUSY: &str = "ubench:codex-writer-busy";
pub(super) const RESUME_INTERRUPTED: &str = "ubench:codex-resume-interrupted";

fn writer_conflict(error: &Value, thread: &str) -> bool {
    if error["code"] != -32600 {
        return false;
    }
    let message = error["message"].as_str().unwrap_or_default();
    ["already has an active writer", "is closing"]
        .iter()
        .any(|suffix| message.contains(&format!("thread {thread} {suffix}")))
}
const TIMEOUT: &str = "命令执行超时，请重试。";
const IDLE: Duration = Duration::from_secs(180);

struct Wire {
    write: SyncSender<Value>,
    rx: Receiver<Bytes>,
    log: Output,
    sequence: u64,
}
impl Wire {
    fn launch(ticket: &Ticket, mut cmd: Command, mut record: Option<&mut Run>) -> Result<Self> {
        let (mut stdin, stdout, stderr) = ticket.launch(&mut cmd)?;
        if let Some(r) = record.as_mut() {
            mark_running(ticket, r)?
        }
        let (tx, rx) = sync_channel(16);
        receive(stdout, tx.clone());
        read(stderr, 1, tx.clone());
        let (write, requests) = sync_channel::<Value>(16);
        std::thread::spawn(move || {
            while let Ok(row) = requests.recv() {
                let mut line = row.to_string();
                line.push('\n');
                if let Err(e) = stdin.write_all(line.as_bytes()) {
                    let _ = tx.send((0, Err(e)));
                    break;
                }
            }
        });
        let mut wire = Self {
            write,
            rx,
            log: Output::new("stderr"),
            sequence: 0,
        };
        let hello = wire.call(
            ticket,
            request(
                "initialize",
                1,
                json!({"clientInfo":{"name":"ubench","version":env!("CARGO_PKG_VERSION")}}),
            ),
            5,
        )?;
        if !hello["userAgent"].is_string() {
            return Err(CLOSED.into());
        }
        wire.send(json!({"method":"initialized","params":{}}))?;
        Ok(wire)
    }
    fn send(&self, v: Value) -> Result<()> {
        self.write.try_send(v).map_err(|_| CLOSED.to_owned())
    }
    fn next(&mut self) -> Result<Option<Value>> {
        match self.rx.recv_timeout(Duration::from_millis(40)) {
            Ok((1, Ok(data))) => {
                self.log.push(&data);
                self.log.partial.clear();
                Ok(None)
            }
            Ok((0, Ok(data))) => serde_json::from_slice(&data)
                .map(Some)
                .map_err(|_| CLOSED.to_owned()),
            Err(RecvTimeoutError::Timeout) => Ok(None),
            _ => Err(CLOSED.into()),
        }
    }
    fn call(&mut self, ticket: &Ticket, row: Value, secs: u64) -> Result<Value> {
        let key = row["id"].clone();
        let paged = matches!(
            row["method"].as_str(),
            Some("thread/turns/list" | "thread/items/list")
        );
        let resume = (row["method"] == "thread/resume")
            .then(|| row["params"]["threadId"].as_str().map(str::to_owned))
            .flatten();
        self.send(row)?;
        let until = Instant::now() + Duration::from_secs(secs);
        while Instant::now() < until {
            if ticket.cancelled() {
                return Err("已取消任务。".into());
            }
            let Some(row) = self.next()? else { continue };
            if !row["method"].is_null() {
                if !row["id"].is_null() {
                    self.send(
                        json!({"id":row["id"],"error":{"code":-32601,"message":"No active turn"}}),
                    )?
                }
                continue;
            }
            if row["id"] != key {
                continue;
            }
            if matches!(row["error"]["code"].as_i64(), Some(-32601 | -32602)) && paged {
                return Err(recovery::UNSUPPORTED.into());
            }
            if let Some(err) = row["error"]["message"].as_str() {
                if resume
                    .as_deref()
                    .is_some_and(|id| writer_conflict(&row["error"], id))
                {
                    return Err(WRITER_BUSY.into());
                }
                return Err(err.chars().take(1024).collect());
            }
            return Ok(row["result"].clone());
        }
        Err(TIMEOUT.into())
    }
    // Only retry acquisition before turn/start. Never replay user input.
    // 只在发起轮次前重试获取会话，绝不重复发送用户输入。
    fn open_thread(
        &mut self,
        ticket: &Ticket,
        mut setup: Value,
        waiting: impl FnOnce(),
    ) -> Result<Value> {
        if setup["method"] != "thread/resume" {
            return self.call(ticket, setup, 45);
        }
        let result = match self.call(ticket, setup.clone(), 45) {
            Err(e) if e == WRITER_BUSY => {
                waiting();
                for _ in 0..30 {
                    if ticket.cancelled() || ticket.worker.requested.load(Ordering::Acquire) {
                        return Err("已取消任务。".into());
                    }
                    std::thread::sleep(Duration::from_millis(40));
                }
                setup["id"] = json!(18);
                self.call(ticket, setup, 8)
            }
            result => result,
        };
        result.map_err(|e| {
            if e == CLOSED || e == TIMEOUT {
                RESUME_INTERRUPTED.into()
            } else {
                e
            }
        })
    }
    fn models(&mut self, ticket: &Ticket) -> Result<Vec<Value>> {
        let mut cursor = Value::Null;
        let mut list = vec![];
        for _ in 0..8 {
            let result = self.call(
                ticket,
                request(
                    "model/list",
                    12,
                    json!({"limit":100,"cursor":cursor,"includeHidden":false}),
                ),
                6,
            )?;
            for m in result["data"].as_array().ok_or(UNAVAILABLE)? {
                if m["hidden"] == true {
                    continue;
                }
                let slug = m["model"]
                    .as_str()
                    .or_else(|| m["id"].as_str())
                    .unwrap_or("");
                if codex::valid_model(slug) {
                    list.push(json!({"slug":slug,"display_name":m["displayName"].as_str().unwrap_or(slug),
                        "default_reasoning_level":m["defaultReasoningEffort"].as_str().unwrap_or(""),
                        "supported_reasoning_levels":m["supportedReasoningEfforts"].as_array().into_iter().flatten().filter_map(|l|l["reasoningEffort"].as_str().map(|s|json!({"effort":s}))).collect::<Vec<_>>(),
                        "additional_speed_tiers":m["additionalSpeedTiers"].as_array().into_iter().flatten().filter_map(|v|v.as_str()).collect::<Vec<_>>(),
                        "service_tiers":m["serviceTiers"].as_array().cloned().unwrap_or_default(),"default":m["isDefault"]==true}));
                }
                if list.len() >= 512 {
                    return Ok(list);
                }
            }
            cursor = result["nextCursor"].clone();
            if cursor.as_str().is_none_or(str::is_empty) {
                break;
            }
        }
        Ok(list)
    }
    fn default_model(&mut self, ticket: &Ticket, cwd: &Path) -> Result<String> {
        let config = self.call(ticket, request("config/read", 11, json!({"cwd":cwd})), 5)?;
        if let Some(m) = config["config"]["model"]
            .as_str()
            .filter(|s| codex::valid_model(s))
        {
            return Ok(m.into());
        }
        self.models(ticket)?
            .iter()
            .find(|m| m["default"] == true)
            .and_then(|m| m["slug"].as_str())
            .map(str::to_owned)
            .ok_or_else(|| UNAVAILABLE.to_owned())
    }
}

fn mark_running(ticket: &Ticket, record: &mut Run) -> Result<()> {
    let pid = ticket
        .worker
        .child
        .lock()
        .map_err(|e| e.to_string())?
        .as_ref()
        .ok_or(CLOSED)?
        .id();
    record.started(pid)
}
fn release(ticket: &Ticket) {
    if let Ok(mut child) = ticket.worker.child.lock() {
        child.take();
    }
}
fn command(config: &Path, cwd: &Path) -> Result<Command> {
    let (exe, mut args) =
        utermd_local::agents::resolve(config, "codex").map_err(|e| e.to_string())?;
    args.extend(["app-server".into(), "--listen".into(), "stdio://".into()]);
    let mut cmd = safe_command(&exe, &args)?;
    cmd.current_dir(cwd);
    Ok(cmd)
}
pub(in crate::workbench) fn catalog(
    config: &Path,
    cwd: &Path,
    ticket: &Ticket,
) -> Result<Vec<Value>> {
    let result =
        Wire::launch(ticket, command(config, cwd)?, None).and_then(|mut w| w.models(ticket));
    release(ticket);
    result
}

#[derive(PartialEq)]
struct Scope {
    cwd: PathBuf,
    pnpm_copy: bool,
    branch: Option<String>,
    read_only: bool,
    access: Option<Access>,
    options: Option<codex::Options>,
    program: PathBuf,
    args: Vec<std::ffi::OsString>,
    stamps: Vec<Option<std::time::SystemTime>>,
}
impl Scope {
    fn new(cmd: &Command, cwd: &Path, job: &ThreadRequest, pnpm_copy: bool) -> Self {
        let home = std::env::var_os("CODEX_HOME")
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
                    .map(|p| PathBuf::from(p).join(".codex"))
            });
        let mut paths = vec![PathBuf::from(cmd.get_program())];
        if let Some(dir) = home {
            paths.extend([dir.join("auth.json"), dir.join("config.toml")]);
        }
        paths.extend(cwd.ancestors().map(|dir| dir.join(".codex/config.toml")));
        Self {
            cwd: cwd.to_owned(),
            pnpm_copy,
            branch: job.branch.clone(),
            read_only: job.read_only,
            access: job.access,
            options: job.codex.clone(),
            program: cmd.get_program().into(),
            args: cmd.get_args().map(|p| p.to_owned()).collect(),
            stamps: paths
                .iter()
                .map(|p| p.metadata().and_then(|m| m.modified()).ok())
                .collect(),
        }
    }
}
pub(super) struct Parked {
    at: Instant,
    scope: Scope,
    child: BackgroundChild,
    wire: Wire,
    thread: String,
    model: String,
}
impl Parked {
    fn take(
        ticket: &Ticket,
        job: &ThreadRequest,
        scope: &Scope,
        resume: Option<&str>,
    ) -> Option<(Wire, String)> {
        let mut idle = ticket.pool.0.lock().ok()?.idle.remove(&job.thread)?;
        if resume != Some(idle.thread.as_str())
            || idle.at.elapsed() >= IDLE
            || idle.scope != *scope
            || idle.child.try_wait().ok()?.is_some()
        {
            return None;
        }
        let mut slot = ticket.worker.child.lock().ok()?;
        if ticket.cancelled() {
            return None;
        }
        *slot = Some(idle.child);
        Some((idle.wire, idle.model))
    }
    fn park(self, ticket: &Ticket, key: &str) {
        let Ok(mut state) = ticket.pool.0.lock() else {
            return;
        };
        if state.stopping || ticket.cancelled() {
            return;
        }
        if state.idle.len() >= 3 {
            if let Some(old) = state
                .idle
                .iter()
                .min_by_key(|(_, s)| s.at)
                .map(|(k, _)| k.clone())
            {
                state.idle.remove(&old);
            }
        }
        state.idle.insert(key.into(), self);
        if !state.reaping {
            state.reaping = true;
            let pool = Arc::downgrade(&ticket.pool.0);
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(15));
                let Some(pool) = pool.upgrade() else { break };
                let Ok(mut state) = pool.lock() else { break };
                state
                    .idle
                    .retain(|_, s| s.at.elapsed() < IDLE && matches!(s.child.try_wait(), Ok(None)));
                if state.idle.is_empty() {
                    state.reaping = false;
                    break;
                }
            });
        }
    }
}

impl Turn {
    fn handle(
        &mut self,
        row: Value,
        wire: &Wire,
        ctrl: &mut interaction::Controls,
        readonly: bool,
        ms: u64,
        report: &mut impl FnMut(Frame),
    ) -> Result<()> {
        if let Some(method) = row["method"].as_str() {
            let p = &row["params"];
            if !row["id"].is_null() {
                if let Some(response) = ctrl.request(&row, self, readonly, ms, report)? {
                    wire.send(response)?
                }
            } else if method == "item/autoApprovalReview/completed"
                && self.auto_review
                && p["threadId"] == self.thread
                && p["turnId"] == self.id
                && !self.id.is_empty()
            {
                ctrl.review(p, ms, report);
            } else if method == "serverRequest/resolved" && p["threadId"] == self.thread {
                ctrl.resolved(&p["requestId"], ms, report);
            } else {
                self.notification(method, p, ms, report)
            }
        } else {
            ctrl.ack(&row, self)
        }
        Ok(())
    }

    fn restore(&mut self, result: &Value, ms: u64, report: &mut impl FnMut(Frame)) -> bool {
        let thread = &result["thread"];
        if self.id.is_empty() || thread["id"] != self.thread {
            return false;
        }
        let Some(saved) = thread["turns"]
            .as_array()
            .and_then(|rows| rows.iter().find(|v| v["id"] == self.id))
        else {
            return false;
        };
        if !matches!(
            saved["status"].as_str(),
            Some("completed" | "failed" | "interrupted")
        ) {
            return false;
        }
        for item in saved["items"].as_array().into_iter().flatten() {
            if item["id"].is_string() {
                self.notification(
                    "item/completed",
                    &json!({"threadId":self.thread,"turnId":self.id,"item":item}),
                    ms,
                    report,
                );
            }
        }
        self.notification(
            "turn/completed",
            &json!({"threadId":self.thread,"turn":saved}),
            ms,
            report,
        );
        true
    }
}

#[derive(Default)]
struct Early {
    bytes: usize,
    events: Vec<(Value, u64)>,
}
impl Early {
    fn push(&mut self, row: Value, ms: u64) -> Result<()> {
        if matches!(
            row["method"].as_str(),
            Some("item/started" | "item/completed")
        ) && row["params"]["item"]["type"] == "userMessage"
        {
            return Ok(());
        }
        self.bytes += row.to_string().len();
        if self.events.len() >= 512 || self.bytes > LIMIT as usize {
            return Err("会话事件过多，请检查本轮结果。".into());
        }
        self.events.push((row, ms));
        Ok(())
    }
}

fn resume_after_disconnect(
    ticket: &Ticket,
    cwd: &Path,
    cmd: Command,
    record: &mut Run,
    turn: &mut Turn,
    ms: u64,
    report: &mut impl FnMut(Frame),
) -> Result<()> {
    // Only read the recorded turn. An interrupted connection cannot prove a write failed.
    // 只补读已登记的轮次，连接中断不能证明写操作失败。
    interaction::recovering(ms, report);
    release(ticket);
    record.finished()?;
    let mut link = Wire::launch(ticket, cmd, Some(record))?;
    let read =
        recovery::read_turn(&mut link, ticket, cwd, &turn.thread, &turn.id)?.ok_or(CLOSED)?;
    if turn.restore(&read, ms, report) {
        Ok(())
    } else {
        Err(CLOSED.into())
    }
}

fn verify(
    result: &Value,
    cwd: &Path,
    job: &ThreadRequest,
    resume: Option<&str>,
    expected: Option<&str>,
) -> Result<(String, String)> {
    let thread = result["thread"]["id"]
        .as_str()
        .filter(|v| id(v).is_ok())
        .ok_or(CLOSED)?;
    if !matches_scope(result, cwd, job.read_only, job.access) || resume.is_some_and(|r| r != thread)
    {
        return Err(if job.access.is_some() { POLICY } else { RESUME }.into());
    }
    let actual = result["model"]
        .as_str()
        .filter(|m| codex::valid_model(m))
        .ok_or(UNAVAILABLE)?;
    if expected.is_some_and(|v| v != actual) {
        return Err(UNAVAILABLE.into());
    }
    let fast = job.codex.as_ref().and_then(|c| c.fast) == Some(true);
    if result.get("serviceTier").is_some()
        && matches!(result["serviceTier"].as_str(), Some("priority" | "fast")) != fast
    {
        return Err("Codex 返回的速度模式与选择不符，已停止发送。".into());
    }
    Ok((thread.into(), actual.into()))
}

// The compatibility path ends before submission. A disconnect must never replay a prompt.
// 兼容路径只允许在提交前启用，连接中断后绝不重放提示词。
pub(super) fn run(
    config: &Path,
    cwd: &Path,
    job: &ThreadRequest,
    resume: Option<&str>,
    ticket: &Ticket,
    record: &mut Run,
    report: &mut impl FnMut(Frame),
) -> Result<Option<Outcome>> {
    let began = Instant::now();
    let elapsed = || began.elapsed().as_millis() as u64;
    let mut cmd = command(config, cwd)?;
    let pnpm_copy = codex_pnpm_env(&mut cmd, cwd);
    let scope = Scope::new(&cmd, cwd, job, pnpm_copy);
    let mut kept = Parked::take(ticket, job, &scope, resume);
    if let Some((wire, _)) = kept.as_mut() {
        mark_running(ticket, record)?;
        if wire
            .call(ticket, request("config/read", 17, json!({"cwd":cwd})), 4)
            .is_err()
        {
            release(ticket);
            record.finished()?;
            kept = None;
        }
    }
    let reused = kept.is_some();
    let (mut wire, thread, model) = if let Some((wire, model)) = kept {
        (wire, resume.ok_or(RESUME)?.to_owned(), model)
    } else {
        let mut wire = match Wire::launch(ticket, cmd, Some(record)) {
            Ok(w) => w,
            Err(e) if ticket.cancelled() => return Err(e),
            Err(_) => {
                release(ticket);
                record.finished()?;
                return Ok(None);
            }
        };
        report(Frame::event("started", elapsed()));
        let mut setup = open(job, cwd, resume);
        if resume.is_some() && !setup["params"]["model"].is_string() {
            setup["params"]["model"] = json!(wire.default_model(ticket, cwd)?);
        }
        let expected = setup["params"]["model"].as_str().map(str::to_owned);
        let result = wire
            .open_thread(ticket, setup, || {
                let mut f = Frame::event("session", elapsed());
                f.signal = Some(json!({"kind":"writerWait"}));
                report(f);
            })
            .map_err(|e| {
                if resume.is_some() && (e.contains("not found") || e.contains("no rollout")) {
                    RESUME.to_owned()
                } else if job.access.is_some()
                    && [
                        "approvalsReviewer",
                        "auto_review",
                        "approvalPolicy",
                        "sandboxPolicy",
                    ]
                    .iter()
                    .any(|field| e.contains(field))
                {
                    POLICY.to_owned()
                } else {
                    e
                }
            })?;
        let (thread, model) = verify(&result, cwd, job, resume, expected.as_deref())?;
        record.remember(&thread)?;
        (wire, thread, model)
    };
    let mut turn = Turn {
        thread,
        auto_review: job.access == Some(Access::Auto),
        ..Default::default()
    };
    let mut ctrl = interaction::Controls::default();
    let (tx, rx) = sync_channel(8);
    *ticket.worker.controls.lock().map_err(|e| e.to_string())? = Some(tx);
    report(Frame::event("session", elapsed()));
    wire.sequence += 1;
    let key = 1000000 + wire.sequence;
    let mut launch = start(job, &turn.thread);
    launch["id"] = json!(key);
    launch["params"]["model"] = json!(model);
    if ticket.cancelled() || ticket.worker.requested.load(Ordering::Acquire) {
        return Err("已取消任务。".into());
    }
    wire.send(launch)?;
    let sent_at = Instant::now();
    let mut early = Early::default();
    let mut stopping = None;
    let mut timed_out = false;
    let mut disconnected = false;
    let mut interrupted = false;
    while !turn.completed && !ticket.cancelled() {
        let ms = elapsed();
        turn.timeline.flush(ms, false, report);
        if ticket.worker.requested.load(Ordering::Acquire) {
            let at = stopping.get_or_insert_with(Instant::now);
            if at.elapsed() > Duration::from_secs(4) {
                break;
            }
            if !turn.id.is_empty() && !interrupted {
                interrupted = true;
                if wire
                    .send(request(
                        "turn/interrupt",
                        4,
                        json!({"threadId":turn.thread,"turnId":turn.id}),
                    ))
                    .is_err()
                {
                    break;
                }
            }
        } else if sent_at.elapsed()
            >= Duration::from_secs(if turn.id.is_empty() { 90 } else { 7200 })
        {
            timed_out = true;
            break;
        }
        if !turn.id.is_empty() && stopping.is_none() {
            ctrl.expire();
            while let Ok(cmd) = rx.try_recv() {
                ctrl.handle(cmd, &turn, |row| wire.send(row))
            }
        }
        let row = match wire.next() {
            Ok(Some(v)) => v,
            Ok(None) => continue,
            Err(_) => {
                disconnected = true;
                break;
            }
        };
        if turn.id.is_empty() {
            if row["id"] != key || row["method"].is_string() {
                if row["method"].is_string() {
                    early.push(row, ms)?
                }
                continue;
            }
            let Some(turn_id) = row["result"]["turn"]["id"]
                .as_str()
                .filter(|id| !id.is_empty())
            else {
                turn.error = row["error"]["message"]
                    .as_str()
                    .unwrap_or(CLOSED)
                    .to_owned();
                break;
            };
            turn.id = turn_id.to_owned();
            record.confirm(&turn.thread, &turn.id)?;
            interaction::ready(&model, reused, ms, report);
            for (event, at) in std::mem::take(&mut early.events) {
                turn.handle(event, &wire, &mut ctrl, job.read_only, at, report)?;
                if turn.completed {
                    break;
                }
            }
        } else {
            turn.handle(row, &wire, &mut ctrl, job.read_only, ms, report)?
        }
    }
    ticket
        .worker
        .controls
        .lock()
        .map_err(|e| e.to_string())?
        .take();
    let cancelled =
        turn.interrupted || ticket.cancelled() || ticket.worker.requested.load(Ordering::Acquire);
    if disconnected
        && !cancelled
        && !turn.id.is_empty()
        && resume_after_disconnect(
            ticket,
            cwd,
            command(config, cwd)?,
            record,
            &mut turn,
            elapsed(),
            report,
        )
        .is_err()
    {
        let mut frame = Frame::event("turn", elapsed());
        frame.signal = Some(json!({"kind":"unconfirmed"}));
        report(frame);
        turn.error = "连接已中断，无法确认本轮结果。请检查文件和执行记录，未自动重发。".into()
    }
    let cancelled =
        cancelled || turn.interrupted || ticket.worker.requested.load(Ordering::Acquire);
    let success = turn.completed && turn.error.is_empty() && !cancelled;
    if !turn.timeline.ends_with_answer() {
        turn.answer.clear()
    }
    let clipped = turn.answer.len() > MAX_BYTES;
    turn.answer.truncate(
        turn.answer
            .floor_char_boundary(MAX_BYTES.min(turn.answer.len())),
    );
    let log = std::mem::replace(&mut wire.log, Output::new("stderr"));
    let truncated = log.truncated || clipped || turn.timeline.clipped;
    let mut stderr = log.text();
    if !success && !cancelled {
        stderr.push('\n');
        stderr.push_str(if turn.error.is_empty() {
            CLOSED
        } else {
            &turn.error
        });
    }
    if !disconnected && turn.completed && (success || turn.interrupted) && ctrl.clear() {
        let child = ticket
            .worker
            .child
            .lock()
            .map_err(|e| e.to_string())?
            .take();
        if let Some(child) = child {
            record.parked()?;
            Parked {
                at: Instant::now(),
                scope,
                wire,
                child,
                thread: turn.thread,
                model,
            }
            .park(ticket, &job.thread);
        }
    }
    Ok(Some(Outcome {
        success,
        code: (!cancelled).then_some(i32::from(!success)),
        cancelled,
        // A stop request alone cannot distinguish a timeout or a concurrent normal completion.
        // 仅凭停止请求，无法区分超时、正常结束和已确认中断。
        interruption_confirmed: interrupted && turn.interrupted,
        timed_out,
        truncated,
        stdout_incomplete: clipped,
        elapsed_ms: elapsed(),
        stdout: turn.answer,
        stderr,
        steps: Some(turn.timeline.finish()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writer_retry_is_scoped_to_the_same_thread_and_only_reopens_it() {
        let error = json!({"code":-32600,"message":"thread t1 already has an active writer"});
        assert!(writer_conflict(&error, "t1"));
        assert!(!writer_conflict(&error, "t2"));
        assert!(!writer_conflict(
            &json!({"code":-1,"message":error["message"]}),
            "t1"
        ));
        for mode in ["ready", "busy", "cancel", "closed"] {
            let ticket = Jobs::default()
                .reserve(&uuid::Uuid::new_v4().to_string(), None)
                .unwrap();
            let (write, sent) = sync_channel(4);
            let (send, rx) = sync_channel(4);
            let mut wire = Wire {
                write,
                rx,
                log: Output::new("stderr"),
                sequence: 0,
            };
            let reply = |v: Value| send.send((0, Ok(v.to_string().into_bytes()))).unwrap();
            reply(json!({"id":2,"error":error}));
            if mode == "ready" {
                reply(json!({"id":18,"result":{"key":"ok"}}))
            } else if mode != "closed" {
                reply(json!({"id":18,"error":error}))
            }
            drop(send);
            let setup = request("thread/resume", 2, json!({"threadId":"t1"}));
            let result = wire.open_thread(&ticket, setup, || {
                if mode == "cancel" {
                    ticket.worker.stop()
                }
            });
            let calls: Vec<_> = sent.try_iter().collect();
            assert!(calls
                .iter()
                .all(|v| v["method"] == "thread/resume" && v["params"]["threadId"] == "t1"));
            assert_eq!(calls.len(), if mode == "cancel" { 1 } else { 2 });
            match mode {
                "ready" => assert_eq!(result.unwrap()["key"], "ok"),
                "busy" => assert_eq!(result.unwrap_err(), WRITER_BUSY),
                "closed" => assert_eq!(result.unwrap_err(), RESUME_INTERRUPTED),
                _ => assert!(result.is_err()),
            }
        }
    }

    #[test]
    fn permission_modes_validate_sandbox_and_reviewer_on_start_and_resume() {
        let cwd = std::env::current_dir().unwrap().canonicalize().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        for (mode, policy, sandbox, kind, reviewer) in [
            ("ask", "on-request", "read-only", "readOnly", Some("user")),
            (
                "auto",
                "on-request",
                "workspace-write",
                "workspaceWrite",
                Some("auto_review"),
            ),
            (
                "full",
                "never",
                "danger-full-access",
                "dangerFullAccess",
                None,
            ),
        ] {
            let job: ThreadRequest = serde_json::from_value(json!({
                "id":"run", "thread":"session", "directory":cwd, "agent":"codex",
                "prompt":"plan", "readOnly":false, "access":mode
            }))
            .unwrap();
            for resume in [None, Some(thread.as_str())] {
                let params = &open(&job, &cwd, resume)["params"];
                assert_eq!(params["sandbox"], sandbox);
                assert_eq!(params["approvalPolicy"], policy);
                assert_eq!(params["approvalsReviewer"].as_str(), reviewer);
                assert_eq!(
                    start(&job, &thread)["params"]["approvalsReviewer"].as_str(),
                    reviewer
                );
                let mut actual = json!({"thread":{"id":thread},"cwd":cwd,"model":"sample","approvalPolicy":policy,"approvalsReviewer":reviewer,"sandbox":{"type":kind}});
                assert!(verify(&actual, &cwd, &job, resume, None).is_ok());
                if reviewer.is_some() {
                    actual["approvalsReviewer"] = Value::Null;
                    assert!(verify(&actual, &cwd, &job, resume, None).is_err());
                    actual["approvalsReviewer"] = json!(reviewer);
                }
                actual["sandbox"]["type"] = json!("unexpected");
                assert!(verify(&actual, &cwd, &job, resume, None).is_err());
            }
        }
    }
    #[test]
    fn context_usage_is_measured_for_the_current_thread_and_turn() {
        let mut turn = Turn {
            thread: "chat".into(),
            id: "main".into(),
            ..Default::default()
        };
        let mut events = vec![];
        for (thread, id, used, window) in [
            ("sub", "main", 40, 80),
            ("chat", "previous", 99, 100),
            ("chat", "main", 0, 80),
            ("chat", "main", 42, 100),
            ("chat", "main", 12, 0),
        ] {
            let update = json!({
                "threadId":thread,"turnId":id,
                "tokenUsage":{"total":{"totalTokens":123456},"last":{"totalTokens":used},"modelContextWindow":window}
            });
            turn.notification("thread/tokenUsage/updated", &update, 0, &mut |f| {
                events.push(f.signal.unwrap())
            });
        }
        assert_eq!(
            events,
            vec![
                json!({"kind":"usage","used":42,"window":100}),
                json!({"kind":"usage","used":12,"window":null})
            ]
        );
    }
    #[test]
    fn incomplete_review_shows_the_denial_without_an_approval() {
        let mut ctrl = interaction::Controls::default();
        let mut frames = vec![];
        for (id, action) in [
            (
                "command",
                json!({"type":"command","command":"pwd","cwd":"/","source":"unknown"}),
            ),
            (
                "exec",
                json!({"type":"execve","program":"pwd","cwd":"/","source":"shell"}),
            ),
            (
                "protocol",
                json!({"type":"networkAccess","protocol":"other","host":"test","target":"test","port":80}),
            ),
            ("patch", json!({"type":"applyPatch","files":[],"cwd":"/"})),
        ] {
            let p = json!({
                "reviewId":id, "turnId":"main", "startedAtMs":1, "completedAtMs":2,
                "review":{"status":"denied","rationale":"scope"}, "action":action
            });
            ctrl.review(&p, 0, &mut |f| frames.push(f.signal.unwrap()));
        }
        assert_eq!(frames.len(), 4);
        assert!(frames.iter().all(|f| f["kind"] == "denial"));
    }

    #[test]
    fn auto_review_binds_once_to_a_specific_denial_and_waits_for_confirmation() {
        let mut ctrl = interaction::Controls::default();
        let turn = Turn {
            thread: "chat".into(),
            id: "main".into(),
            ..Default::default()
        };
        let p = json!({"reviewId":"r","turnId":"main","startedAtMs":1,"completedAtMs":2,"review":{"status":"denied","rationale":"scope"},"action":{"type":"command","source":"unifiedExec","command":"git status","cwd":"/repo"}});
        let mut frames = vec![];
        for _ in 0..2 {
            ctrl.review(&p, 0, &mut |f| frames.push(f.signal.unwrap()));
        }
        assert_eq!(frames.len(), 2);
        assert_eq!(frames[1]["action"], "review");
        let token = frames[1]["token"].as_u64().unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let cmd = || interaction::Command {
            action: interaction::Action::Reply {
                allow: true,
                answers: vec![],
                token,
            },
            ack: tx.clone(),
        };
        let sent = std::cell::RefCell::new(Value::Null);
        ctrl.handle(cmd(), &turn, |v| {
            *sent.borrow_mut() = v;
            Ok(())
        });
        let sent = sent.into_inner();
        assert_eq!(sent["method"], "thread/approveGuardianDeniedAction");
        assert_eq!(sent["params"]["event"]["id"], "r");
        assert_eq!(sent["params"]["event"]["action"]["source"], "unified_exec");
        assert!(rx.try_recv().is_err());
        ctrl.ack(&json!({"id":sent["id"],"result":{}}), &turn);
        assert!(rx.recv().unwrap().is_ok());
        ctrl.handle(cmd(), &turn, |_| panic!("duplicate grant"));
        assert!(rx.recv().unwrap().is_err());
    }
    #[test]
    fn stream_scopes_notifications_and_keeps_commentary_without_repeating_the_answer() {
        let mut turn = Turn {
            thread: "host".into(),
            id: "main".into(),
            ..Default::default()
        };
        let mut events = vec![];
        let mut report = |frame: Frame| events.push(frame);
        let mut send = |method: &str, p: Value| turn.notification(method, &p, 145, &mut report);
        send(
            "item/completed",
            json!({"threadId":"other","turnId":"main","item":{"id":"abc","type":"agentMessage","text":"private"}}),
        );
        send(
            "turn/completed",
            json!({"threadId":"host","turn":{"id":"other","status":"failed"}}),
        );
        send(
            "item/completed",
            json!({"threadId":"host","turnId":"main","item":{"id":"a","type":"agentMessage","phase":"commentary","text":"Checking"}}),
        );
        send(
            "error",
            json!({"threadId":"host","turnId":"main","willRetry":true,"error":{"message":"retry"}}),
        );
        send(
            "item/completed",
            json!({"threadId":"host","turnId":"main","item":{"id":"b","type":"commandExecution","exitCode":2,"aggregatedOutput":"invalid"}}),
        );
        send(
            "item/agentMessage/delta",
            json!({"threadId":"host","turnId":"main","itemId":"c","delta":"Do"}),
        );
        send(
            "item/completed",
            json!({"threadId":"host","turnId":"main","item":{"id":"c","type":"agentMessage","text":"Done"}}),
        );
        send(
            "turn/completed",
            json!({"threadId":"host","turn":{"id":"main","status":"completed"}}),
        );
        assert!(turn.completed && !turn.interrupted && turn.error.is_empty());
        assert_eq!(turn.answer, "Done");
        let steps = serde_json::to_value(turn.timeline.finish()).unwrap();
        assert_eq!(steps.as_array().unwrap().len(), 3);
        assert_eq!(steps[0]["output"], "Checking");
        assert_eq!(steps[1]["kind"], "retry");
        assert_eq!(steps[2]["state"], "failed");
        assert!(!serde_json::to_string(&events).unwrap().contains("private"));
    }

    #[test]
    fn full_image_echo_fits_one_frame_and_never_fills_the_early_event_queue() {
        let (tx, rx) = sync_channel(2);
        let mut data = vec![b'A'; MAX_IMAGE_BYTES.div_ceil(3) * 4 + 64 * 1024];
        data.extend_from_slice(b"\n{}\n");
        receive(std::io::Cursor::new(data), tx);
        assert!(rx.recv().unwrap().1.unwrap().len() > MAX_IMAGE_BYTES);
        assert_eq!(rx.recv().unwrap().1.unwrap(), b"{}\n");

        let mut early = Early::default();
        for method in ["item/started", "item/completed"] {
            let row = json!({"method":method,"params":{"item":{"type":"userMessage"}}});
            early.push(row, 1).unwrap();
        }
        assert!(early.events.is_empty());
        assert_eq!(early.bytes, 0);
    }

    #[test]
    fn steer_accepts_inline_images_and_waits_for_the_current_turn() {
        let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
        let turn = Turn {
            thread: "chat".into(),
            id: "active".into(),
            ..Default::default()
        };
        let mut ctrl = interaction::Controls::default();
        let command = |action| {
            let (ack, rx) = std::sync::mpsc::channel();
            (
                interaction::Command {
                    action: serde_json::from_value(action).unwrap(),
                    ack,
                },
                rx,
            )
        };
        for action in [
            json!({"kind":"steer","text":" "}),
            json!({"kind":"steer","text":"see","images":["file:///tmp/private.png"]}),
            json!({"kind":"steer","text":"","images":[png,"data:image/png;base64,AA=="]}),
            json!({"kind":"steer","text":"see","images":vec![png; 9]}),
        ] {
            let (cmd, rx) = command(action);
            ctrl.handle(cmd, &turn, |_| panic!("invalid input sent"));
            assert!(rx.try_recv().unwrap().is_err());
            assert!(ctrl.clear());
        }
        let image = json!({"type":"image","url":png});
        let text = json!({"type":"text","text":"see","text_elements":[]});
        for (action, expected) in [
            (
                json!({"kind":"steer","text":"" ,"images":[png]}),
                json!([image]),
            ),
            (
                json!({"kind":"steer","text":"see","images":[png,png]}),
                json!([text, image, image]),
            ),
            (json!({"kind":"steer","text":"see"}), json!([text])),
        ] {
            let (cmd, rx) = command(action);
            let (sent, wire) = std::sync::mpsc::channel();
            ctrl.handle(cmd, &turn, |v| {
                sent.send(v).unwrap();
                Ok(())
            });
            let row = wire.try_recv().unwrap();
            assert_eq!(row["method"], "turn/steer");
            assert_eq!(row["params"]["threadId"], "chat");
            assert_eq!(row["params"]["expectedTurnId"], "active");
            assert_eq!(row["params"]["input"], expected);
            assert!(!ctrl.clear());
            assert!(rx.try_recv().is_err());
            ctrl.ack(&json!({"id":row["id"],"result":{"turnId":"active"}}), &turn);
            rx.try_recv().unwrap().unwrap();
            assert!(ctrl.clear());
        }
    }

    #[test]
    fn images_are_inline_only_and_belong_to_exactly_one_turn() {
        let mut job:ThreadRequest=serde_json::from_value(json!({"id":"run","thread":"session","directory":"/","agent":"codex","prompt":"inspect","readOnly":true})).unwrap();
        let png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
        assert_eq!(
            start(&job, "thread")["params"]["input"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        job.images = vec![png.into(), png.into()];
        validate_images(&job).unwrap();
        let sent = start(&job, "thread");
        assert_eq!(sent["params"]["input"][0]["text"], "inspect");
        assert_eq!(
            sent["params"]["input"][1],
            json!({"type":"image","url":png})
        );
        assert_eq!(sent["params"]["input"].as_array().unwrap().len(), 3);
        assert!(!open(&job, Path::new("/"), Some("thread"))
            .to_string()
            .contains("base64"));
        job.agent = "claude".into();
        assert!(validate_images(&job).is_err());
        job.agent = "codex".into();
        for invalid in [
            "https://example.test/img.png",
            "file:///tmp/image.png",
            "data:image/png;base64,AA==",
            "data:image/png;base64,?",
            "data:image/svg+xml;base64,PHN2Zy8+",
        ] {
            job.images = vec![invalid.into()];
            assert!(validate_images(&job).is_err());
        }
        job.images = vec![png.into(); 9];
        assert!(validate_images(&job).is_err());
        job.images = vec![format!(
            "data:image/png;base64,{}",
            "A".repeat(12 * 1024 * 1024)
        )];
        assert!(validate_images(&job).is_err());
    }

    #[test]
    fn resume_preserves_model_effort_and_scope_and_keeps_prompt_out_of_setup() {
        let cwd = std::env::current_dir().unwrap().canonicalize().unwrap();
        let job:ThreadRequest=serde_json::from_value(json!({"id":"run","thread":"session","directory":cwd,"agent":"codex","prompt":"my prompt","readOnly":true,"codex":{"model":"sample","effort":"high","fast":true}})).unwrap();
        let hello = open(&job, &cwd, Some("before"));
        assert_eq!(hello["method"], "thread/resume");
        assert!(!hello.to_string().contains("my prompt"));
        assert_eq!(hello["params"]["model"], "sample");
        assert_eq!(hello["params"]["sandbox"], "read-only");
        let turn = start(&job, "before");
        assert_eq!(turn["params"]["effort"], "high");
        assert_eq!(turn["params"]["serviceTier"], "priority");
        assert_eq!(turn["params"]["input"][0]["text"], "my prompt");
        let result =
            json!({"approvalPolicy":"on-request","cwd":cwd,"sandbox":{"type":"workspaceWrite"}});
        assert!(matches_scope(&result, &cwd, false, None));
        assert!(!matches_scope(&result, &cwd, true, None));
    }
}

#[cfg(test)]
mod session_tests {
    use super::*;
    fn active() -> Turn {
        Turn {
            id: "run".into(),
            thread: "thread".into(),
            ..Default::default()
        }
    }

    #[test]
    fn retries_are_scoped_and_only_model_output_or_terminal_events_end_them() {
        let mut turn = active();
        let mut rows = vec![];
        let mut report = |frame: Frame| rows.push(frame);
        let params = json!({"threadId":"thread","turnId":"run","willRetry":true,"error":{"message":"timeout"}});
        for i in 0..4 {
            turn.notification("error", &params, i, &mut report);
        }
        let group = turn.timeline.retry_group.unwrap();
        for (method, thread, id, delta) in [
            ("item/commandExecution/outputDelta", "thread", "run", "text"),
            ("item/agentMessage/delta", "thread", "other", "text"),
            ("item/agentMessage/delta", "other", "run", "text"),
            ("item/agentMessage/delta", "thread", "run", "  "),
        ] {
            turn.notification(
                method,
                &json!({"threadId":thread,"turnId":id,"delta":delta}),
                9,
                &mut report,
            );
            assert_eq!(turn.timeline.retry_group, Some(group));
        }
        turn.notification(
            "item/agentMessage/delta",
            &json!({"threadId":"thread","turnId":"run","delta":"ok"}),
            10,
            &mut report,
        );
        assert!(turn.timeline.retry_group.is_none());
        turn.notification("error", &params, 11, &mut report);
        assert_ne!(turn.timeline.retry_group, Some(group));
        turn.notification("error",&json!({"threadId":"thread","turnId":"run","willRetry":false,"error":{"message":"failed"}}),12,&mut report);
        assert!(turn.timeline.retry_group.is_none());
        assert_eq!(turn.error, "failed");
        turn.notification("error", &params, 13, &mut report);
        turn.notification(
            "turn/completed",
            &json!({"threadId":"thread","turn":{"id":"run","status":"interrupted"}}),
            14,
            &mut report,
        );
        assert!(turn.timeline.retry_group.is_none() && turn.interrupted);
        assert_eq!(
            rows.iter()
                .filter(|f| f.signal.as_ref().is_some_and(|s| s["kind"] == "retryEnd"))
                .count(),
            3
        );
        assert_eq!(rows.iter().filter(|f| f.step.is_some()).count(), 6);
    }

    #[test]
    fn explicit_answer_survives_late_tool_and_only_same_turn_history_is_recovered() {
        let mut t = active();
        let row = json!({"thread":{"id":"thread","turns":[
            {"id":"wrong","status":"completed","items":[{"type":"agentMessage","text":"other"}]},
            {"id":"run","status":"completed","items":[
                {"id":"res","type":"agentMessage","text":"final","phase":"final_answer"},
                {"id":"cmd","type":"commandExecution","command":"pwd","exitCode":0}]}]}});
        assert!(t.restore(&row, 50, &mut |_| {}));
        assert!(t.completed && t.timeline.ends_with_answer());
        assert_eq!(t.answer, "final");
        assert_eq!(t.timeline.finish().len(), 1);
        let mut t = active();
        t.id = "absent".into();
        assert!(!t.restore(&row, 50, &mut |_| {}));
        assert!(!t.completed);
    }

    #[test]
    fn resumed_threads_check_effective_model_permissions_and_speed_before_sending() {
        let cwd = std::env::current_dir().unwrap().canonicalize().unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let job:ThreadRequest=serde_json::from_value(json!({"id":"a","thread":"t","directory":cwd,"agent":"codex","prompt":"test","readOnly":false,"codex":{"model":"","fast":false}})).unwrap();
        let mut response = json!({"cwd":cwd,"model":"local-default","approvalPolicy":"on-request","sandbox":{"type":"workspaceWrite"},"thread":{"id":id},"serviceTier":"default"});
        assert_eq!(
            open(&job, &cwd, Some(&id))["params"]["serviceTier"],
            "default"
        );
        assert_eq!(start(&job, &id)["params"]["serviceTier"], "default");
        assert!(verify(&response, &cwd, &job, Some(&id), Some("local-default")).is_ok());
        assert!(verify(&response, &cwd, &job, Some(&id), Some("other")).is_err());
        assert!(verify(&response, &cwd, &job, Some("other"), None).is_err());
        response["serviceTier"] = json!("priority");
        assert!(verify(&response, &cwd, &job, Some(&id), None).is_err());
    }

    #[test]
    fn file_approval_requires_known_paths_and_never_promises_one_time_for_a_session_grant() {
        let mut turn = active();
        let mut controls = interaction::Controls::default();
        let mut req = json!({"id":42,"method":"item/fileChange/requestApproval",
            "params":{"threadId":"thread","turnId":"run","itemId":"change"}});
        let denied = controls
            .request(&req, &turn, false, 1, &mut |_| {})
            .unwrap()
            .unwrap();
        assert_eq!(denied["result"]["decision"], "decline");
        turn.timeline.item(
            &json!({"type":"fileChange","id":"change",
            "changes":[{"path":"src/main.rs"}]}),
            false,
            2,
        );
        req["params"]["grantRoot"] = json!("/tmp");
        assert!(controls
            .request(&req, &turn, false, 3, &mut |_| {})
            .unwrap()
            .is_some());
        req["params"]["grantRoot"] = Value::Null;
        let mut frames = Vec::new();
        assert!(controls
            .request(&req, &turn, false, 4, &mut |f| frames.push(f))
            .unwrap()
            .is_none());
        assert_eq!(frames[0].signal.as_ref().unwrap()["detail"], "src/main.rs");
    }

    #[test]
    fn questions_do_not_grant_permissions_and_stale_requests_are_refused() {
        let turn = active();
        let mut controls = interaction::Controls::default();
        let mut frames = Vec::new();
        let mut report = |f: Frame| frames.push(f);
        let mut req = json!({"id":42,"method":"item/commandExecution/requestApproval","params":{"threadId":"thread","turnId":"run","command":"pwd"}});
        let declined = controls
            .request(&req, &turn, true, 3, &mut report)
            .unwrap()
            .unwrap();
        assert_eq!(declined["result"]["decision"], "decline");
        req["params"]["turnId"] = json!("other");
        assert!(controls
            .request(&req, &turn, false, 3, &mut report)
            .unwrap()
            .is_some());
        req["params"]["turnId"] = json!("run");
        req["method"] = json!("item/tool/requestUserInput");
        req["params"]["questions"] = json!([{"id":"secret","question":"Password","isSecret":true}]);
        assert!(controls
            .request(&req, &turn, false, 3, &mut report)
            .unwrap()
            .is_some());
        req["params"]["questions"] = json!([{"id":"choice","question":"Color?"}]);
        assert!(controls
            .request(&req, &turn, true, 3, &mut report)
            .unwrap()
            .is_none());
        assert_eq!(frames.len(), 1);
        assert!(!controls.clear());
        controls.resolved(&json!(42), 4, &mut |_| {});
        assert!(controls.clear());
    }
}

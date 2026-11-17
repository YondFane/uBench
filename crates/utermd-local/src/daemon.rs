use crate::{lock, Event, Session};
use anyhow::{bail, Context, Result};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

const VERSION: u32 = 1;
const MAX_MESSAGE: usize = 16 * 1024 * 1024;
const HISTORY_BYTES: usize = 1024 * 1024;
const MAX_CLOSED_HISTORY: usize = 16_384;
const MAX_COMPLETED_TASKS: usize = 32;

#[cfg(windows)]
const DETACHED_BACKGROUND_PROCESS_FLAGS: u32 = 0x0000_0008 | 0x0000_0200;
#[cfg(windows)]
const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
#[cfg(windows)]
const BACKGROUND_PROCESS_FLAGS: u32 = DETACHED_BACKGROUND_PROCESS_FLAGS | CREATE_BREAKAWAY_FROM_JOB;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scrollback: Option<usize>,
    pub id: String,
    pub directory: PathBuf,
    pub shell: String,
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ssh: Option<crate::ssh::SshTarget>,
}

pub fn validate_scrollback(value: Option<usize>) -> Result<()> {
    if value.is_some_and(|value| !(100..=100_000).contains(&value)) {
        bail!("Terminal scrollback must be between 100 and 100000 lines");
    }
    Ok(())
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Frame {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input_control: Option<crate::session_control::Status>,
    #[serde(default)]
    pub agent_activity_error: Option<String>,
    #[serde(default)]
    pub agent_events: Option<Vec<crate::activity::ActivityEvent>>,
    #[serde(default)]
    pub agent_state: Option<String>,
    #[serde(default)]
    pub foreground_agent: Option<String>,
    pub sequence: u64,
    pub reset: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub resize_reset: bool,
    pub rows: u16,
    pub cols: u16,
    pub data: Vec<u8>,
    pub exited: bool,
    pub code: Option<u32>,
    pub error: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub enum Operation {
    ClaimControl {
        id: String,
        generation: String,
        takeover: bool,
    },
    ReleaseControl {
        id: String,
        generation: String,
    },
    Ping,
    ListSessions,
    SessionSnapshot,
    SshSessionSnapshot,
    HostStatus,
    TaskSnapshot,
    OpenTask {
        spec: SessionSpec,
        task: crate::tasks::TaskInfo,
        launch: crate::tasks::Launch,
        rows: u16,
        cols: u16,
    },
    Attach {
        id: String,
        rows: u16,
        cols: u16,
    },
    StopTask {
        id: String,
        generation: String,
        force: bool,
    },
    ClaimTask {
        id: String,
    },
    ShutdownIfIdle,
    Open {
        spec: SessionSpec,
        rows: u16,
        cols: u16,
    },
    Restart {
        id: String,
        generation: String,
    },
    OpenSsh {
        spec: SessionSpec,
        rows: u16,
        cols: u16,
        create: bool,
    },
    OpenSshConfigured {
        spec: SessionSpec,
        rows: u16,
        cols: u16,
        resolved: crate::ssh::ResolvedTarget,
        askpass: Option<crate::ssh_askpass::Endpoint>,
    },
    Read {
        id: String,
        generation: String,
        after: Option<u64>,
    },
    Write {
        id: String,
        generation: String,
        data: Vec<u8>,
    },
    Resize {
        id: String,
        generation: String,
        rows: u16,
        cols: u16,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        scrollback: Option<usize>,
    },
    Close {
        id: String,
        generation: String,
    },
    Report {
        id: String,
        generation: String,
        state: String,
    },
    AcknowledgeAgentEvent {
        id: String,
        generation: String,
        event: String,
    },
    ShutdownIfEmpty,
}
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct SessionSnapshot {
    pub sessions: Vec<SessionSpec>,
    pub closed: Vec<String>,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct HostedSession {
    pub spec: SessionSpec,
    pub generation: String,
    pub running: bool,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct HostStatus {
    pub pid: u32,
    pub executable: PathBuf,
    pub sessions: Vec<HostedSession>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TaskSession {
    pub spec: SessionSpec,
    pub generation: String,
    pub task: crate::tasks::TaskInfo,
    pub running: bool,
    pub code: Option<u32>,
}
#[derive(Debug, Serialize, Deserialize)]
pub enum Reply {
    Control(crate::session_control::Grant),
    Tasks(Vec<TaskSession>),
    TaskLaunch(crate::tasks::Launch),
    Sessions(Vec<SessionSpec>),
    SessionSnapshot(SessionSnapshot),
    SshSessionSnapshot(SessionSnapshot),
    HostStatus(HostStatus),
    Ready {
        pid: u32,
        #[serde(default)]
        capabilities: Vec<String>,
    },
    Opened {
        generation: String,
    },
    Frame(Frame),
    Done,
    Error(String),
}

#[derive(Serialize, Deserialize)]
struct Request {
    version: u32,
    token: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    view: Option<crate::session_control::View>,
    operation: Operation,
}
#[derive(Clone, Serialize, Deserialize)]
struct Endpoint {
    version: u32,
    port: u16,
    token: String,
}

#[derive(Clone)]
pub struct Client {
    endpoint: Endpoint,
    view: Option<Arc<ViewState>>,
}
struct ViewState {
    value: Mutex<crate::session_control::View>,
    claims: Mutex<()>,
}
impl Client {
    pub fn require_restart_support(&self) -> Result<()> {
        if matches!(self.request(Operation::Ping)?, Reply::Ready { capabilities, .. } if capabilities.iter().any(|value| value == "local-session-restart-v1"))
        {
            return Ok(());
        }
        bail!("SESSION_HOST_UPGRADE_REQUIRED");
    }
    pub fn require_task_support(&self) -> Result<()> {
        if matches!(self.request(Operation::Ping)?, Reply::Ready { capabilities, .. } if capabilities.iter().any(|value| value == "java-tasks-v1"))
        {
            return Ok(());
        }
        bail!("JAVA_HOST_UPGRADE_REQUIRED");
    }
    pub fn require_task_output_support(&self) -> Result<()> {
        if matches!(self.request(Operation::Ping)?, Reply::Ready { capabilities, .. } if capabilities.iter().any(|value| value == "task-pipe-output-v1"))
        {
            return Ok(());
        }
        bail!("JAVA_HOST_UPGRADE_REQUIRED");
    }
    pub fn connect(directory: &Path) -> Result<Self> {
        let endpoint: Endpoint =
            serde_json::from_slice(&std::fs::read(directory.join("endpoint.json"))?)?;
        if endpoint.version != VERSION {
            bail!("Local session host version is incompatible");
        }
        let client = Self {
            endpoint,
            view: None,
        };
        match client.request(Operation::Ping)? {
            Reply::Ready { .. } => Ok(client),
            _ => bail!("Invalid response from local session host"),
        }
    }
    pub fn require_java_utf8_support(&self) -> Result<()> {
        if matches!(self.request(Operation::Ping)?, Reply::Ready { capabilities, .. } if capabilities.iter().any(|value| value == crate::java_utf8::CAPABILITY))
        {
            return Ok(());
        }
        bail!("JAVA_UTF8_HOST_UPGRADE_REQUIRED");
    }
    pub fn require_agent_support(&self) -> Result<()> {
        if matches!(self.request(Operation::Ping)?, Reply::Ready { capabilities, .. } if capabilities.iter().any(|value| value == "agent-reports-v1"))
        {
            return Ok(());
        }
        bail!("后台服务不支持 Agent 会话。请关闭会话并重新启动应用；已有进程未被终止。");
    }
    pub fn require_ssh_support(&self) -> Result<()> {
        if matches!(self.request(Operation::Ping)?, Reply::Ready { capabilities, .. } if capabilities.iter().any(|value| value == "ssh-sessions-v1"))
        {
            return Ok(());
        }
        bail!("SSH_HOST_UPGRADE_REQUIRED");
    }
    pub fn require_ssh_config_support(&self) -> Result<()> {
        if matches!(self.request(Operation::Ping)?, Reply::Ready { capabilities, .. } if capabilities.iter().any(|value| value == "ssh-options-v1"))
        {
            return Ok(());
        }
        bail!("SSH_HOST_UPGRADE_REQUIRED");
    }
    pub fn require_ssh_jump_support(&self) -> Result<()> {
        if matches!(self.request(Operation::Ping)?, Reply::Ready { capabilities, .. } if capabilities.iter().any(|value| value == "ssh-jump-v1"))
        {
            return Ok(());
        }
        bail!("SSH_HOST_UPGRADE_REQUIRED");
    }
    pub fn request(&self, operation: Operation) -> Result<Reply> {
        self.request_with_timeout(operation, Duration::from_secs(10))
    }
    pub fn for_view(&self, label: &str) -> Result<Self> {
        let Reply::Ready { capabilities, .. } = self.request(Operation::Ping)? else {
            bail!("Invalid host capabilities")
        };
        let view = if capabilities
            .iter()
            .any(|value| value == crate::session_control::CAPABILITY)
        {
            Some(Arc::new(ViewState {
                value: Mutex::new(crate::session_control::View::new(label)?),
                claims: Mutex::new(()),
            }))
        } else {
            None
        };
        Ok(Self {
            endpoint: self.endpoint.clone(),
            view,
        })
    }
    pub fn supports_input_control(&self) -> bool {
        self.view.is_some()
    }
    pub fn has_input_control(&self) -> bool {
        self.view
            .as_ref()
            .is_some_and(|view| lock(&view.value).lease.is_some())
    }
    pub fn claim_control(
        &self,
        id: &str,
        generation: &str,
        takeover: bool,
    ) -> Result<Option<crate::session_control::Status>> {
        let Some(view) = &self.view else {
            return Ok(None);
        };
        let _claim = lock(&view.claims);
        let Reply::Control(grant) = self.request(Operation::ClaimControl {
            id: id.into(),
            generation: generation.into(),
            takeover,
        })?
        else {
            bail!("Invalid control grant")
        };
        lock(&view.value).lease = grant.lease;
        Ok(Some(grant.status))
    }
    pub fn release_control(&self, id: &str, generation: &str) -> Result<()> {
        let Some(view) = &self.view else {
            return Ok(());
        };
        let _claim = lock(&view.claims);
        if lock(&view.value).lease.is_none() {
            return Ok(());
        }
        let result = self.request_with_timeout(
            Operation::ReleaseControl {
                id: id.into(),
                generation: generation.into(),
            },
            Duration::from_millis(250),
        );
        lock(&view.value).lease = None;
        result.map(|_| ())
    }
    fn request_with_timeout(&self, operation: Operation, timeout: Duration) -> Result<Reply> {
        self.request_current_view(operation, timeout, 2)
    }
    fn request_current_view(
        &self,
        operation: Operation,
        timeout: Duration,
        retries: u8,
    ) -> Result<Reply> {
        let repeat = if let Operation::Read {
            id,
            generation,
            after,
        } = &operation
        {
            Some(Operation::Read {
                id: id.clone(),
                generation: generation.clone(),
                after: *after,
            })
        } else {
            None
        };
        let address = SocketAddr::from(([127, 0, 0, 1], self.endpoint.port));
        let mut stream = TcpStream::connect_timeout(&address, timeout.min(Duration::from_secs(2)))?;
        stream.set_read_timeout(Some(timeout))?;
        stream.set_write_timeout(Some(timeout.min(Duration::from_secs(5))))?;
        let sent_view = self.view.as_ref().map(|view| lock(&view.value).clone());
        send(
            &mut stream,
            &Request {
                version: VERSION,
                token: self.endpoint.token.clone(),
                view: sent_view.clone(),
                operation,
            },
        )?;
        match receive(&mut stream)? {
            Reply::Error(error) => bail!("{error}"),
            reply => {
                if let (Reply::Frame(frame), Some(view), Some(sent), Some(repeat)) =
                    (&reply, &self.view, sent_view, repeat)
                {
                    let mut current = lock(&view.value);
                    if current.lease != sent.lease {
                        drop(current);
                        // Reread the same cursor after a concurrent claim; never replay a write or deliver stale control state.
                        // 并发控制权变更后重读同一游标，不重放写入，也不交付过期控制状态。
                        if retries == 0 {
                            bail!("SESSION_CONTROL_CHANGED");
                        }
                        return self.request_current_view(repeat, timeout, retries - 1);
                    }
                    if frame
                        .input_control
                        .as_ref()
                        .is_some_and(|status| !status.owned)
                    {
                        current.lease = None;
                    }
                }
                Ok(reply)
            }
        }
    }
}

fn private_directory(directory: &Path) -> Result<()> {
    std::fs::create_dir_all(directory)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let metadata = std::fs::symlink_metadata(directory)?;
        if !metadata.is_dir() || metadata.uid() != unsafe { libc::geteuid() } {
            bail!("Session directory is not owned by this user");
        }
        std::fs::set_permissions(directory, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}
fn private_file(path: &Path) -> Result<File> {
    let mut options = OpenOptions::new();
    options.create(true).read(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    Ok(options.open(path)?)
}

pub fn ensure_update_safe(directory: &Path) -> Result<()> {
    private_directory(directory)?;
    let ownership = private_file(&directory.join("host.lock"))?;
    match ownership.try_lock() {
        Ok(()) => return Ok(()),
        Err(std::fs::TryLockError::WouldBlock) => {}
        Err(error) => return Err(error.into()),
    }
    let client = Client::connect(directory)?;
    if matches!(client.request(Operation::Ping)?, Reply::Ready { capabilities, .. }
        if capabilities.iter().any(|value| value == "detached-executable-v1"))
    {
        return Ok(());
    }
    bail!("后台服务无法确认安全更新。请先关闭全部会话，退出应用并等待后台结束，再重新打开应用安装更新；已有任务未被终止。");
}

pub fn ensure_running(directory: &Path, executable: &Path) -> Result<Client> {
    private_directory(directory)?;
    if let Ok(client) = Client::connect(directory) {
        return Ok(client);
    }
    let startup = private_file(&directory.join("startup.lock"))?;
    startup.lock().context("locking local session startup")?;
    if let Ok(client) = Client::connect(directory) {
        return Ok(client);
    }
    // Never overwrite the endpoint of a live but incompatible/unresponsive host.
    let host_lock = private_file(&directory.join("host.lock"))?;
    host_lock.try_lock().context(
        "The local session host is running but unavailable; existing sessions were left intact",
    )?;
    host_lock.unlock()?;
    let log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(directory.join("host.log"))?;
    let mut command = Command::new(executable);
    command
        .arg("--local-daemon")
        .arg(directory)
        .current_dir(directory)
        .stdin(Stdio::null())
        .stdout(log.try_clone()?)
        .stderr(log);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        unsafe {
            command.pre_exec(|| {
                if libc::setsid() < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    let mut child =
        spawn_background_process(&mut command).context("starting local session host")?;
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        if let Ok(client) = Client::connect(directory) {
            // Reap only after it exits; dropping the application never terminates it.
            std::thread::spawn(move || {
                if let Err(error) = child.wait() {
                    eprintln!("local host wait: {error}");
                }
            });
            return Ok(client);
        }
        if let Some(status) = child.try_wait()? {
            bail!("Local session host exited: {status}; see host.log");
        }
        if Instant::now() >= deadline {
            bail!("Local session host did not become ready; see host.log");
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn spawn_background_process(command: &mut Command) -> Result<Child> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        command.creation_flags(BACKGROUND_PROCESS_FLAGS);
        return match command.spawn() {
            Ok(child) => Ok(child),
            Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => {
                // Some managed environments prohibit breakaway children. They still need a
                // usable local host, even though the parent Job controls its lifetime.
                eprintln!(
                    "utermd-local: could not detach the session host from its parent Job: {error}"
                );
                command.creation_flags(DETACHED_BACKGROUND_PROCESS_FLAGS);
                command.spawn().map_err(Into::into)
            }
            Err(error) => Err(error.into()),
        };
    }
    #[cfg(not(windows))]
    {
        command.spawn().map_err(Into::into)
    }
}

fn send<W: Write>(stream: &mut W, value: &impl Serialize) -> Result<()> {
    let data = serde_json::to_vec(value)?;
    if data.len() > MAX_MESSAGE {
        bail!("Local message is too large");
    }
    stream.write_all(&(data.len() as u32).to_be_bytes())?;
    stream.write_all(&data)?;
    Ok(())
}
fn receive<T: DeserializeOwned, R: Read>(stream: &mut R) -> Result<T> {
    let mut length = [0; 4];
    stream.read_exact(&mut length)?;
    let length = u32::from_be_bytes(length) as usize;
    if length == 0 || length > MAX_MESSAGE {
        bail!("Invalid local message length");
    }
    let mut data = vec![0; length];
    stream.read_exact(&mut data)?;
    Ok(serde_json::from_slice(&data)?)
}

#[derive(Default)]
pub(crate) struct TerminalReplies {
    pub(crate) bytes: Vec<u8>,
}
impl vt100::Callbacks for TerminalReplies {
    fn unhandled_csi(
        &mut self,
        screen: &mut vt100::Screen,
        prefix: Option<u8>,
        intermediate: Option<u8>,
        parameters: &[&[u16]],
        command: char,
    ) {
        let parameter = parameters
            .first()
            .and_then(|value| value.first())
            .copied()
            .unwrap_or(0);
        let reply = match (prefix, intermediate, command, parameter) {
            (None, None, 'n', 5) => "\x1b[0n".into(),
            (None, None, 'n', 6) | (Some(b'?'), None, 'n', 6) => {
                let (row, column) = screen.cursor_position();
                format!(
                    "\x1b[{}{};{}R",
                    if prefix.is_some() { "?" } else { "" },
                    row + 1,
                    column + 1
                )
            }
            (None, None, 'c', 0) => "\x1b[?1;2c".into(),
            (Some(b'>'), None, 'c', 0) => "\x1b[>0;1;0c".into(),
            (None, None, 't', 18) => {
                let (rows, cols) = screen.size();
                format!("\x1b[8;{rows};{cols}t")
            }
            (Some(b'?'), Some(b'$'), 'p', mode) => {
                let enabled = match mode {
                    1 => Some(screen.application_cursor()),
                    25 => Some(!screen.hide_cursor()),
                    1049 => Some(screen.alternate_screen()),
                    2004 => Some(screen.bracketed_paste()),
                    _ => None,
                };
                format!(
                    "\x1b[?{mode};{}$y",
                    enabled.map_or(0, |enabled| if enabled { 1 } else { 2 })
                )
            }
            _ => String::new(),
        };
        self.bytes.extend_from_slice(reply.as_bytes());
    }
    fn unhandled_osc(&mut self, _: &mut vt100::Screen, parameters: &[&[u8]]) {
        if parameters.get(1) != Some(&b"?".as_slice()) {
            return;
        }
        let reply = match parameters.first().copied() {
            Some(b"10") => "\x1b]10;rgb:c8c8/cdcd/d3d3\x1b\\",
            Some(b"11") => "\x1b]11;rgb:2121/2121/2121\x1b\\",
            _ => "",
        };
        self.bytes.extend_from_slice(reply.as_bytes());
    }
}

struct OutputChunk {
    sequence: u64,
    reset: bool,
    rows: u16,
    cols: u16,
    data: Vec<u8>,
}

struct Output {
    notifications: crate::activity::TerminalNotifications,
    activity_events: VecDeque<crate::activity::ActivityEvent>,
    pending_notice: Option<Instant>,
    precise_activity: Option<Instant>,
    activity_error: Option<String>,
    structured_activity: bool,
    parser: vt100::Parser<TerminalReplies>,
    history_capacity: usize,
    canonical_resizes: bool,
    preserve_cursor_line: bool,
    boundary: crate::terminal_boundary::TerminalBoundary,
    pending_resize_reset: bool,
    evicted_through: u64,
    sequence: u64,
    chunks: VecDeque<OutputChunk>,
    task_log: bool,
    task_carriage_return: bool,
    bytes: usize,
    exited: bool,
    code: Option<u32>,
    error: Option<String>,
    agent_state: Option<String>,
    foreground_agent: Option<String>,
}

impl Output {
    fn new(rows: u16, cols: u16, agent: Option<&str>) -> Self {
        Self {
            notifications: Default::default(),
            activity_events: VecDeque::new(),
            pending_notice: None,
            precise_activity: None,
            activity_error: None,
            structured_activity: false,
            parser: vt100::Parser::new_with_callbacks(rows, cols, 3000, TerminalReplies::default()),
            history_capacity: 3000,
            canonical_resizes: true,
            preserve_cursor_line: false,
            boundary: Default::default(),
            pending_resize_reset: false,
            evicted_through: 0,
            sequence: 0,
            chunks: VecDeque::new(),
            task_log: false,
            task_carriage_return: false,
            bytes: 0,
            exited: false,
            code: None,
            error: None,
            agent_state: agent.map(|_| "idle".into()),
            foreground_agent: None,
        }
    }

    fn reset_parser(&mut self, rows: u16, cols: u16) {
        self.parser = vt100::Parser::new_with_callbacks(
            rows,
            cols,
            self.history_capacity,
            TerminalReplies::default(),
        );
    }

    fn configured(
        rows: u16,
        cols: u16,
        agent: Option<&str>,
        scrollback: Option<usize>,
        task_log: bool,
    ) -> Self {
        let mut output = Self::new(rows, cols, agent);
        output.task_log = task_log;
        output.history_capacity = scrollback.unwrap_or(3000);
        output.canonical_resizes = scrollback.is_some();
        output.preserve_cursor_line = cfg!(unix) && scrollback.is_some();
        output.reset_parser(rows, cols);
        output
    }

    #[cfg(test)]
    fn resize(&mut self, rows: u16, cols: u16) -> bool {
        self.resize_with_scrollback(rows, cols, None)
    }

    fn resize_with_scrollback(&mut self, rows: u16, cols: u16, scrollback: Option<usize>) -> bool {
        let capacity_changed = scrollback.is_some_and(|capacity| {
            let changed = capacity != self.history_capacity || !self.canonical_resizes;
            self.parser.screen_mut().set_scrollback_capacity(capacity);
            self.history_capacity = capacity;
            self.canonical_resizes = true;
            self.preserve_cursor_line = cfg!(unix);
            changed
        });
        if self.parser.screen().size() == (rows, cols) && !capacity_changed {
            return false;
        }
        // POSIX readline redraws relative to its old rows; ConPTY repaints its viewport.
        // POSIX readline 按旧物理行数重绘，ConPTY 则重绘视口。
        self.parser.screen_mut().set_size_with_cursor_line_reflow(
            rows,
            cols,
            !self.preserve_cursor_line,
        );
        self.sequence += 1;
        self.pending_resize_reset = self.canonical_resizes && !self.task_log;
        self.record_resize_snapshot(false);
        true
    }

    fn retain_chunk(&mut self, data: Vec<u8>, reset: bool) {
        let (rows, cols) = self.parser.screen().size();
        self.bytes += data.len();
        self.chunks.push_back(OutputChunk {
            sequence: self.sequence,
            reset,
            rows,
            cols,
            data,
        });
        while self.bytes > HISTORY_BYTES {
            if let Some(chunk) = self.chunks.pop_front() {
                self.bytes -= chunk.data.len();
                self.evicted_through = chunk.sequence;
            }
        }
    }

    fn record_resize_snapshot(&mut self, advance: bool) {
        if !self.pending_resize_reset
            || !self.boundary.ready()
            || self.parser.screen().alternate_screen()
        {
            return;
        }
        // Deliver original fragments first; reset only at a complete normal-screen boundary.
        // 先交付原始片段，仅在正常屏幕的完整边界插入重置快照。
        if advance {
            let Some(next) = self.sequence.checked_add(1) else {
                return;
            };
            self.sequence = next;
        }
        self.pending_resize_reset = false;
        self.retain_chunk(self.snapshot(), true);
    }

    fn record(&mut self, event: Event) {
        self.record_with_terminal(event, true);
    }

    fn record_with_terminal(&mut self, event: Event, parse_terminal: bool) {
        self.sequence += 1;
        match event {
            Event::Output { mut data, .. } => {
                if self.task_log {
                    let mut normalized = Vec::with_capacity(data.len());
                    for byte in data {
                        if byte == b'\n' && !self.task_carriage_return {
                            normalized.push(b'\r');
                        }
                        self.task_carriage_return = byte == b'\r';
                        normalized.push(byte);
                    }
                    data = normalized;
                }
                if self.notifications.feed(&data) {
                    self.pending_notice.get_or_insert_with(Instant::now);
                }
                let (rows, cols) = self.parser.screen().size();
                self.boundary.feed(&data);
                let parsed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    if parse_terminal {
                        self.parser.process(&data);
                    }
                }));
                if parsed.is_err() {
                    // A malformed or resize-interleaved escape sequence must not take the PTY
                    // reader down with the display cache. Keep streaming raw bytes to xterm and
                    // rebuild only the host-side replay buffer.
                    self.reset_parser(rows, cols);
                    self.error = Some("终端显示缓存已重置；会话仍在运行。".into());
                } else {
                    self.error = None;
                }
                self.retain_chunk(data, false);
                self.record_resize_snapshot(true);
            }
            Event::Exit { code } => {
                self.exited = true;
                self.code = code;
                self.foreground_agent = None;
                if self.agent_state.is_some() {
                    self.agent_state = Some(if code == Some(0) { "done" } else { "error" }.into());
                    if code != Some(0)
                        || self
                            .activity_events
                            .back()
                            .is_none_or(|event| event.kind != "done")
                        || self
                            .precise_activity
                            .is_none_or(|time| time.elapsed() > Duration::from_secs(1))
                    {
                        self.activity(if code == Some(0) { "done" } else { "error" }, "process");
                    }
                }
            }
            Event::Error { message } => {
                self.error = Some(message);
            }
        }
    }
    fn activity(&mut self, kind: &str, source: &str) {
        self.sequence += 1;
        if source != "terminal" {
            self.pending_notice = None;
            if matches!(kind, "done" | "waiting" | "error") {
                self.precise_activity = Some(Instant::now());
            }
            self.agent_state = Some(kind.into());
        } else {
            self.agent_state = Some("notice".into());
        }
        self.activity_events
            .push_back(crate::activity::ActivityEvent {
                id: uuid::Uuid::new_v4().to_string(),
                sequence: self.sequence,
                kind: kind.into(),
                source: source.into(),
            });
        while self.activity_events.len() > 128 {
            self.activity_events.pop_front();
        }
    }
    fn flush_notice(&mut self) {
        if self
            .precise_activity
            .is_some_and(|time| time.elapsed() < Duration::from_secs(1))
        {
            self.pending_notice = None;
            return;
        }
        if self.pending_notice.is_some_and(|time| {
            time.elapsed()
                >= Duration::from_millis(if self.structured_activity { 1500 } else { 400 })
        }) {
            self.pending_notice = None;
            if self
                .precise_activity
                .is_none_or(|time| time.elapsed() > Duration::from_secs(1))
            {
                self.activity("notice", "terminal");
            }
        }
    }
    fn acknowledge_activity(&mut self, expected: Option<&str>) {
        if expected.is_none_or(|id| {
            self.activity_events
                .back()
                .is_some_and(|event| event.id == id)
        }) && matches!(self.agent_state.as_deref(), Some("done" | "notice"))
        {
            self.agent_state = Some("idle".into());
            self.sequence += 1;
        }
    }
    fn frame(&self, after: Option<u64>) -> Frame {
        let screen = self.parser.screen();
        let current_grid = screen.size();
        let (mut rows, mut cols) = current_grid;
        let mut sequence = self.sequence;
        let replay_reset =
            after.is_none_or(|cursor| cursor > self.sequence || cursor < self.evicted_through);
        let mut resize_reset = false;
        let data = if replay_reset {
            self.snapshot()
        } else {
            let chunks = self
                .chunks
                .iter()
                .filter(|chunk| after.is_some_and(|cursor| chunk.sequence > cursor));
            let first = chunks.clone().next();
            if let Some(first) = first {
                (rows, cols) = (first.rows, first.cols);
                resize_reset = first.reset;
            }
            // A resize snapshot occupies its own ordered frame and never consumes later raw output.
            // 尺寸快照独占有序帧，绝不吞并后续原始输出。
            let batch = chunks.take_while(|chunk| {
                (chunk.rows, chunk.cols) == (rows, cols)
                    && if resize_reset {
                        first.is_some_and(|first| chunk.sequence == first.sequence)
                    } else {
                        !chunk.reset
                    }
            });
            let length = batch.clone().map(|chunk| chunk.data.len()).sum();
            let mut data = Vec::with_capacity(length);
            let mut included = None;
            for chunk in batch {
                data.extend_from_slice(&chunk.data);
                included = Some(chunk.sequence);
            }
            if let Some(last) = included {
                let newer_output = self
                    .chunks
                    .back()
                    .is_some_and(|chunk| chunk.sequence > last);
                if newer_output || (rows, cols) != current_grid {
                    sequence = last;
                }
            }
            data
        };
        let caught_up = sequence == self.sequence;
        Frame {
            input_control: None,
            agent_activity_error: self.activity_error.clone(),
            agent_events: Some(if replay_reset {
                vec![]
            } else {
                self.activity_events
                    .iter()
                    .filter(|event| {
                        after.is_some_and(|cursor| event.sequence > cursor)
                            && event.sequence <= sequence
                    })
                    .cloned()
                    .collect()
            }),
            agent_state: self.agent_state.clone(),
            foreground_agent: self.foreground_agent.clone(),
            sequence,
            reset: replay_reset || resize_reset,
            resize_reset,
            rows,
            cols,
            data,
            // The stream must deliver every older grid before an exit can end its ACK loop.
            // 退出状态终止 ACK 循环前，流必须先交付所有较早网格的输出。
            exited: self.exited && caught_up,
            code: if caught_up { self.code } else { None },
            error: self.error.clone(),
        }
    }
    fn snapshot(&self) -> Vec<u8> {
        if self.task_log {
            // Task pipes retain the source bytes; replay them at the current width without grid cropping.
            // 任务管道保留原始字节，按当前宽度回放，避免网格裁剪。
            let mut data = b"\x1bc".to_vec();
            for chunk in &self.chunks {
                data.extend_from_slice(&chunk.data);
            }
            return data;
        }
        let screen = self.parser.screen();
        let (rows, cols) = screen.size();
        let mut data = b"\x1bc".to_vec();
        if screen.alternate_screen() {
            data.extend_from_slice(b"\x1b[?1049h");
        } else {
            let mut history = screen.clone();
            history.set_scrollback(usize::MAX);
            let count = history.scrollback();
            for offset in (1..=count).rev() {
                history.set_scrollback(offset);
                if let Some(line) = history.rows(0, cols).next() {
                    data.extend_from_slice(line.as_bytes());
                }
                data.extend_from_slice(b"\r\n");
            }
            if count > 0 {
                for _ in 1..rows {
                    data.extend_from_slice(b"\r\n");
                }
            }
        }
        data.extend(screen.state_formatted());
        data
    }
}
struct Entry {
    input_control: Mutex<crate::session_control::Control>,
    task: Option<crate::tasks::TaskInfo>,
    spec: SessionSpec,
    generation: String,
    session: Arc<Session>,
    output: Arc<(Mutex<Output>, Condvar)>,
    activity_stopped: AtomicBool,
    activity: Mutex<Option<std::thread::JoinHandle<()>>>,
}
impl Entry {
    fn task_snapshot(&self) -> Option<TaskSession> {
        let task = self.task.clone()?;
        let output = lock(&self.output.0);
        Some(TaskSession {
            spec: self.spec.clone(),
            generation: self.generation.clone(),
            task,
            running: !output.exited,
            code: output.code,
        })
    }

    fn stop_activity(&self) -> Result<()> {
        self.activity_stopped.store(true, Ordering::Release);
        let task = lock(&self.activity).take();
        if let Some(task) = task {
            task.join()
                .map_err(|_| anyhow::anyhow!("Agent 事件服务停止失败。"))?;
        }
        Ok(())
    }
}
struct Host {
    directory: PathBuf,
    opening: Mutex<()>,
    sessions: Mutex<HashMap<String, Arc<Entry>>>,
    closed_sessions: Mutex<HashSet<String>>,
    stopping: Arc<AtomicBool>,
    processes: Mutex<ProcessCache>,
}

#[derive(Default)]
struct ProcessCache {
    refreshed: Option<Instant>,
    entries: HashMap<u32, crate::process::ProcessEntry>,
}

impl Host {
    fn prune_task_history(&self) {
        // Retain finished tasks for replay, without pruning ordinary terminal sessions.
        // 保留已完成任务以供回放，且不裁剪普通终端会话。
        let mut completed: Vec<_> = lock(&self.sessions)
            .values()
            .filter_map(|entry| {
                let task = entry.task.as_ref()?;
                lock(&entry.output.0)
                    .exited
                    .then(|| (task.created, entry.spec.id.clone()))
            })
            .collect();
        if completed.len() <= MAX_COMPLETED_TASKS {
            return;
        }
        completed.sort();
        let remove = completed.len() - MAX_COMPLETED_TASKS;
        let mut sessions = lock(&self.sessions);
        for (_, id) in completed.into_iter().take(remove) {
            sessions.remove(&id);
        }
    }

    fn foreground_agent(&self, shell: Option<u32>) -> Result<Option<String>> {
        let Some(shell) = shell else { return Ok(None) };
        let mut cache = lock(&self.processes);
        if cache
            .refreshed
            .is_none_or(|refreshed| refreshed.elapsed() >= Duration::from_secs(1))
        {
            cache.refreshed = Some(Instant::now());
            cache.entries = crate::process::process_snapshot()?;
        }
        Ok(crate::process::agent_in_process_tree(shell, &cache.entries).map(str::to_owned))
    }

    fn entry(&self, id: &str, generation: &str) -> Result<Arc<Entry>> {
        let entry = lock(&self.sessions)
            .get(id)
            .cloned()
            .context("Session no longer exists")?;
        if entry.generation != generation {
            bail!("Session was replaced; reconnect before sending input");
        }
        Ok(entry)
    }

    fn open_session(
        &self,
        spec: SessionSpec,
        rows: u16,
        cols: u16,
        create: bool,
        configured: Option<(
            crate::ssh::ResolvedTarget,
            Option<crate::ssh_askpass::Endpoint>,
        )>,
        task: Option<(crate::tasks::TaskInfo, crate::tasks::Launch)>,
    ) -> Result<Arc<Entry>> {
        // Serialize creation without holding up I/O for already-running sessions.
        // 串行创建会话，同时避免阻塞已有会话的 I/O。
        let _opening = lock(&self.opening);
        self.open_session_locked(spec, rows, cols, create, configured, task)
    }

    fn open_session_locked(
        &self,
        spec: SessionSpec,
        rows: u16,
        cols: u16,
        create: bool,
        configured: Option<(
            crate::ssh::ResolvedTarget,
            Option<crate::ssh_askpass::Endpoint>,
        )>,
        task: Option<(crate::tasks::TaskInfo, crate::tasks::Launch)>,
    ) -> Result<Arc<Entry>> {
        crate::size(rows, cols)?;
        validate_scrollback(spec.scrollback)?;
        if spec.id.is_empty() || spec.id.len() > 200 {
            bail!("Invalid session identifier");
        }
        let sessions = lock(&self.sessions);
        if self.stopping.load(Ordering::Acquire) {
            bail!("Session host is restarting; reconnect before opening a session");
        }
        if let Some(entry) = sessions.get(&spec.id) {
            if entry.task.is_some() || task.is_some() {
                bail!("JAVA_TASK_ATTACH_ONLY");
            }
            let mut process_spec = spec.clone();
            // A display preference must not change the retained process identity.
            // 显示偏好不能改变保留进程的身份。
            process_spec.scrollback = entry.spec.scrollback;
            if entry.spec != process_spec {
                bail!("Session configuration differs from its running process");
            }
            return Ok(entry.clone());
        }
        if !create {
            bail!("SSH_SESSION_MISSING");
        }
        if let Some((info, launch)) = &task {
            launch.validate()?;
            if spec.ssh.is_some()
                || spec.agent.is_some()
                || info.root != launch.root
                || spec.directory != info.root
            {
                bail!("JAVA_TASK_INVALID");
            }
            if sessions.values().any(|entry| {
                entry
                    .task
                    .as_ref()
                    .is_some_and(|value| value.root == info.root)
                    && !lock(&entry.output.0).exited
            }) {
                bail!("JAVA_TASK_RUNNING");
            }
        }
        if let Some(target) = &spec.ssh {
            target.validate()?;
            if spec.agent.is_some() {
                bail!("SSH_INVALID_CONNECTION");
            }
        }
        if lock(&self.closed_sessions).contains(&spec.id) {
            bail!("Session was explicitly closed; create a new session instead");
        }
        if sessions.len() >= 128 {
            bail!("Close an existing session before starting another");
        }
        if lock(&self.closed_sessions).len() >= MAX_CLOSED_HISTORY {
            bail!(
                "Session history limit reached; close running sessions and safely restart the host"
            );
        }
        drop(sessions);
        let output = Arc::new((
            Mutex::new(Output::configured(
                rows,
                cols,
                spec.agent.as_deref(),
                spec.scrollback,
                task.is_some(),
            )),
            Condvar::new(),
        ));
        let sink = output.clone();
        let (reply_sender, reply_receiver) = mpsc::sync_channel::<Vec<u8>>(64);
        let generation = uuid::Uuid::new_v4().to_string();
        let mut observer = None;
        let mut environment = vec![];
        let mut activity_error = None;
        let task_info = task.as_ref().map(|(info, _)| info.clone());
        let capture = if task_info.is_some() {
            let sink = output.clone();
            Some(crate::task_output::Capture::start(move |data| {
                let mut output = lock(&sink.0);
                output.task_log = true;
                output.record_with_terminal(Event::Output { sequence: 0, data }, false);
                output.parser.callbacks_mut().bytes.clear();
                drop(output);
                sink.1.notify_all();
                Ok(())
            })?)
        } else {
            None
        };
        let captured = capture.as_ref().map(|capture| capture.connected.clone());
        let mut command = if let Some((_, launch)) = task {
            crate::tasks::command(&self.directory, launch)?
        } else if let Some(target) = &spec.ssh {
            crate::ssh::configured_command(
                target,
                configured.as_ref().map(|v| &v.0),
                configured.as_ref().and_then(|v| v.1.as_ref()),
            )?
        } else if let Some(agent) = spec.agent.as_deref() {
            let configuration = self
                .directory
                .parent()
                .context("Host directory has no parent")?;
            let (program, arguments) = crate::agents::resolve(configuration, agent)?;
            let arguments = match crate::activity_bridge::prepare(
                agent,
                &program,
                arguments.clone(),
                &spec.directory,
                &self.directory,
            ) {
                Ok(launch) => {
                    observer = launch.observer;
                    environment = launch.environment;
                    launch.arguments
                }
                Err(error) => {
                    activity_error = Some(format!("Agent 事件不可用，仍可接收终端提醒：{error}"));
                    arguments
                }
            };
            crate::process::launch_resolved(&program, &arguments)?
        } else {
            crate::process::launch_command(
                &spec.shell,
                spec.agent.as_deref(),
                self.directory
                    .parent()
                    .context("Host directory has no parent")?,
            )?
        };
        for (key, value) in environment {
            command.env(key, value);
        }
        if let Some(capture) = &capture {
            capture.configure(&mut command);
        }
        let capture = Mutex::new(capture);
        lock(&output.0).activity_error = activity_error;
        if spec.ssh.is_none() {
            command.env("UTERM_DESKTOP_HOST", &self.directory);
            command.env("UTERM_DESKTOP_REPORTER", std::env::current_exe()?);
            command.env("UTERM_DESKTOP_SESSION", &spec.id);
            command.env("UTERM_DESKTOP_GENERATION", &generation);
        }
        let session =
            Session::spawn_background(command, &spec.directory, rows, cols, move |event| {
                if matches!(&event, Event::Output { .. })
                    && captured
                        .as_ref()
                        .is_some_and(|connected| connected.load(Ordering::Acquire))
                {
                    return Ok(());
                }
                if matches!(&event, Event::Exit { .. }) {
                    if let Some(capture) = lock(&capture).take() {
                        if let Err(error) = capture.finish() {
                            lock(&sink.0).record(Event::Error {
                                message: format!(
                                    "任务日志读取失败，请停止任务后重新运行。 {error}"
                                ),
                            });
                        }
                    }
                }
                let mut output = lock(&sink.0);
                // ConPTY startup queries still need replies before a task connects its log pipe.
                // 任务连接日志管道前，ConPTY 启动查询仍需应答。
                output.record(event);
                let replies = std::mem::take(&mut output.parser.callbacks_mut().bytes);
                drop(output);
                sink.1.notify_all();
                if !replies.is_empty() {
                    reply_sender
                        .try_send(replies)
                        .context("Terminal reply queue is full")?;
                }
                Ok(())
            })?;
        let session = Arc::new(session);
        let weak_session = Arc::downgrade(&session);
        std::thread::spawn(move || {
            while let Ok(data) = reply_receiver.recv() {
                let Some(session) = weak_session.upgrade() else {
                    break;
                };
                for chunk in data.chunks(16 * 1024) {
                    if let Err(error) = session.write(chunk.to_vec()) {
                        eprintln!("Terminal reply failed: {error}");
                        break;
                    }
                }
            }
        });
        let entry = Arc::new(Entry {
            input_control: Mutex::new(crate::session_control::Control::default()),
            task: task_info,
            activity_stopped: AtomicBool::new(false),
            activity: Mutex::new(None),
            spec,
            generation,
            session,
            output,
        });
        lock(&self.sessions).insert(entry.spec.id.clone(), entry.clone());
        if let Some(observer) = observer {
            let alive = Arc::downgrade(&entry);
            let sink = Arc::downgrade(&entry);
            let errors = Arc::downgrade(&entry);
            let hints = Arc::downgrade(&entry);
            let task = std::thread::spawn(move || {
                crate::activity_bridge::observe(
                    observer,
                    move || {
                        alive.upgrade().is_some_and(|entry| {
                            !entry.activity_stopped.load(Ordering::Acquire)
                                && !entry.session.has_exited()
                        })
                    },
                    move || {
                        hints
                            .upgrade()
                            .is_some_and(|entry| lock(&entry.output.0).pending_notice.is_some())
                    },
                    move |kind| {
                        if let Some(entry) = sink.upgrade() {
                            let mut output = lock(&entry.output.0);
                            if !output.exited
                                && (kind == "done" || output.agent_state.as_deref() != Some(kind))
                            {
                                output.activity(kind, "events");
                                entry.output.1.notify_all();
                            }
                        }
                    },
                    move |error| {
                        if let Some(entry) = errors.upgrade() {
                            let mut output = lock(&entry.output.0);
                            output.structured_activity = error.is_none();
                            if output.activity_error != error {
                                output.activity_error = error;
                                output.sequence += 1;
                                entry.output.1.notify_all();
                            }
                        }
                    },
                );
            });
            *lock(&entry.activity) = Some(task);
        }
        Ok(entry)
    }

    fn with_input_control<T>(
        &self,
        entry: &Entry,
        apply: impl FnOnce(&mut crate::session_control::Control, Instant) -> Result<T>,
    ) -> Result<T> {
        let mut control = lock(&entry.input_control);
        let now = Instant::now();
        let changed = |before: Option<String>, control: &crate::session_control::Control| {
            if before.as_deref() != control.revision() {
                let mut output = lock(&entry.output.0);
                output.sequence += 1;
                entry.output.1.notify_all();
            }
        };
        let before = control.revision().map(str::to_owned);
        control.expire(now);
        changed(before, &control);
        let before = control.revision().map(str::to_owned);
        let result = apply(&mut control, now);
        changed(before, &control);
        result
    }

    #[cfg(test)]
    fn dispatch(&self, operation: Operation) -> Result<Reply> {
        self.dispatch_for_view(operation, None)
    }

    fn dispatch_for_view(
        &self,
        operation: Operation,
        view: Option<&crate::session_control::View>,
    ) -> Result<Reply> {
        if let Some(view) = view {
            view.validate()?;
        }
        match operation {
            Operation::ClaimControl {
                id,
                generation,
                takeover,
            } => {
                let view = view.context("SESSION_CONTROL_INVALID")?;
                let entry = self.entry(&id, &generation)?;
                if entry.task.is_some() {
                    bail!("JAVA_TASK_INVALID")
                }
                self.with_input_control(&entry, |control, now| {
                    Ok(Reply::Control(control.claim(view, takeover, now)))
                })
            }
            Operation::ReleaseControl { id, generation } => {
                let view = view.context("SESSION_CONTROL_INVALID")?;
                // Cleanup of a closed/replaced generation is a no-op and cannot release the new process.
                // 清理已关闭或替换的 generation 时不执行操作，不能释放新进程的控制权。
                let Some(entry) = lock(&self.sessions)
                    .get(&id)
                    .cloned()
                    .filter(|entry| entry.generation == generation)
                else {
                    return Ok(Reply::Done);
                };
                self.with_input_control(&entry, |control, now| {
                    control.release(view, now);
                    Ok(Reply::Done)
                })
            }
            Operation::ClaimTask { id } => Ok(Reply::TaskLaunch(crate::tasks::take(&id)?)),
            Operation::TaskSnapshot => Ok(Reply::Tasks(
                lock(&self.sessions)
                    .values()
                    .filter_map(|entry| entry.task_snapshot())
                    .collect(),
            )),
            Operation::OpenTask {
                spec,
                task,
                launch,
                rows,
                cols,
            } => {
                self.prune_task_history();
                let entry =
                    self.open_session(spec, rows, cols, true, None, Some((task, launch)))?;
                Ok(Reply::Opened {
                    generation: entry.generation.clone(),
                })
            }
            Operation::Attach { id, rows, cols } => {
                crate::size(rows, cols)?;
                let entry = lock(&self.sessions)
                    .get(&id)
                    .cloned()
                    .context("JAVA_TASK_MISSING")?;
                if entry.task.is_none() {
                    bail!("JAVA_TASK_INVALID");
                }
                Ok(Reply::Opened {
                    generation: entry.generation.clone(),
                })
            }
            Operation::StopTask {
                id,
                generation,
                force,
            } => {
                let entry = self.entry(&id, &generation)?;
                if entry.task.is_none() {
                    bail!("JAVA_TASK_INVALID");
                }
                if !lock(&entry.output.0).exited {
                    if force {
                        entry.session.close()?;
                    } else {
                        entry.session.write(vec![3])?;
                    }
                }
                Ok(Reply::Done)
            }
            Operation::AcknowledgeAgentEvent {
                id,
                generation,
                event,
            } => {
                let entry = self.entry(&id, &generation)?;
                lock(&entry.output.0).acknowledge_activity(Some(&event));
                entry.output.1.notify_all();
                Ok(Reply::Done)
            }
            Operation::Report {
                id,
                generation,
                state,
            } => {
                if !["idle", "working", "waiting", "done"].contains(&state.as_str()) {
                    bail!("Invalid agent state");
                }
                let entry = self.entry(&id, &generation)?;
                let mut output = lock(&entry.output.0);
                if state == "idle" {
                    output.acknowledge_activity(None);
                }
                if !output.exited
                    && !output.structured_activity
                    && output.agent_state.as_ref() != Some(&state)
                {
                    output.activity(&state, "hook");
                }
                drop(output);
                entry.output.1.notify_all();
                Ok(Reply::Done)
            }
            Operation::Ping => Ok(Reply::Ready {
                pid: std::process::id(),
                capabilities: {
                    let mut values = vec![
                        "agent-reports-v1".into(),
                        "agent-events-v1".into(),
                        "ssh-sessions-v1".into(),
                        "ssh-options-v1".into(),
                        "ssh-jump-v1".into(),
                        "local-session-list-v1".into(),
                        "local-session-snapshot-v1".into(),
                        "local-host-management-v1".into(),
                        "local-session-restart-v1".into(),
                        "java-tasks-v1".into(),
                        crate::session_control::CAPABILITY.into(),
                        "task-pipe-output-v1".into(),
                    ];
                    if cfg!(windows) {
                        values.push(crate::java_utf8::CAPABILITY.into());
                        values.push(crate::java_utf8::LEGACY_CAPABILITY.into());
                    }
                    if std::env::current_exe()?
                        .file_stem()
                        .is_some_and(|name| name == "uterm-session-host")
                    {
                        values.push("detached-executable-v1".into());
                    }
                    values
                },
            }),
            Operation::HostStatus => Ok(Reply::HostStatus(HostStatus {
                pid: std::process::id(),
                executable: std::env::current_exe()?,
                sessions: lock(&self.sessions)
                    .values()
                    .map(|entry| HostedSession {
                        spec: entry.spec.clone(),
                        generation: entry.generation.clone(),
                        running: !lock(&entry.output.0).exited,
                    })
                    .collect(),
            })),
            Operation::ShutdownIfIdle => {
                let _opening = lock(&self.opening);
                let sessions = lock(&self.sessions);
                if sessions.values().any(|entry| !lock(&entry.output.0).exited) {
                    bail!("Sessions are still running; restart cancelled");
                }
                for entry in sessions.values() {
                    entry.stop_activity()?;
                }
                self.stopping.store(true, Ordering::Release);
                Ok(Reply::Done)
            }
            Operation::SessionSnapshot => {
                let entries = lock(&self.sessions);
                let closed = lock(&self.closed_sessions);
                Ok(Reply::SessionSnapshot(SessionSnapshot {
                    sessions: entries
                        .values()
                        .filter(|entry| {
                            entry.spec.ssh.is_none()
                                && entry.task.is_none()
                                && !lock(&entry.output.0).exited
                                && !closed.contains(&entry.spec.id)
                        })
                        .map(|entry| entry.spec.clone())
                        .collect(),
                    closed: closed.iter().cloned().collect(),
                }))
            }
            Operation::ListSessions => Ok(Reply::Sessions(
                lock(&self.sessions)
                    .values()
                    .filter(|entry| {
                        entry.spec.ssh.is_none()
                            && entry.task.is_none()
                            && !lock(&entry.output.0).exited
                    })
                    .map(|entry| entry.spec.clone())
                    .collect(),
            )),
            Operation::Open { spec, rows, cols } => {
                if spec.ssh.is_some() {
                    bail!("Use OpenSsh for SSH sessions");
                }
                let entry = self.open_session(spec, rows, cols, true, None, None)?;
                Ok(Reply::Opened {
                    generation: entry.generation.clone(),
                })
            }
            Operation::Restart { id, generation } => {
                let _opening = lock(&self.opening);
                let entry = self.entry(&id, &generation)?;
                if entry.task.is_some() || entry.spec.ssh.is_some() {
                    bail!("SESSION_RESTART_UNSUPPORTED");
                }
                let view = view.context("SESSION_CONTROL_REQUIRED")?;
                self.with_input_control(&entry, |control, now| control.authorize(Some(view), now))?;
                let (rows, cols) = {
                    let output = lock(&entry.output.0);
                    if !output.exited {
                        bail!("SESSION_STILL_RUNNING");
                    }
                    output.parser.screen().size()
                };
                entry.session.close()?;
                entry.stop_activity()?;
                lock(&self.sessions).remove(&id);
                // Restart never clears explicit-close history and restores replay if a new spawn fails.
                // 重启不清除明确关闭记录；新进程启动失败时恢复旧回放。
                let mut spec = entry.spec.clone();
                let output = lock(&entry.output.0);
                spec.scrollback = output.canonical_resizes.then_some(output.history_capacity);
                drop(output);
                match self.open_session_locked(spec, rows, cols, true, None, None) {
                    Ok(next) => Ok(Reply::Opened {
                        generation: next.generation.clone(),
                    }),
                    Err(error) => {
                        lock(&self.sessions).insert(id, entry);
                        Err(error)
                    }
                }
            }
            Operation::OpenSshConfigured {
                spec,
                rows,
                cols,
                resolved,
                askpass,
            } => {
                if spec.ssh.is_none() {
                    bail!("SSH_INVALID_CONNECTION");
                }
                let entry =
                    self.open_session(spec, rows, cols, true, Some((resolved, askpass)), None)?;
                Ok(Reply::Opened {
                    generation: entry.generation.clone(),
                })
            }
            Operation::SshSessionSnapshot => Ok(Reply::SshSessionSnapshot(SessionSnapshot {
                sessions: lock(&self.sessions)
                    .values()
                    .filter(|entry| entry.spec.ssh.is_some())
                    .map(|entry| entry.spec.clone())
                    .collect(),
                closed: lock(&self.closed_sessions).iter().cloned().collect(),
            })),
            Operation::OpenSsh {
                spec,
                rows,
                cols,
                create,
            } => {
                if spec.ssh.is_none() {
                    bail!("SSH_INVALID_CONNECTION");
                }
                let entry = self.open_session(spec, rows, cols, create, None, None)?;
                Ok(Reply::Opened {
                    generation: entry.generation.clone(),
                })
            }
            Operation::Read {
                id,
                generation,
                after,
            } => {
                let entry = self.entry(&id, &generation)?;
                if entry.spec.agent.is_none() && entry.spec.ssh.is_none() {
                    match self.foreground_agent(entry.session.process_id()) {
                        Ok(agent) => {
                            let mut output = lock(&entry.output.0);
                            if !output.exited && output.foreground_agent != agent {
                                output.foreground_agent = agent;
                                output.sequence += 1;
                                entry.output.1.notify_all();
                            }
                        }
                        Err(error) => eprintln!("Could not identify foreground agent: {error:#}"),
                    }
                }
                let mut output = lock(&entry.output.0);
                output.flush_notice();
                let output = if after == Some(output.sequence) && !output.exited {
                    entry
                        .output
                        .1
                        .wait_timeout(output, Duration::from_millis(500))
                        .map_err(|_| anyhow::anyhow!("Output lock was poisoned"))?
                        .0
                } else {
                    output
                };
                let mut output = output;
                output.flush_notice();
                drop(output);
                self.with_input_control(&entry, |control, now| {
                    let status = view.map(|view| {
                        if view.lease.is_some() {
                            control.claim(view, false, now);
                        }
                        control.status(view, now)
                    });
                    let mut frame = lock(&entry.output.0).frame(after);
                    frame.input_control = status;
                    Ok(Reply::Frame(frame))
                })
            }
            Operation::Write {
                id,
                generation,
                data,
            } => {
                let entry = self.entry(&id, &generation)?;
                self.with_input_control(&entry, |control, now| {
                    control.authorize(view, now)?;
                    entry.session.write(data)?;
                    Ok(Reply::Done)
                })
            }
            Operation::Resize {
                scrollback,
                id,
                generation,
                rows,
                cols,
            } => {
                let entry = self.entry(&id, &generation)?;
                crate::size(rows, cols)?;
                validate_scrollback(scrollback)?;
                self.with_input_control(&entry, |control, now| {
                    control.authorize(view, now)?;
                    if !lock(&entry.output.0).exited {
                        entry.session.resize(rows, cols)?;
                        let mut output = lock(&entry.output.0);
                        if output.resize_with_scrollback(rows, cols, scrollback) {
                            entry.output.1.notify_all();
                        }
                    }
                    Ok(Reply::Done)
                })
            }
            Operation::Close { id, generation } => {
                let _opening = lock(&self.opening);
                let mut sessions = lock(&self.sessions);
                if let Some(entry) = sessions.get(&id) {
                    if entry.generation != generation {
                        bail!("Session was replaced; close cancelled");
                    }
                    entry.session.close()?;
                    lock(&self.closed_sessions).insert(id.clone());
                    let entry = sessions.remove(&id);
                    drop(sessions);
                    if let Some(entry) = entry {
                        entry.stop_activity()?;
                    }
                }
                Ok(Reply::Done)
            }
            Operation::ShutdownIfEmpty => {
                let _opening = lock(&self.opening);
                if !lock(&self.sessions).is_empty() {
                    bail!("Sessions are still running");
                }
                self.stopping.store(true, Ordering::Release);
                Ok(Reply::Done)
            }
        }
    }
}

pub fn serve(directory: &Path) -> Result<()> {
    private_directory(directory)?;
    let ownership = private_file(&directory.join("host.lock"))?;
    ownership
        .try_lock()
        .context("A local session host already owns this directory")?;
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    listener.set_nonblocking(true)?;
    let endpoint = Endpoint {
        version: VERSION,
        port: listener.local_addr()?.port(),
        token: uuid::Uuid::new_v4().to_string(),
    };
    let mut file = private_file(&directory.join("endpoint.json"))?;
    file.set_len(0)?;
    file.write_all(&serde_json::to_vec(&endpoint)?)?;
    file.sync_all()?;
    let host = Arc::new(Host {
        directory: directory.to_owned(),
        opening: Mutex::new(()),
        sessions: Mutex::new(HashMap::new()),
        closed_sessions: Mutex::new(HashSet::new()),
        stopping: Arc::new(AtomicBool::new(false)),
        processes: Mutex::new(ProcessCache::default()),
    });
    let active = Arc::new(AtomicUsize::new(0));
    let mut last_used = Instant::now();
    while !host.stopping.load(Ordering::Acquire) {
        match listener.accept() {
            Ok((mut stream, _)) => {
                last_used = Instant::now();
                if active.load(Ordering::Acquire) >= 256 {
                    continue;
                }
                // macOS inherits the listener's nonblocking mode on accepted sockets.
                stream.set_nonblocking(false)?;
                stream.set_read_timeout(Some(Duration::from_secs(3)))?;
                stream.set_write_timeout(Some(Duration::from_secs(10)))?;
                let token = endpoint.token.clone();
                let host = host.clone();
                let active = active.clone();
                active.fetch_add(1, Ordering::AcqRel);
                std::thread::spawn(move || {
                    let result = (|| -> Result<()> {
                        let request: Request = receive(&mut stream)?;
                        if request.version != VERSION || request.token != token {
                            bail!("Local session authentication failed");
                        }
                        let reply = host
                            .dispatch_for_view(request.operation, request.view.as_ref())
                            .unwrap_or_else(|error| Reply::Error(format!("{error:#}")));
                        send(&mut stream, &reply)
                    })();
                    if let Err(error) = result {
                        eprintln!("local session connection: {error:#}");
                    }
                    active.fetch_sub(1, Ordering::AcqRel);
                });
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(10))
            }
            Err(error) => return Err(error.into()),
        }
        if last_used.elapsed() > Duration::from_secs(60)
            && active.load(Ordering::Acquire) == 0
            && lock(&host.sessions).is_empty()
        {
            break;
        }
    }
    std::fs::remove_file(directory.join("endpoint.json"))?;
    Ok(())
}

pub fn report_from_environment(state: String) -> Result<()> {
    use std::io::IsTerminal;
    if !std::io::stdin().is_terminal() {
        std::io::copy(&mut std::io::stdin().lock(), &mut std::io::sink())?;
    }
    let Some(directory) = std::env::var_os("UTERM_DESKTOP_HOST") else {
        return Ok(());
    };
    let id = std::env::var("UTERM_DESKTOP_SESSION")?;
    let generation = std::env::var("UTERM_DESKTOP_GENERATION")?;
    Client::connect(Path::new(&directory))?.request(Operation::Report {
        id,
        generation,
        state,
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn java_utf8_upgrade_probe_preserves_legacy_tasks_and_requires_the_repaired_helper() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let directory = tempfile::tempdir().unwrap();
        let endpoint = Endpoint {
            version: VERSION,
            port: listener.local_addr().unwrap().port(),
            token: uuid::Uuid::new_v4().to_string(),
        };
        std::fs::write(
            directory.path().join("endpoint.json"),
            serde_json::to_vec(&endpoint).unwrap(),
        )
        .unwrap();
        let peer = std::thread::spawn(move || {
            for probe in 0..5 {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let request: Request = receive(&mut stream).unwrap();
                assert_eq!(request.version, VERSION);
                assert_eq!(request.token, endpoint.token);
                assert!(matches!(request.operation, Operation::Ping));
                let mut capabilities = vec![
                    "java-tasks-v1".into(),
                    crate::java_utf8::LEGACY_CAPABILITY.into(),
                ];
                if probe == 4 {
                    capabilities.push(crate::java_utf8::CAPABILITY.into());
                }
                send(
                    &mut stream,
                    &Reply::Ready {
                        pid: 1,
                        capabilities,
                    },
                )
                .unwrap();
            }
        });
        let client = Client::connect(directory.path()).unwrap();
        client.require_task_support().unwrap();
        assert_eq!(
            client.require_java_utf8_support().unwrap_err().to_string(),
            "JAVA_UTF8_HOST_UPGRADE_REQUIRED"
        );
        client.require_task_support().unwrap();
        client.require_java_utf8_support().unwrap();
        peer.join().unwrap();
    }

    #[test]
    fn restart_probe_rejects_old_hosts_before_sending_a_restart() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let directory = tempfile::tempdir().unwrap();
        let endpoint = Endpoint {
            version: VERSION,
            port: listener.local_addr().unwrap().port(),
            token: uuid::Uuid::new_v4().to_string(),
        };
        std::fs::write(
            directory.path().join("endpoint.json"),
            serde_json::to_vec(&endpoint).unwrap(),
        )
        .unwrap();
        let peer = std::thread::spawn(move || {
            for probe in 0..3 {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let request: Request = receive(&mut stream).unwrap();
                assert_eq!(request.version, VERSION);
                assert_eq!(request.token, endpoint.token);
                assert!(matches!(request.operation, Operation::Ping));
                let capabilities = if probe == 2 {
                    vec!["local-session-restart-v1".into()]
                } else {
                    vec![]
                };
                send(
                    &mut stream,
                    &Reply::Ready {
                        pid: 1,
                        capabilities,
                    },
                )
                .unwrap();
            }
        });
        let client = Client::connect(directory.path()).unwrap();
        assert_eq!(
            client.require_restart_support().unwrap_err().to_string(),
            "SESSION_HOST_UPGRADE_REQUIRED"
        );
        client.require_restart_support().unwrap();
        peer.join().unwrap();
    }

    #[test]
    fn restart_preserves_generation_guards_closed_history_and_failed_spawn_replay() {
        struct Fixture(Host);
        impl Drop for Fixture {
            fn drop(&mut self) {
                for entry in lock(&self.0.sessions).values() {
                    let _ = entry.session.close();
                }
            }
        }
        let root = tempfile::tempdir().unwrap();
        let directory = root.path().join("host");
        std::fs::create_dir(&directory).unwrap();
        let project = root.path().join("project");
        std::fs::create_dir(&project).unwrap();
        let fixture = Fixture(Host {
            directory,
            opening: Mutex::new(()),
            sessions: Mutex::new(HashMap::new()),
            closed_sessions: Mutex::new(HashSet::new()),
            stopping: Arc::new(AtomicBool::new(false)),
            processes: Mutex::new(ProcessCache::default()),
        });
        let host = &fixture.0;
        let spec = SessionSpec {
            scrollback: None,
            id: "restart-fixture".into(),
            directory: project.clone(),
            shell: "default".into(),
            agent: None,
            ssh: None,
        };
        let entry = host
            .open_session(spec.clone(), 24, 80, true, None, None)
            .unwrap();
        let old = entry.generation.clone();
        let mut owner = crate::session_control::View::new("Restart owner").unwrap();
        owner.lease = host
            .with_input_control(&entry, |control, now| Ok(control.claim(&owner, false, now)))
            .unwrap()
            .lease;
        let restart = || Operation::Restart {
            id: spec.id.clone(),
            generation: old.clone(),
        };
        assert!(host.dispatch(restart()).is_err());
        let passive = crate::session_control::View::new("Read-only attachment").unwrap();
        assert!(host.dispatch_for_view(restart(), Some(&passive)).is_err());
        assert_eq!(
            host.dispatch_for_view(restart(), Some(&owner))
                .unwrap_err()
                .to_string(),
            "SESSION_STILL_RUNNING"
        );
        host.dispatch_for_view(
            Operation::Write {
                id: spec.id.clone(),
                generation: old.clone(),
                data: b"echo UTERM_RESTART_BEFORE\rexit\r".to_vec(),
            },
            Some(&owner),
        )
        .unwrap();
        let deadline = Instant::now() + Duration::from_secs(15);
        while !lock(&entry.output.0).exited && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(
            lock(&entry.output.0).exited,
            "Actual fixture shell did not exit"
        );
        std::fs::remove_dir(&project).unwrap();
        assert!(host.dispatch_for_view(restart(), Some(&owner)).is_err());
        assert!(Arc::ptr_eq(&host.entry(&spec.id, &old).unwrap(), &entry));
        assert!(!lock(&host.closed_sessions).contains(&spec.id));
        assert!(
            String::from_utf8_lossy(&lock(&entry.output.0).frame(None).data)
                .contains("UTERM_RESTART_BEFORE")
        );
        std::fs::create_dir(&project).unwrap();
        let Reply::Opened { generation: next } =
            host.dispatch_for_view(restart(), Some(&owner)).unwrap()
        else {
            panic!("Restart did not open a new generation")
        };
        assert_ne!(old, next);
        assert_eq!(host.entry(&spec.id, &next).unwrap().spec, spec);
        assert!(!lock(&host.closed_sessions).contains(&spec.id));
        for operation in [
            restart(),
            Operation::Write {
                id: spec.id.clone(),
                generation: old.clone(),
                data: b"STALE\r".to_vec(),
            },
            Operation::Resize {
                scrollback: None,
                id: spec.id.clone(),
                generation: old.clone(),
                rows: 12,
                cols: 30,
            },
            Operation::Close {
                id: spec.id.clone(),
                generation: old,
            },
        ] {
            assert!(host.dispatch_for_view(operation, Some(&owner)).is_err());
        }
        assert!(host.entry(&spec.id, &next).is_ok());
        host.dispatch(Operation::Close {
            id: spec.id.clone(),
            generation: next.clone(),
        })
        .unwrap();
        assert!(lock(&host.closed_sessions).contains(&spec.id));
        assert!(host
            .dispatch(Operation::Restart {
                id: spec.id.clone(),
                generation: next
            })
            .is_err());
        assert!(host
            .open_session(spec, 24, 80, true, None, None)
            .err()
            .unwrap()
            .to_string()
            .contains("explicitly closed"));
    }

    #[test]
    fn slow_agent_startup_keeps_host_requests_responsive() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target/startup-test")
            .join(uuid::Uuid::new_v4().to_string());
        let directory = root.join("host");
        std::fs::create_dir_all(&directory).unwrap();
        let ready = root.join("ready");
        #[cfg(windows)]
        let program = {
            // A native fixture reaches the slow section before the probe deadline, without PowerShell startup variance.
            // 原生样例在探测期限前进入慢操作，避免 PowerShell 启动时间干扰测试同步。
            let source = root.join("probe.rs");
            let path = root.join("codex.exe");
            std::fs::write(&source, r#"fn main() {
                if std::env::args().any(|arg| arg == "--help") {
                    let directory = std::env::current_exe().unwrap().parent().unwrap().to_path_buf();
                    std::fs::write(directory.join("ready"), b"ready").unwrap();
                    std::thread::sleep(std::time::Duration::from_secs(5));
                }
            }"#).unwrap();
            let built = std::process::Command::new("rustc")
                .arg("--edition=2021")
                .arg(&source)
                .arg("-o")
                .arg(&path)
                .output()
                .unwrap();
            assert!(
                built.status.success(),
                "{}",
                String::from_utf8_lossy(&built.stderr)
            );
            path
        };
        #[cfg(unix)]
        let program = {
            use std::os::unix::fs::PermissionsExt;
            let path = root.join("codex");
            std::fs::write(
                &path,
                "#!/bin/sh\nif [ \"$1\" = --help ]; then\n : > \"${0%/*}/ready\"\n sleep 5\nfi\n",
            )
            .unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
            path
        };
        std::fs::write(
            root.join("agents.json"),
            serde_json::to_vec(&vec![crate::agents::AgentDefinition {
                id: "codex".into(),
                name: "Codex".into(),
                program: program.to_string_lossy().into(),
                arguments: vec![],
            }])
            .unwrap(),
        )
        .unwrap();
        let host = Arc::new(Host {
            directory,
            opening: Mutex::new(()),
            sessions: Mutex::new(HashMap::new()),
            closed_sessions: Mutex::new(HashSet::new()),
            stopping: Arc::new(AtomicBool::new(false)),
            processes: Mutex::new(ProcessCache::default()),
        });
        let starting = host.clone();
        let work = root.clone();
        let task = std::thread::spawn(move || {
            starting.open_session(
                SessionSpec {
                    scrollback: None,
                    id: "slow".into(),
                    directory: work,
                    shell: "default".into(),
                    agent: Some("codex".into()),
                    ssh: None,
                },
                24,
                80,
                true,
                None,
                None,
            )
        });
        let deadline = Instant::now() + Duration::from_secs(10);
        while !ready.exists() {
            assert!(Instant::now() < deadline, "CLI probe did not start");
            std::thread::sleep(Duration::from_millis(10));
        }
        let reading = host.clone();
        let (sent, received) = mpsc::channel();
        let reader = std::thread::spawn(move || {
            sent.send(reading.dispatch(Operation::HostStatus).is_ok())
                .unwrap();
        });
        let responsive = received.recv_timeout(Duration::from_secs(1));
        let entry = task.join().unwrap().unwrap();
        host.dispatch(Operation::Close {
            id: "slow".into(),
            generation: entry.generation.clone(),
        })
        .unwrap();
        reader.join().unwrap();
        assert_eq!(responsive.ok(), Some(true));
    }

    #[test]
    fn recorded_ssh_startup_text_survives_cached_reopen() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../shared/fixtures/terminal-macos-ssh-replay.json"
        ))
        .unwrap();
        let mut output = Output::new(24, 80, None);
        for frame in fixture["frames"].as_array().unwrap() {
            output.resize(
                frame["rows"].as_u64().unwrap() as u16,
                frame["columns"].as_u64().unwrap() as u16,
            );
            output.record(Event::Output {
                sequence: 0,
                data: serde_json::from_value(frame["data"].clone()).unwrap(),
            });
        }
        // The startup bytes are captured; this reopen resize models the actual reset header.
        // 启动字节来自真实采集，此处重开尺寸按实际重置帧头建模。
        output.resize(
            fixture["reopenRows"].as_u64().unwrap() as u16,
            fixture["reopenColumns"].as_u64().unwrap() as u16,
        );
        let frame = output.frame(None);
        let mut replay = vt100::Parser::new(frame.rows, frame.cols, 3000);
        replay.process(&frame.data);
        let mut history = replay.screen().clone();
        history.set_scrollback(3000);
        let count = history.scrollback();
        let mut actual = String::new();
        for offset in (1..=count).rev() {
            history.set_scrollback(offset);
            actual.push_str(&history.rows(0, frame.cols).next().unwrap());
        }
        actual.push_str(&replay.screen().contents());
        let normalized = |text: &str| {
            text.chars()
                .filter(|character| !character.is_whitespace())
                .collect::<String>()
        };
        assert_eq!(
            normalized(&actual),
            normalized(fixture["expectedPrefixText"].as_str().unwrap())
        );
    }

    #[test]
    fn recorded_windows_ssh_scrollback_survives_cached_reopen() {
        for source in [
            include_str!("../../../shared/fixtures/terminal-windows-ssh-replay.json"),
            include_str!("../../../shared/fixtures/terminal-windows-ssh-margin-replay.json"),
        ] {
            let fixture: serde_json::Value = serde_json::from_str(source).unwrap();
            let mut output = Output::new(24, 80, None);
            for frame in fixture["frames"].as_array().unwrap() {
                output.resize(
                    frame["rows"].as_u64().unwrap() as u16,
                    frame["columns"].as_u64().unwrap() as u16,
                );
                output.record(Event::Output {
                    sequence: 0,
                    data: serde_json::from_value(frame["data"].clone()).unwrap(),
                });
            }
            output.resize(
                fixture["reopenRows"].as_u64().unwrap() as u16,
                fixture["reopenColumns"].as_u64().unwrap() as u16,
            );
            let frame = output.frame(None);
            let mut replay = vt100::Parser::new(frame.rows, frame.cols, 3000);
            replay.process(&frame.data);
            let mut history = replay.screen().clone();
            history.set_scrollback(3000);
            let count = history.scrollback();
            let mut actual = String::new();
            for offset in (1..=count).rev() {
                history.set_scrollback(offset);
                actual.push_str(&history.rows(0, frame.cols).next().unwrap());
            }
            actual.push_str(&replay.screen().contents());
            let normalized = |text: &str| {
                text.chars()
                    .filter(|character| !character.is_whitespace())
                    .collect::<String>()
            };
            assert_eq!(
                normalized(&actual),
                normalized(fixture["expectedPrefixText"].as_str().unwrap())
            );
        }
    }

    #[test]
    fn viewport_reflow_keeps_the_configured_history_capacity() {
        let mut output = Output::new(3, 8, None);
        output.parser = vt100::Parser::new_with_callbacks(3, 8, 4, TerminalReplies::default());
        output.record(Event::Output {
            sequence: 0,
            data: b"line-00\r\nline-01\r\nline-02\r\nline-03\r\nline-04\r\nTAIL_OK".to_vec(),
        });
        // Empty live rows must not let rewrapped history exceed its own capacity.
        // 空视口不能使重排后的历史借用屏幕容量并突破历史上限。
        output.record(Event::Output {
            sequence: 0,
            data: b"\x1b[H\x1b[2J".to_vec(),
        });
        for (rows, cols) in [(3, 4), (4, 12), (3, 6), (3, 8)] {
            output.resize(rows, cols);
            let mut history = output.parser.screen().clone();
            history.set_scrollback(usize::MAX);
            assert!(history.scrollback() <= 4);
            assert_eq!(history.size(), (rows, cols));
            assert!(output.error.is_none());
        }
    }

    #[test]
    fn configured_history_above_three_thousand_survives_resize_and_reopen() {
        let mut output = Output::configured(24, 80, None, Some(5000), false);
        let data = (0..4000)
            .map(|index| format!("CAPACITY_{index:04}\r\n"))
            .collect::<String>()
            .into_bytes();
        output.record(Event::Output {
            sequence: 0,
            data: data.clone(),
        });
        assert_eq!(output.frame(Some(0)).data, data);
        output.resize_with_scrollback(24, 79, Some(5000));
        let resize = output.frame(Some(1));
        assert!(resize.reset && resize.resize_reset);
        for frame in [resize, output.frame(None)] {
            let text = String::from_utf8(frame.data).unwrap();
            assert!(text.contains("CAPACITY_0000"));
            assert!(text.contains("CAPACITY_3999"));
            assert!(text.len() < HISTORY_BYTES);
        }
        assert!(!output.resize_with_scrollback(24, 79, Some(5000)));
        assert!(output.resize_with_scrollback(24, 79, Some(100)));
        let reduced = String::from_utf8(output.frame(None).data).unwrap();
        assert!(!reduced.contains("CAPACITY_0000"));
        assert!(reduced.contains("CAPACITY_3999"));
        let mut history = output.parser.screen().clone();
        history.set_scrollback(usize::MAX);
        assert!(history.scrollback() <= 100);
    }

    #[test]
    fn a_task_answers_split_pty_cursor_queries_before_the_log_pipe_connects() {
        let mut output = Output::configured(24, 80, None, Some(5000), true);
        for fragment in [b"\x1bc\x1b[".as_slice(), b"6n".as_slice()] {
            output.record(Event::Output {
                sequence: 0,
                data: fragment.to_vec(),
            });
        }
        assert_eq!(output.parser.callbacks_mut().bytes, b"\x1b[1;1R");
        output.resize_with_scrollback(20, 79, Some(5000));
        assert!(output.chunks.iter().all(|chunk| !chunk.reset));
        output.record(Event::Exit { code: Some(7) });
        let frame = output.frame(None);
        assert!(frame.exited);
        assert_eq!(frame.code, Some(7));
    }

    #[test]
    fn task_pipe_bytes_do_not_generate_pty_query_replies() {
        let mut output = Output::configured(24, 80, None, Some(5000), true);
        let bytes = "\x1b[6n完整日志\n".as_bytes();
        for byte in bytes {
            output.record_with_terminal(
                Event::Output {
                    sequence: 0,
                    data: vec![*byte],
                },
                false,
            );
        }
        assert!(output.parser.callbacks_mut().bytes.is_empty());
        output.resize_with_scrollback(20, 79, Some(5000));
        assert!(output.chunks.iter().all(|chunk| !chunk.reset));
        assert_eq!(
            output.frame(None).data,
            "\x1bc\x1b[6n完整日志\r\n".as_bytes()
        );
    }

    #[test]
    fn a_task_waiting_for_its_first_pipe_bytes_never_inserts_a_display_snapshot() {
        let mut output = Output::configured(24, 80, None, Some(5000), true);
        output.resize_with_scrollback(20, 79, Some(5000));
        let resized = output.frame(Some(0));
        assert!(!resized.reset && resized.data.is_empty());
        output.record(Event::Output {
            sequence: 0,
            data: b"first task line\n".to_vec(),
        });
        assert!(output.chunks.iter().all(|chunk| !chunk.reset));
        assert_eq!(output.frame(None).data, b"\x1bcfirst task line\r\n");
    }

    #[test]
    fn legacy_clients_keep_legacy_resize_until_they_request_confirmed_history() {
        let mut output = Output::configured(24, 80, None, None, false);
        output.record(Event::Output {
            sequence: 0,
            data: b"legacy".to_vec(),
        });
        output.resize(24, 79);
        let frame = output.frame(Some(1));
        assert!(!frame.reset && frame.data.is_empty());
        output.resize_with_scrollback(24, 79, Some(5000));
        let updated = output.frame(Some(frame.sequence));
        assert!(updated.resize_reset && updated.reset);
        assert_eq!(output.history_capacity, 5000);
        for limit in [0, 99, 100_001, usize::MAX] {
            assert!(validate_scrollback(Some(limit)).is_err());
        }
        for limit in [100, 3000, 5000, 100_000] {
            assert!(validate_scrollback(Some(limit)).is_ok());
        }
        assert!(validate_scrollback(None).is_ok());
    }

    #[test]
    fn changing_history_capacity_preserves_partial_unicode_and_the_alternate_buffer() {
        let mut output = Output::configured(24, 80, None, Some(3000), false);
        let bytes = "中文".as_bytes();
        output.record(Event::Output {
            sequence: 0,
            data: bytes[..2].to_vec(),
        });
        output.resize_with_scrollback(24, 80, Some(5000));
        output.record(Event::Output {
            sequence: 0,
            data: bytes[2..].to_vec(),
        });
        let frame = output.frame(None);
        assert!(String::from_utf8(frame.data).unwrap().contains("中文"));
        output.record(Event::Output {
            sequence: 0,
            data: b"\x1b[?1049hALT".to_vec(),
        });
        let cursor = output.sequence;
        output.resize_with_scrollback(24, 80, Some(100));
        assert!(!output.frame(Some(cursor)).reset);
        assert!(output.parser.screen().alternate_screen());
        assert!(output.parser.screen().contents().contains("ALT"));
        output.record(Event::Output {
            sequence: 0,
            data: b"\x1b[?1049l".to_vec(),
        });
        assert!(String::from_utf8(output.frame(None).data)
            .unwrap()
            .contains("中文"));
    }

    #[test]
    fn recorded_windows_tail_redraws_preserve_history_across_reopen() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../shared/fixtures/terminal-windows-ssh-tail-replay.json"
        ))
        .unwrap();
        let normalize = |text: &str| {
            text.chars()
                .filter(|character| !character.is_whitespace())
                .collect::<String>()
        };
        let expected = normalize(fixture["expectedPrefixText"].as_str().unwrap());
        let mut output = Output::new(24, 80, None);
        for phase in ["frames", "reopenFrames"] {
            for frame in fixture[phase].as_array().unwrap() {
                // Reattachment reads a cache reset; it never writes that reset back to the PTY.
                // 重连只读取缓存重置帧，不会把该帧重新写入 PTY。
                if phase == "reopenFrames" && frame["reset"] == true {
                    continue;
                }
                output.resize(
                    frame["rows"].as_u64().unwrap() as u16,
                    frame["columns"].as_u64().unwrap() as u16,
                );
                output.record(Event::Output {
                    sequence: 0,
                    data: serde_json::from_value(frame["data"].clone()).unwrap(),
                });
            }
            let frame = output.frame(None);
            let mut replay = vt100::Parser::new(frame.rows, frame.cols, 3000);
            replay.process(&frame.data);
            let mut history = replay.screen().clone();
            history.set_scrollback(3000);
            let count = history.scrollback();
            let mut actual = String::new();
            for offset in (1..=count).rev() {
                history.set_scrollback(offset);
                actual.push_str(&history.rows(0, frame.cols).next().unwrap());
            }
            actual.push_str(&replay.screen().contents());
            assert!(
                normalize(&actual).contains(&expected),
                "Captured {phase} redraw loses the original banner, command or output prefix"
            );
        }
    }

    #[test]
    fn posix_resize_retains_completed_text_and_its_saved_cursor() {
        let mut output = Output::configured(6, 12, None, Some(3000), false);
        output.preserve_cursor_line = true;
        output.record(Event::Output {
            sequence: 0,
            data: b"0123456789AB\x1b7CD\r\n".to_vec(),
        });
        output.resize(6, 5);
        output.record(Event::Output {
            sequence: 0,
            data: b"\x1b8!".to_vec(),
        });
        assert_eq!(output.parser.screen().cursor_position(), (2, 3));
        output.resize(6, 16);
        let snapshot = output.frame(None);
        let mut replay = vt100::Parser::new(snapshot.rows, snapshot.cols, 3000);
        replay.process(&snapshot.data);
        assert_eq!(replay.screen().cursor_position(), (2, 3));
        assert!(replay
            .screen()
            .contents()
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect::<String>()
            .contains("0123456789AB!D"));
    }

    #[test]
    fn posix_prompt_resize_redraw_handles_a_wide_glyph_at_the_new_margin() {
        let mut output = Output::configured(6, 6, None, Some(3000), false);
        output.preserve_cursor_line = true;
        output.record(Event::Output {
            sequence: 0,
            data: "prior中文\r\nabcd中".as_bytes().to_vec(),
        });
        output.resize(6, 5);
        let row = output.parser.screen().cursor_position().0;
        assert!(!output.parser.screen().cell(row, 4).unwrap().is_wide());
        output.record(Event::Output {
            sequence: 0,
            data: "\r\x1b[2Kabcd中\r\n".as_bytes().to_vec(),
        });
        let frame = output.frame(None);
        assert!(frame.error.is_none());
        let mut replay = vt100::Parser::new(frame.rows, frame.cols, 3000);
        replay.process(&frame.data);
        let text = replay
            .screen()
            .contents()
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect::<String>();
        assert!(text.contains("prior中文"));
        assert!(text.contains("abcd中"));
    }

    #[test]
    fn captured_macos_prompt_resizes_do_not_duplicate_the_active_line() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../shared/fixtures/terminal-macos-prompt-resize.json"
        ))
        .unwrap();
        let frames = fixture["frames"].as_array().unwrap();
        let mut output = Output::configured(
            frames[0]["rows"].as_u64().unwrap() as u16,
            frames[0]["columns"].as_u64().unwrap() as u16,
            None,
            Some(3000),
            false,
        );
        // The fixture contains POSIX PTY bytes even when this test runs on Windows.
        // 即使在 Windows 运行，样例仍是 POSIX PTY 字节。
        output.preserve_cursor_line = true;
        for frame in frames {
            output.resize(
                frame["rows"].as_u64().unwrap() as u16,
                frame["columns"].as_u64().unwrap() as u16,
            );
            // Only the first reset seeds captured state; resize snapshots are host output.
            // 仅首次重置用于建立采集状态，尺寸快照属于宿主输出。
            if frame["resizeReset"].as_bool() == Some(true) {
                continue;
            }
            output.record(Event::Output {
                sequence: 0,
                data: frame["data"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|value| value.as_u64().unwrap() as u8)
                    .collect(),
            });
            if frame["sourceSequence"]
                .as_str()
                .unwrap()
                .parse::<u64>()
                .unwrap()
                < 12
            {
                continue;
            }
            let snapshot = output.frame(None);
            let mut replay = vt100::Parser::new(snapshot.rows, snapshot.cols, 3000);
            replay.process(&snapshot.data);
            replay.screen_mut().set_scrollback(usize::MAX);
            let mut text = String::new();
            for offset in (1..=replay.screen().scrollback()).rev() {
                replay.screen_mut().set_scrollback(offset);
                text.extend(replay.screen().rows(0, snapshot.cols).next());
            }
            replay.screen_mut().set_scrollback(0);
            text.push_str(&replay.screen().contents());
            let flat = text
                .chars()
                .filter(|c| !c.is_whitespace())
                .collect::<String>();
            assert!(flat.contains(fixture["expectedMarker"].as_str().unwrap()));
            assert_eq!(
                flat.matches(fixture["hostPrefix"].as_str().unwrap())
                    .count(),
                fixture["expectedPromptPrefixCount"].as_u64().unwrap() as usize,
                "Phantom prompt after captured sequence {} at {}x{}",
                frame["sourceSequence"],
                snapshot.cols,
                snapshot.rows
            );
        }
    }

    #[test]
    fn canonical_windows_stream_matches_the_shared_client_fixture() {
        let captured: serde_json::Value = serde_json::from_str(include_str!(
            "../../../shared/fixtures/terminal-windows-ssh-tail-replay.json"
        ))
        .unwrap();
        let mut output = Output::new(24, 80, None);
        let mut stream = Vec::new();
        for phase in ["frames", "reopenFrames"] {
            let initial = output.frame(None);
            stream.push(serde_json::json!({
                "phase": phase, "sequence": initial.sequence.to_string(),
                "rows": initial.rows, "columns": initial.cols, "reset": true,
                "resizeReset": false, "snapshotText": String::from_utf8(initial.data).unwrap(),
            }));
            let mut cursor = initial.sequence;
            for (index, input) in captured[phase].as_array().unwrap().iter().enumerate() {
                if phase == "reopenFrames" && input["reset"] == true {
                    continue;
                }
                output.resize(
                    input["rows"].as_u64().unwrap() as u16,
                    input["columns"].as_u64().unwrap() as u16,
                );
                output.record(Event::Output {
                    sequence: 0,
                    data: serde_json::from_value(input["data"].clone()).unwrap(),
                });
                while cursor < output.sequence {
                    let frame = output.frame(Some(cursor));
                    assert!(frame.sequence > cursor);
                    let mut saved = serde_json::json!({
                        "phase": phase, "sequence": frame.sequence.to_string(),
                        "rows": frame.rows, "columns": frame.cols, "reset": frame.reset,
                        "resizeReset": frame.resize_reset,
                    });
                    if frame.reset {
                        assert!(frame.resize_reset);
                        saved["snapshotText"] = String::from_utf8(frame.data).unwrap().into();
                    } else {
                        assert_eq!(
                            frame.data,
                            serde_json::from_value::<Vec<u8>>(input["data"].clone()).unwrap()
                        );
                        saved["inputIndex"] = index.into();
                    }
                    stream.push(saved);
                    cursor = frame.sequence;
                }
            }
        }
        let expected: serde_json::Value = serde_json::from_str(include_str!(
            "../../../shared/fixtures/terminal-windows-ssh-canonical-resize.json"
        ))
        .unwrap();
        assert_eq!(serde_json::json!(stream), expected["frames"]);
    }

    #[test]
    fn recorded_native_peer_output_survives_cached_reopen() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../shared/fixtures/terminal-macos-peer-replay.json"
        ))
        .unwrap();
        let mut output = Output::new(
            fixture["initialRows"].as_u64().unwrap() as u16,
            fixture["initialColumns"].as_u64().unwrap() as u16,
            None,
        );
        for frame in fixture["frames"].as_array().unwrap() {
            let previous_cursor = output.parser.screen().cursor_position();
            output.resize(
                frame["rows"].as_u64().unwrap() as u16,
                frame["columns"].as_u64().unwrap() as u16,
            );
            let resized_cursor = output.parser.screen().cursor_position();
            let resize_retained =
                String::from_utf8_lossy(&output.frame(None).data).contains("SECOND_READY");
            output.record(Event::Output {
                sequence: 0,
                data: serde_json::from_value(frame["data"].clone()).unwrap(),
            });
            let retained =
                String::from_utf8_lossy(&output.frame(None).data).contains("SECOND_READY");
            assert_eq!(retained, frame["clientRetainedMarker"].as_bool().unwrap(), "Cache differs from captured peer at sequence {} grid {}x{}; cursor {:?} -> {:?} -> {:?}, retained after resize={resize_retained}", frame["sourceSequence"], frame["columns"], frame["rows"], previous_cursor, resized_cursor, output.parser.screen().cursor_position());
        }
        let marker = fixture["expectedMarker"].as_str().unwrap();
        assert!(
            String::from_utf8_lossy(&output.frame(None).data).contains(marker),
            "Captured initial peer packets lose the marker before any modeled reconnect operation"
        );
        output.resize(
            fixture["reopenRows"].as_u64().unwrap() as u16,
            fixture["reopenColumns"].as_u64().unwrap() as u16,
        );
        assert!(
            String::from_utf8_lossy(&output.frame(None).data).contains(marker),
            "A modeled reopen resize loses the peer marker"
        );
    }

    #[test]
    fn shrinking_cached_screen_retains_recent_unicode_output() {
        let mut output = Output::new(24, 36, None);
        for index in 0..18 {
            output.record(Event::Output {
                sequence: 0,
                data: format!("retained line {index:02}\r\n").into_bytes(),
            });
        }
        output.record(Event::Output {
            sequence: 0,
            data: "UTERM_SSH_TAURI_QA 中文 é\r\nprompt> ".as_bytes().to_vec(),
        });
        output.resize(14, 35);
        output.record(Event::Output {
            sequence: 0,
            data: b"\r\x1b[2Kprompt> ".to_vec(),
        });
        let frame = output.frame(None);
        let mut replay = vt100::Parser::new(frame.rows, frame.cols, 3000);
        replay.process(&frame.data);
        assert!(replay
            .screen()
            .contents()
            .contains("UTERM_SSH_TAURI_QA 中文 é"));
    }

    #[test]
    fn cached_normal_screen_and_saved_cursor_survive_reflow() {
        let mut output = Output::new(6, 12, None);
        output.record(Event::Output {
            sequence: 0,
            data: b"0123456789AB\x1b7CD".to_vec(),
        });
        output.resize(6, 5);
        output.record(Event::Output {
            sequence: 0,
            data: b"\x1b8!".to_vec(),
        });
        assert_eq!(output.parser.screen().cursor_position(), (2, 3));
        output.resize(6, 16);
        let frame = output.frame(None);
        let mut replay = vt100::Parser::new(frame.rows, frame.cols, 3000);
        replay.process(&frame.data);
        assert_eq!(replay.screen().cursor_position(), (2, 3));
        // The active physical rows stay wrapped; compare all retained characters across padding.
        // 当前物理行仍保持软换行，跨填充核对全部保留字符。
        assert!(replay
            .screen()
            .contents()
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect::<String>()
            .contains("0123456789AB!D"));
    }

    #[test]
    fn alternate_screen_resize_retains_hidden_normal_text_and_colors() {
        let mut output = Output::new(8, 32, None);
        output.record(Event::Output {
            sequence: 0,
            data: "\x1b[31mnormal 中文 é content\x1b[0m\r\n\x1b[?1049hALT"
                .as_bytes()
                .to_vec(),
        });
        output.resize(6, 16);
        let alternate = output.frame(None);
        let mut replay = vt100::Parser::new(alternate.rows, alternate.cols, 3000);
        replay.process(&alternate.data);
        assert!(replay.screen().alternate_screen());
        assert!(replay.screen().contents().contains("ALT"));
        output.record(Event::Output {
            sequence: 0,
            data: b"\x1b[?1049l".to_vec(),
        });
        output.resize(8, 32);
        let normal = output.frame(None);
        let mut replay = vt100::Parser::new(normal.rows, normal.cols, 3000);
        replay.process(&normal.data);
        assert!(!replay.screen().alternate_screen());
        assert!(replay.screen().contents().contains("normal 中文 é content"));
        assert!((0..normal.rows).any(|row| (0..normal.cols).any(|col| {
            replay.screen().cell(row, col).is_some_and(|cell| {
                cell.contents() == "n" && cell.fgcolor() == vt100::Color::Idx(1)
            })
        })));
    }

    #[test]
    fn cached_text_below_the_cursor_survives_a_width_change() {
        let mut output = Output::new(8, 40, None);
        output.record(Event::Output {
            sequence: 0,
            data: "header\r\nretained line\r\nUTERM_中文 é\x1b[H"
                .as_bytes()
                .to_vec(),
        });
        output.resize(8, 20);
        let frame = output.frame(None);
        let mut replay = vt100::Parser::new(frame.rows, frame.cols, 3000);
        replay.process(&frame.data);
        assert!(replay.screen().contents().contains("UTERM_中文 é"));
    }

    #[test]
    fn cached_bulk_tail_survives_cursor_up_and_repeated_width_changes() {
        let mut output = Output::new(24, 100, None);
        let mut data = Vec::new();
        for index in 0..1024 {
            data.extend_from_slice(
                format!("line {index:04} {} 中文 é\r\n", "x".repeat(80)).as_bytes(),
            );
        }
        data.extend_from_slice("NATIVE_END_READY\r\nUTERM_中文 é\x1b[H".as_bytes());
        output.record(Event::Output { sequence: 0, data });
        for (rows, cols) in [(14, 48), (32, 100), (14, 48), (32, 100)] {
            output.resize(rows, cols);
        }
        let frame = output.frame(None);
        let mut replay = vt100::Parser::new(frame.rows, frame.cols, 3000);
        replay.process(&frame.data);
        assert!(replay.screen().contents().contains("NATIVE_END_READY"));
        assert!(replay.screen().contents().contains("UTERM_中文 é"));
    }

    #[test]
    fn height_only_cache_resize_keeps_recent_unicode_and_raw_output() {
        let mut output = Output::new(35, 48, None);
        let mut data = Vec::new();
        for index in 0..32 {
            data.extend_from_slice(format!("retained line {index:02}\r\n").as_bytes());
        }
        data.extend_from_slice("NATIVE_END_READY\r\nUTERM_中文 é\r\nprompt> ".as_bytes());
        output.record(Event::Output {
            sequence: 0,
            data: data.clone(),
        });
        for rows in [18, 35, 12, 35] {
            output.resize(rows, 48);
            let frame = output.frame(None);
            let mut replay = vt100::Parser::new(frame.rows, frame.cols, 3000);
            replay.process(&frame.data);
            assert!(replay.screen().contents().contains("NATIVE_END_READY"));
            assert!(replay.screen().contents().contains("UTERM_中文 é"));
            assert!(replay.screen().contents().contains("prompt> "));
            assert_eq!(replay.screen().cursor_position(), (rows - 1, 8));
        }
        let raw = output.frame(Some(0));
        assert_eq!(raw.data, data);
        assert_eq!((raw.rows, raw.cols), (35, 48));
    }

    #[test]
    fn height_only_resize_in_alternate_screen_keeps_hidden_normal_tail() {
        let mut output = Output::new(6, 48, None);
        output.record(Event::Output {
            sequence: 0,
            data:
                "one\r\ntwo\r\nthree\r\nNATIVE_END_READY\r\nUTERM_中文 é\r\nprompt> \x1b[?1049hALT"
                    .as_bytes()
                    .to_vec(),
        });
        output.resize(3, 48);
        assert!(output.parser.screen().alternate_screen());
        assert!(output.parser.screen().contents().contains("ALT"));
        output.record(Event::Output {
            sequence: 0,
            data: b"\x1b[?1049l".to_vec(),
        });
        let frame = output.frame(None);
        let mut replay = vt100::Parser::new(frame.rows, frame.cols, 3000);
        replay.process(&frame.data);
        assert!(!replay.screen().alternate_screen());
        assert!(replay.screen().contents().contains("NATIVE_END_READY"));
        assert!(replay.screen().contents().contains("UTERM_中文 é"));
    }

    #[test]
    fn one_column_wide_output_does_not_reset_the_cache_or_change_raw_bytes() {
        let mut output = Output::new(2, 1, None);
        let data = "中文A".as_bytes().to_vec();
        output.record(Event::Output {
            sequence: 0,
            data: data.clone(),
        });
        assert!(output.error.is_none());
        assert_eq!(output.frame(Some(0)).data, data);
        assert!(output.parser.screen().contents().contains('A'));
    }

    #[test]
    fn narrow_reflow_with_wide_cells_is_bounded_and_does_not_panic() {
        let mut output = Output::new(8, 20, None);
        output.record(Event::Output {
            sequence: 0,
            data: "中文 é\r\nprompt> ".as_bytes().to_vec(),
        });
        for (rows, cols) in [(1, 1), (2, 2), (8, 3), (8, 5), (8, 20)] {
            output.resize(rows, cols);
            let frame = output.frame(None);
            assert_eq!((frame.rows, frame.cols), (rows, cols));
            assert!(frame.reset);
            assert!(frame.data.len() < HISTORY_BYTES);
            let mut history = output.parser.screen().clone();
            history.set_scrollback(usize::MAX);
            assert!(history.scrollback() <= 3000);
        }
        let frame = output.frame(None);
        let mut replay = vt100::Parser::new(frame.rows, frame.cols, 3000);
        replay.process(&frame.data);
        let mut history = replay.screen().clone();
        history.set_scrollback(3000);
        let mut text = String::new();
        for offset in (1..=history.scrollback()).rev() {
            history.set_scrollback(offset);
            text.push_str(&history.rows(0, frame.cols).next().unwrap());
        }
        text.push_str(&replay.screen().contents());
        // Retained history can stay above the active prompt instead of being pulled into view.
        // 保留历史可以仍在当前提示符上方，不必被拉回可见区域。
        assert!(text
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect::<String>()
            .contains("中文é"));
    }

    #[test]
    fn captured_mac_redraws_are_framed_at_their_original_grid_boundaries() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../shared/fixtures/terminal-macos-mixed-grid.json"
        ))
        .unwrap();
        let expected = fixture["expectedSplitFrames"].as_array().unwrap();
        let first: Vec<u8> = serde_json::from_value(expected[0]["data"].clone()).unwrap();
        let second: Vec<u8> = serde_json::from_value(expected[1]["data"].clone()).unwrap();
        let mut output = Output::new(28, 28, None);
        output.sequence = 32;
        output.record(Event::Output {
            sequence: 0,
            data: first.clone(),
        });
        assert!(output.resize(30, 51));
        output.record(Event::Output {
            sequence: 0,
            data: second.clone(),
        });
        let before = output.frame(Some(32));
        assert_eq!((before.rows, before.cols), (28, 28));
        assert_eq!(before.sequence.to_string(), expected[0]["sequence"]);
        assert_eq!(before.data, first);
        let resized = output.frame(Some(before.sequence));
        assert!(resized.reset && resized.resize_reset);
        assert_eq!((resized.rows, resized.cols, resized.sequence), (30, 51, 34));
        let after = output.frame(Some(resized.sequence));
        assert!(!after.reset);
        assert_eq!((after.rows, after.cols), (30, 51));
        assert_eq!(after.sequence.to_string(), expected[1]["sequence"]);
        assert_eq!(after.data, second);
    }

    #[test]
    fn grid_batches_stop_at_each_boundary_when_a_previous_size_returns() {
        let mut output = Output::new(24, 80, None);
        output.record(Event::Output {
            sequence: 0,
            data: b"first".to_vec(),
        });
        assert!(output.resize(24, 40));
        output.record(Event::Output {
            sequence: 0,
            data: b"middle".to_vec(),
        });
        assert!(output.resize(24, 80));
        output.record(Event::Output {
            sequence: 0,
            data: b"last".to_vec(),
        });
        let mut cursor = 0;
        let mut raw = Vec::new();
        for (cols, sequence, reset) in [
            (80, 1, false),
            (40, 2, true),
            (40, 3, false),
            (80, 4, true),
            (80, 5, false),
        ] {
            let frame = output.frame(Some(cursor));
            assert_eq!(
                (frame.cols, frame.sequence, frame.reset),
                (cols, sequence, reset)
            );
            assert_eq!(frame.resize_reset, reset);
            if !reset {
                raw.push(frame.data);
            }
            cursor = frame.sequence;
        }
        assert_eq!(raw, [b"first".as_slice(), b"middle", b"last"]);
        let snapshot = output.frame(None);
        assert!(snapshot.reset);
        assert_eq!(
            (snapshot.rows, snapshot.cols, snapshot.sequence),
            (24, 80, 5)
        );
    }

    #[test]
    fn grid_batches_deliver_older_output_before_exit_and_activity() {
        let mut output = Output::new(24, 80, Some("codex"));
        output.record(Event::Output {
            sequence: 0,
            data: b"before".to_vec(),
        });
        output.resize(24, 40);
        output.record(Event::Output {
            sequence: 0,
            data: b"after".to_vec(),
        });
        output.activity("done", "hook");
        output.record(Event::Exit { code: Some(0) });
        let first = output.frame(Some(0));
        assert_eq!(first.data, b"before");
        assert!(!first.exited);
        assert_eq!(first.code, None);
        assert!(first.agent_events.as_ref().unwrap().is_empty());
        let resized = output.frame(Some(first.sequence));
        assert!(resized.reset && resized.resize_reset);
        assert!(!resized.exited);
        assert!(resized.agent_events.as_ref().unwrap().is_empty());
        let last = output.frame(Some(resized.sequence));
        assert_eq!(last.data, b"after");
        assert!(last.exited);
        assert_eq!(last.code, Some(0));
        let events = last.agent_events.as_ref().unwrap();
        assert_eq!(events.len(), 1);
        assert!(events[0].sequence > first.sequence && events[0].sequence <= last.sequence);
        assert!(output
            .frame(Some(last.sequence))
            .agent_events
            .unwrap()
            .is_empty());
    }

    #[test]
    fn grid_batches_preserve_resize_snapshots_after_older_bytes() {
        let mut output = Output::new(24, 80, None);
        output.record(Event::Output {
            sequence: 0,
            data: b"old grid".to_vec(),
        });
        assert!(output.resize(30, 40));
        let first = output.frame(Some(0));
        assert_eq!((first.cols, first.sequence), (80, 1));
        let resized = output.frame(Some(first.sequence));
        assert_eq!((resized.rows, resized.cols, resized.sequence), (30, 40, 2));
        assert!(resized.reset && resized.resize_reset);
        let mut replay = vt100::Parser::new(30, 40, 3000);
        replay.process(&resized.data);
        assert!(replay.screen().contents().contains("old grid"));
        assert!(!output.resize(30, 40));
        assert_eq!(output.sequence, 2);
    }

    #[test]
    fn grid_batch_cursors_keep_every_unsigned_digit_at_the_sequence_limit() {
        let mut output = Output::new(24, 80, None);
        output.sequence = u64::MAX - 3;
        output.record(Event::Output {
            sequence: 0,
            data: b"first".to_vec(),
        });
        output.resize(24, 40);
        output.record(Event::Output {
            sequence: 0,
            data: b"last".to_vec(),
        });
        let first = output.frame(Some(u64::MAX - 3));
        assert_eq!(first.sequence, u64::MAX - 2);
        assert!(serde_json::to_string(&first)
            .unwrap()
            .contains("\"sequence\":18446744073709551613"));
        let resized = output.frame(Some(first.sequence));
        assert_eq!(resized.sequence, u64::MAX - 1);
        assert!(resized.reset && resized.resize_reset);
        assert!(serde_json::to_string(&resized)
            .unwrap()
            .contains("18446744073709551614"));
        let last = output.frame(Some(resized.sequence));
        assert_eq!(last.sequence, u64::MAX);
        assert_eq!(last.data, b"last");
        let consumed = output.frame(Some(last.sequence));
        assert!(!consumed.reset);
        assert!(consumed.data.is_empty());
        assert_eq!(consumed.sequence, u64::MAX);
    }

    #[test]
    fn grid_batches_keep_split_utf8_bytes_in_their_original_order() {
        let mut output = Output::new(24, 80, None);
        let bytes = "中文".as_bytes();
        output.record(Event::Output {
            sequence: 0,
            data: bytes[..2].to_vec(),
        });
        output.resize(24, 40);
        output.record(Event::Output {
            sequence: 0,
            data: bytes[2..].to_vec(),
        });
        let first = output.frame(Some(0));
        let last = output.frame(Some(first.sequence));
        assert_eq!(first.data, bytes[..2]);
        assert_eq!(last.data, bytes[2..]);
        assert_eq!([first.data, last.data].concat(), bytes);
        let resized = output.frame(Some(last.sequence));
        assert!(resized.reset && resized.resize_reset);
        assert_eq!(resized.sequence, 4);
        let mut replay = vt100::Parser::new(resized.rows, resized.cols, 3000);
        replay.process(&resized.data);
        assert!(replay.screen().contents().contains("中文"));
    }

    #[test]
    fn resize_snapshots_wait_for_split_controls_and_preserve_original_fragments() {
        for (head, tail) in [
            (b"\x1b[31".as_slice(), b"mRED\x1b[m".as_slice()),
            (b"\x1b]0;ti", b"tle\x07TEXT"),
            (b"\x1bP1qignored", b"payload\x1b\\TEXT"),
        ] {
            let mut output = Output::new(24, 80, None);
            output.record(Event::Output {
                sequence: 0,
                data: head.to_vec(),
            });
            output.resize(20, 40);
            output.record(Event::Output {
                sequence: 0,
                data: tail.to_vec(),
            });
            let first = output.frame(Some(0));
            let last = output.frame(Some(first.sequence));
            assert!(!first.reset && !last.reset);
            assert_eq!([first.data, last.data].concat(), [head, tail].concat());
            let snapshot = output.frame(Some(last.sequence));
            assert!(snapshot.reset && snapshot.resize_reset);
            assert_eq!(
                (snapshot.rows, snapshot.cols, snapshot.sequence),
                (20, 40, 4)
            );
        }
    }

    #[test]
    fn resize_snapshots_preserve_alternate_screens_and_do_not_recurse_task_logs() {
        let mut output = Output::new(24, 80, None);
        output.record(Event::Output {
            sequence: 0,
            data: b"NORMAL\x1b[?1049hALT".to_vec(),
        });
        output.resize(20, 40);
        let alternate = output.frame(Some(1));
        assert!(!alternate.reset && alternate.data.is_empty());
        output.record(Event::Output {
            sequence: 0,
            data: b"\x1b[?1049l".to_vec(),
        });
        let leave = output.frame(Some(2));
        assert!(!leave.reset);
        assert_eq!(leave.data, b"\x1b[?1049l");
        let normal = output.frame(Some(leave.sequence));
        assert!(normal.reset && normal.resize_reset);
        assert!(String::from_utf8_lossy(&normal.data).contains("NORMAL"));

        let mut task = Output::new(24, 80, None);
        task.task_log = true;
        task.record(Event::Output {
            sequence: 0,
            data: b"task\n".to_vec(),
        });
        task.resize(20, 40);
        let size = task.frame(Some(1));
        assert!(!size.reset && size.data.is_empty());
        assert_eq!(task.chunks.len(), 1);
        assert_eq!(task.frame(None).data, b"\x1bctask\r\n");
    }

    #[test]
    fn resize_snapshots_retain_activity_and_recover_an_evicted_entire_queue() {
        let mut output = Output::new(24, 80, Some("codex"));
        output.activity("notice", "hook");
        output.resize(20, 40);
        let frame = output.frame(Some(0));
        assert!(frame.reset && frame.resize_reset);
        assert_eq!(frame.agent_events.unwrap().len(), 1);
        let mut legacy = serde_json::to_value(output.frame(None)).unwrap();
        assert!(legacy.get("resize_reset").is_none());
        legacy.as_object_mut().unwrap().remove("resize_reset");
        assert!(
            !serde_json::from_value::<Frame>(legacy)
                .unwrap()
                .resize_reset
        );

        output.retain_chunk(vec![b'x'; HISTORY_BYTES + 1], false);
        assert!(output.chunks.is_empty());
        let fallback = output.frame(Some(0));
        assert!(fallback.reset && !fallback.resize_reset);
        assert!(!fallback.data.is_empty());
    }

    #[test]
    fn every_builtin_agent_receives_distinct_terminal_events_without_replaying_them() {
        for agent in crate::agents::BUILTIN_AGENTS {
            let mut output = Output::new(24, 80, Some(agent));
            for _ in 0..2 {
                let cursor = output.sequence;
                let data = b"\x1b]777;notify;Agent;Ready\x07".to_vec();
                output.record(Event::Output {
                    sequence: 0,
                    data: data.clone(),
                });
                output.pending_notice = Some(Instant::now() - Duration::from_secs(1));
                output.flush_notice();
                let frame = output.frame(Some(cursor));
                assert_eq!(frame.data, data, "{agent}");
                let events = frame.agent_events.unwrap();
                assert_eq!(events.len(), 1);
                assert_eq!(events[0].kind, "notice");
                assert_eq!(frame.agent_state.as_deref(), Some("notice"));
                assert!(output.frame(None).agent_events.unwrap().is_empty());
                assert!(output
                    .frame(Some(output.sequence))
                    .agent_events
                    .unwrap()
                    .is_empty());
            }
        }
    }

    #[test]
    fn structured_or_hook_activity_suppresses_duplicate_terminal_notifications() {
        let mut output = Output::new(24, 80, Some("claude"));
        output.record(Event::Output {
            sequence: 0,
            data: vec![7],
        });
        output.activity("done", "hook");
        output.flush_notice();
        assert_eq!(output.activity_events.len(), 1);
        output.structured_activity = true;
        output.record(Event::Output {
            sequence: 0,
            data: vec![7],
        });
        output.flush_notice();
        assert!(output.pending_notice.is_none());
        output.activity("done", "events");
        assert_eq!(output.activity_events.len(), 2);
        assert_ne!(output.activity_events[0].id, output.activity_events[1].id);
    }

    #[test]
    fn old_acknowledgements_cannot_clear_new_completions_and_crashes_still_notify() {
        let mut output = Output::new(24, 80, Some("codex"));
        output.activity("done", "events");
        let old = output.activity_events.back().unwrap().id.clone();
        output.activity("done", "events");
        output.acknowledge_activity(Some(&old));
        assert_eq!(output.agent_state.as_deref(), Some("done"));
        let latest = output.activity_events.back().unwrap().id.clone();
        output.acknowledge_activity(Some(&latest));
        assert_eq!(output.agent_state.as_deref(), Some("idle"));
        output.activity("waiting", "events");
        output.record(Event::Exit { code: Some(1) });
        assert_eq!(output.activity_events.back().unwrap().source, "process");
        assert_eq!(output.activity_events.back().unwrap().kind, "error");
    }

    #[test]
    fn structured_observers_retain_a_delayed_generic_fallback_when_no_precise_event_arrives() {
        let mut output = Output::new(24, 80, Some("codex"));
        output.structured_activity = true;
        output.record(Event::Output {
            sequence: 0,
            data: b"\x1b]9;Ready\x07".to_vec(),
        });
        output.pending_notice = Some(Instant::now() - Duration::from_secs(2));
        output.flush_notice();
        assert_eq!(output.activity_events.back().unwrap().kind, "notice");
    }

    #[test]
    fn delta_frames_preserve_bytes_order_and_exit_metadata() {
        let mut output = Output::new(24, 80, None);
        output.record(Event::Output {
            sequence: 1,
            data: b"already consumed".to_vec(),
        });
        let bytes: Vec<u8> = (0..=255).collect();
        for chunk in bytes.chunks(31) {
            output.record(Event::Output {
                sequence: 0,
                data: chunk.to_vec(),
            });
        }
        output.record(Event::Output {
            sequence: 0,
            data: vec![],
        });
        output.record(Event::Exit { code: Some(7) });

        let frame = output.frame(Some(1));
        assert_eq!(frame.data, bytes);
        assert!(!frame.reset);
        assert!(frame.exited);
        assert_eq!(frame.code, Some(7));
        assert_eq!((frame.rows, frame.cols), (24, 80));
        assert_eq!(frame.sequence, output.sequence);
        assert!(output.frame(Some(frame.sequence)).data.is_empty());
    }

    #[test]
    fn evicted_and_future_cursors_still_request_a_replay_reset() {
        let mut output = Output::new(24, 80, None);
        output.record(Event::Output {
            sequence: 1,
            data: b"old".to_vec(),
        });
        output.record(Event::Output {
            sequence: 2,
            data: vec![b'x'; HISTORY_BYTES],
        });
        assert!(output.frame(Some(0)).reset);
        assert!(output.frame(Some(u64::MAX)).reset);
        let delta = output.frame(Some(1));
        assert!(!delta.reset);
        assert_eq!(delta.data.len(), HISTORY_BYTES);
        assert!(delta.data.iter().all(|byte| *byte == b'x'));
    }

    #[test]
    fn resetting_output_cache_preserves_future_terminal_output() {
        let mut output = Output::new(24, 80, None);
        output.record(Event::Output {
            sequence: 1,
            data: b"before".to_vec(),
        });
        output.reset_parser(24, 80);
        output.record(Event::Output {
            sequence: 2,
            data: b"after".to_vec(),
        });

        let frame = output.frame(Some(1));
        assert_eq!(frame.data, b"after");
        assert!(!frame.exited);
        assert!(frame.error.is_none());
    }

    #[test]
    fn long_log_lines_survive_narrowing_and_reopening() {
        let mut output = Output::new(24, 200, None);
        output.task_log = true;
        let line = format!("Starting {} tail-marker 中文\r\n", "x".repeat(140));
        output.record(Event::Output {
            sequence: 0,
            data: line.as_bytes().to_vec(),
        });
        output.parser.screen_mut().set_size(24, 100);
        output.parser.screen_mut().set_size(24, 200);
        let frame = output.frame(None);
        assert!(String::from_utf8_lossy(&frame.data).contains("tail-marker"));
    }

    #[test]
    fn task_log_replay_preserves_unicode_ansi_and_newlines_across_chunks() {
        let mut output = Output::new(4, 20, None);
        output.task_log = true;
        let source = "\x1b[32m完整日志\x1b[0m\r\nsecond\nthird\r\n";
        for byte in source.as_bytes() {
            output.record(Event::Output {
                sequence: 0,
                data: vec![*byte],
            });
        }
        let expected = "\x1bc\x1b[32m完整日志\x1b[0m\r\nsecond\r\nthird\r\n";
        assert_eq!(output.frame(None).data, expected.as_bytes());
        output.parser.screen_mut().set_size(2, 5);
        assert_eq!(output.frame(None).data, expected.as_bytes());
        assert!(output.frame(Some(output.sequence)).data.is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn background_host_breaks_away_from_the_parent_job() {
        assert_ne!(BACKGROUND_PROCESS_FLAGS & CREATE_BREAKAWAY_FROM_JOB, 0);
    }
}

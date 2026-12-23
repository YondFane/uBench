pub(crate) mod interaction;
pub(super) mod server;
use super::timeline::{Step, Timeline};
use super::{background, codex, events::Events, id, project, runtime::Run, storage, Result};
use crate::git::automation::job_directory;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{sync_channel, RecvTimeoutError, SyncSender},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, Manager};
use utermd_local::BackgroundChild;

const MAX_BYTES: usize = 256 * 1024;
const LIMIT: usize = 8;
const BUSY: &str = "该任务正在运行，请等待完成或先暂停。";

#[derive(Clone, Default)]
pub(crate) struct Jobs(Arc<Mutex<Pool>>);
#[derive(Default)]
struct Pool {
    stopping: bool,
    idle: HashMap<String, server::Parked>,
    reaping: bool,
    running: HashMap<String, Arc<Worker>>,
}
#[derive(Default)]
struct Worker {
    checkout: Option<String>,
    controls: Mutex<Option<SyncSender<interaction::Command>>>,
    requested: AtomicBool,
    cancelled: AtomicBool,
    child: Mutex<Option<BackgroundChild>>,
}
impl Worker {
    fn interrupt(&self) -> Result<()> {
        self.requested.store(true, Ordering::Release);
        #[cfg(unix)]
        {
            let mut slot = self.child.lock().map_err(|e| e.to_string())?;
            if let Some(child) = slot.as_mut() {
                return child.interrupt().map_err(|e| e.to_string());
            }
        }
        // Detached Windows jobs have no console for Ctrl+C. Close the owned job object.
        // Windows 无窗口进程没有控制台可接收 Ctrl+C，关闭所属作业对象。
        self.stop();
        Ok(())
    }
    fn stop(&self) {
        self.cancelled.store(true, Ordering::Release);
        if let Ok(mut slot) = self.child.lock() {
            slot.take();
        }
    }
}

pub(crate) struct Ticket {
    pool: Jobs,
    id: String,
    worker: Arc<Worker>,
}

impl Drop for Ticket {
    fn drop(&mut self) {
        self.worker.stop();
        if let Ok(mut pool) = self.pool.0.lock() {
            pool.running.remove(&self.id);
        }
    }
}

impl Jobs {
    pub(crate) fn reserve(&self, key: &str, checkout: Option<&str>) -> Result<Ticket> {
        id(key)?;
        let mut state = self.0.lock().map_err(|e| e.to_string())?;
        if state.stopping || state.running.len() >= LIMIT {
            return Err("任务队列已满或应用正在退出。".into());
        }
        if state.running.contains_key(key)
            || checkout.is_some()
                && state
                    .running
                    .values()
                    .any(|v| v.checkout.as_deref() == checkout)
        {
            return Err(BUSY.into());
        }
        let worker = Arc::new(Worker {
            checkout: checkout.map(str::to_owned),
            ..Worker::default()
        });
        state.running.insert(key.into(), worker.clone());
        Ok(Ticket {
            pool: self.clone(),
            id: key.into(),
            worker,
        })
    }

    pub(crate) fn shutdown(&self) {
        if let Ok(mut state) = self.0.lock() {
            state.stopping = true;
            state.idle.clear();
            for worker in state.running.values() {
                worker.stop();
            }
        }
    }
    pub(super) fn forget_thread(&self, key: &str) {
        if let Ok(mut state) = self.0.lock() {
            state.idle.remove(key);
        }
    }
    fn task_active(&self, task: &str, run: Option<&str>) -> Result<bool> {
        id(task)?;
        if let Some(key) = run {
            id(key)?;
        }
        // Keep cancelled tickets busy until the worker has finished tearing down.
        // 取消后仍须等到任务清理完毕才能视为已停止。
        let pool = self.0.lock().map_err(|e| e.to_string())?;
        Ok(pool.running.iter().any(|(key, worker)| {
            worker.checkout.as_deref() == Some(task) || Some(key.as_str()) == run
        }))
    }
    pub(super) fn lookup(
        &self,
        task: &str,
        run: Option<&str>,
    ) -> Result<Option<(String, &'static str)>> {
        id(task)?;
        if let Some(key) = run {
            id(key)?;
        }
        let pool = self.0.lock().map_err(|e| e.to_string())?;
        Ok(pool.running.iter().find_map(|(key, worker)| {
            if worker.checkout.as_deref() != Some(task) && Some(key.as_str()) != run {
                return None;
            }
            let state = if worker.requested.load(Ordering::Acquire)
                || worker.cancelled.load(Ordering::Acquire)
            {
                "stopping"
            } else if worker.child.try_lock().is_ok_and(|slot| slot.is_some()) {
                "running"
            } else {
                "starting"
            };
            Some((key.clone(), state))
        }))
    }
    fn stop(&self, key: &str) -> Result<()> {
        let worker = self
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .running
            .get(key)
            .cloned();
        if let Some(worker) = worker {
            if worker.controls.lock().is_ok_and(|v| v.is_some()) {
                worker.requested.store(true, Ordering::Release);
            } else {
                worker.stop()
            }
        }
        Ok(())
    }
}
impl Ticket {
    pub(crate) fn cancelled(&self) -> bool {
        self.worker.cancelled.load(Ordering::Acquire)
    }
    pub(crate) fn launch(
        &self,
        command: &mut Command,
    ) -> Result<(
        std::process::ChildStdin,
        std::process::ChildStdout,
        std::process::ChildStderr,
    )> {
        let mut slot = self.worker.child.lock().map_err(|e| e.to_string())?;
        if self.cancelled() {
            return Err("已取消任务。".into());
        }
        // OpenCode and package runners can prefer inherited directory variables to the OS cwd.
        // OpenCode 和包管理器可能优先读取继承的目录变量，覆盖系统设置的工作目录。
        if let Some(cwd) = command.get_current_dir().map(Path::to_path_buf) {
            command
                .env("PWD", &cwd)
                .env("INIT_CWD", &cwd)
                .env_remove("OLDPWD");
        }
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = BackgroundChild::spawn(command).map_err(|e| e.to_string())?;
        let io = (
            child.take_stdin().ok_or("stdin")?,
            child.take_stdout().ok_or("stdout")?,
            child.take_stderr().ok_or("stderr")?,
        );
        *slot = Some(child);
        Ok(io)
    }
    fn status(&self) -> Result<Option<std::process::ExitStatus>> {
        let mut child = self.worker.child.lock().map_err(|e| e.to_string())?;
        child
            .as_mut()
            .ok_or("已取消任务。")?
            .try_wait()
            .map_err(|e| e.to_string())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Request {
    id: String,
    directory: String,
    task: Option<String>,
    owner: Option<String>,
    #[serde(default)]
    resume: Option<String>,
    timeout_seconds: u64,
    command: Job,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Job {
    Agent {
        agent: String,
        prompt: String,
        codex: Option<codex::Options>,
    },
    Consult {
        agent: String,
        prompt: String,
        codex: Option<codex::Options>,
    },
    Check {
        program: String,
        arguments: Vec<String>,
    },
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Frame {
    pub(crate) elapsed_ms: u64,
    pub(crate) stream: &'static str,
    pub(crate) text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) activity: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) step: Option<Step>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) signal: Option<serde_json::Value>,
}
impl Frame {
    pub(super) fn event(kind: &'static str, elapsed_ms: u64) -> Self {
        Self {
            elapsed_ms,
            stream: "stdout",
            text: String::new(),
            activity: Some(kind),
            step: None,
            signal: None,
        }
    }
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Outcome {
    pub(crate) success: bool,
    code: Option<i32>,
    cancelled: bool,
    pub(crate) timed_out: bool,
    truncated: bool,
    stdout_incomplete: bool,
    elapsed_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    steps: Option<Vec<Step>>,
    pub(crate) stdout: String,
    pub(crate) stderr: String,
}

impl Outcome {
    fn stopped(start: Instant) -> Self {
        Self {
            success: false,
            code: None,
            cancelled: true,
            timed_out: false,
            truncated: false,
            stdout_incomplete: false,
            elapsed_ms: start.elapsed().as_millis() as u64,
            steps: None,
            stdout: String::new(),
            stderr: String::new(),
        }
    }
}

pub(crate) fn safe_command(program: &Path, arguments: &[String]) -> Result<Command> {
    if !program.is_absolute()
        || arguments.len() > 96
        || arguments
            .iter()
            .any(|arg| arg.contains('\0') || arg.len() > 8192)
    {
        return Err("请检查工具路径和参数。".into());
    }
    #[cfg(windows)]
    if program
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("cmd") || ext.eq_ignore_ascii_case("bat"))
        && arguments
            .iter()
            .any(|arg| arg.contains(['\n', '\r', '&', '|', '<', '>', '^', '%', '!', '"']))
    {
        return Err("批处理启动器不支持这些参数，请选择可执行文件。".into());
    }
    let mut command = utermd_local::tool_command(program, arguments).map_err(|e| e.to_string())?;
    command.env("NO_COLOR", "1").env("GIT_TERMINAL_PROMPT", "0");
    for name in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_INDEX_FILE",
        "GIT_COMMON_DIR",
        "GIT_CONFIG_COUNT",
    ] {
        command.env_remove(name);
    }
    Ok(command)
}

fn agent_args(agent: &str, reading: bool) -> &'static [&'static str] {
    match agent {
        "codex" if reading => &["exec", "--skip-git-repo-check", "--sandbox", "read-only"],
        "codex" => &["exec", "--sandbox", "workspace-write"],
        "claude" if reading => &["--print", "--output-format", "text", "--tools", ""],
        "claude" => &[
            "--print",
            "--output-format",
            "text",
            "--permission-mode",
            "acceptEdits",
        ],
        "opencode" => &["run"],
        "gemini" | "qwen" => &["--prompt", ""],
        "kimi" | "grok" => &["--print"],
        "pi" => &["-p"],
        "copilot" => &["--no-color", "--silent"],
        _ => &[],
    }
}

fn agent_command(
    config: &Path,
    agent: &str,
    prompt: &str,
    flags: &[&str],
    options: Option<&codex::Options>,
    json: bool,
    resume: Option<&str>,
) -> Result<Command> {
    if prompt.trim().is_empty() || prompt.len() > 128 * 1024 || prompt.contains('\0') {
        return Err("任务描述为空或超过 128 KiB。".into());
    }
    let (exe, mut args) =
        utermd_local::agents::resolve(config, agent).map_err(|e| e.to_string())?;
    args.extend(flags.iter().map(|s| s.to_string()));
    if agent == "codex" {
        if let Some(options) = options {
            codex::configure(&mut args, options)?;
        }
        if json {
            args.push("--json".into());
        }
        if let Some(thread) = resume {
            args.extend(["resume".into(), id(thread)?.to_owned()]);
        }
        args.push("-".into());
    } else if options.is_some() {
        return Err("请检查任务和 Agent 状态。".into());
    }
    safe_command(&exe, &args)
}

fn verification(program: &str, args: &[String]) -> Result<Command> {
    let first = args.first().map(String::as_str);
    let allowed = match program {
        "npm" | "pnpm" | "yarn" | "bun" => {
            matches!(first, Some("run" | "test" | "check" | "build" | "lint"))
        }
        "cargo" => matches!(first, Some("test" | "check" | "clippy" | "fmt" | "build")),
        "node" => {
            args.iter()
                .all(|s| s == "--test" || s == "--experimental-strip-types" || !s.starts_with('-'))
                && args.iter().any(|s| s == "--test")
        }
        "python" | "python3" => {
            first == Some("-m")
                && args
                    .get(1)
                    .is_some_and(|arg| matches!(arg.as_str(), "pytest" | "unittest" | "compileall"))
        }
        "pytest" => true,
        "mvn" | "gradle" => matches!(
            first,
            Some("test" | "verify" | "check" | "package" | "build")
        ),
        "go" => matches!(first, Some("test" | "vet" | "build")),
        "dotnet" => matches!(first, Some("test" | "build")),
        "git" => args == ["diff", "--check"] || args == ["fsck", "--no-progress"],
        _ => false,
    };
    if !allowed || args.iter().any(|a| a.contains(['\n', '\r'])) {
        return Err("请选择受支持的检查程序和子命令。".into());
    }
    let path = utermd_local::resolve_program(program).map_err(|e| e.to_string())?;
    let mut command = safe_command(&path, args)?;
    command.env("CI", "1");
    Ok(command)
}

struct Output {
    stream: &'static str,
    bytes: Vec<u8>,
    partial: Vec<u8>,
    truncated: bool,
}
impl Output {
    fn new(stream: &'static str) -> Self {
        Self {
            stream,
            bytes: vec![],
            partial: vec![],
            truncated: false,
        }
    }
    fn push(&mut self, bytes: &[u8]) {
        self.bytes.extend_from_slice(bytes);
        self.partial.extend_from_slice(bytes);
        if self.bytes.len() > MAX_BYTES {
            self.bytes.drain(..self.bytes.len() - MAX_BYTES);
            self.truncated = true;
        }
    }
    fn flush(&mut self, elapsed_ms: u64, report: &mut impl FnMut(Frame), last: bool) {
        if self.partial.is_empty() {
            return;
        }
        let count = match std::str::from_utf8(&self.partial) {
            Err(error) if !last && error.error_len().is_none() => error.valid_up_to(),
            _ => self.partial.len(),
        };
        if count > 0 {
            let text = String::from_utf8_lossy(&self.partial[..count]).into_owned();
            self.partial.drain(..count);
            report(Frame {
                elapsed_ms,
                stream: self.stream,
                text,
                activity: None,
                step: None,
                signal: None,
            });
        }
    }
    fn text(self) -> String {
        // Avoid returning a value separated from the credential name by a truncated prefix.
        // 输出截断后，丢弃可能已失去凭据名称的首行残片。
        let start = if self.truncated {
            self.bytes
                .iter()
                .position(|b| *b == b'\n')
                .map_or(self.bytes.len(), |pos| pos + 1)
        } else {
            0
        };
        String::from_utf8_lossy(&self.bytes[start..]).into_owned()
    }
}

type Bytes = (usize, std::io::Result<Vec<u8>>);
fn read(mut stream: impl Read + Send + 'static, index: usize, tx: SyncSender<Bytes>) {
    std::thread::spawn(move || {
        let mut buf = [0; 8192];
        loop {
            match stream.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if tx.send((index, Ok(buf[..n].to_vec()))).is_err() {
                        break;
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) => {
                    let _ = tx.send((index, Err(e)));
                    break;
                }
            }
        }
    });
}

pub(crate) fn execute(
    ticket: &Ticket,
    command: &mut Command,
    input: Vec<u8>,
    timeout: Duration,
    report: impl FnMut(Frame),
) -> Result<Outcome> {
    execute_tracked(ticket, command, input, timeout, None, report)
}

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Plain,
    Codex,
    Development,
    Conversation,
}

fn execute_tracked(
    ticket: &Ticket,
    command: &mut Command,
    input: Vec<u8>,
    timeout: Duration,
    mut tracked: Option<(&mut Run, Mode)>,
    mut report: impl FnMut(Frame),
) -> Result<Outcome> {
    let start = Instant::now();
    // Cancellation can arrive during repository checks, before a process exists.
    // 取消请求可能在检查仓库时送达，此时尚未启动进程。
    let (mut stdin, stdout, stderr) = match ticket.launch(command) {
        Ok(pipes) => pipes,
        Err(_) if ticket.cancelled() => return Ok(Outcome::stopped(start)),
        Err(error) => return Err(error),
    };
    if let Some((record, _)) = &mut tracked {
        let pid = ticket
            .worker
            .child
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
            .map(BackgroundChild::id);
        if let Some(pid) = pid {
            record.started(pid)?;
            report(Frame::event("started", 0));
        }
    }
    let (tx, rx) = sync_channel(16);
    read(stdout, 0, tx.clone());
    read(stderr, 1, tx.clone());
    std::thread::spawn(move || {
        if let Err(err) = stdin.write_all(&input) {
            let _ = tx.send((0, Err(err)));
        }
    });
    let mut events = if matches!(tracked, Some((_, Mode::Conversation))) {
        Events::conversation()
    } else {
        Events::default()
    };
    let mut save_error = None;
    let mut relay = |frame: Frame| {
        if let Some((record, mode)) = &mut tracked {
            if *mode != Mode::Plain && frame.stream == "stdout" {
                events.push(&frame.text, frame.elapsed_ms, &mut report);
                if matches!(mode, Mode::Development | Mode::Conversation) {
                    if let Err(e) = events.persist_thread(record) {
                        save_error = Some(e);
                    }
                }
                return;
            }
        }
        report(frame);
    };
    let mut streams = [Output::new("stdout"), Output::new("stderr")];
    let mut last = Instant::now();
    let mut ended = None;
    let mut exit = None;
    let mut disconnected = false;
    let mut timed_out = false;
    let mut pipe_error = None;
    loop {
        if ticket.cancelled() {
            // Drain the pipes on pause just as on exit. A queued EOF must not invalidate a
            // complete summary, but a writer holding a pipe open still has a bounded wait.
            // 暂停时也等待管道排空，避免把尚未收到结束信号的完整摘要误判为截断。
            // 如仍有进程持有管道，沿用正常退出时的等待上限。
            ended.get_or_insert_with(Instant::now);
        } else if start.elapsed() >= timeout {
            timed_out = true;
            break;
        }
        if disconnected {
            std::thread::sleep(Duration::from_millis(25));
        } else {
            match rx.recv_timeout(Duration::from_millis(25)) {
                Ok((index, Ok(chunk))) => streams[index].push(&chunk),
                Ok((_, Err(error))) => pipe_error = Some(error.to_string()),
                Err(RecvTimeoutError::Disconnected) => disconnected = true,
                Err(RecvTimeoutError::Timeout) => {}
            }
        }
        if last.elapsed() >= Duration::from_millis(100)
            || streams.iter().any(|s| s.partial.len() >= 64 * 1024)
        {
            for stream in &mut streams {
                stream.flush(start.elapsed().as_millis() as u64, &mut relay, false)
            }
            last = Instant::now();
            if ended.is_none() {
                match ticket.status() {
                    Ok(Some(status)) => {
                        exit = Some(status);
                        ended = Some(Instant::now())
                    }
                    Ok(None) => {}
                    Err(_) if ticket.cancelled() => {
                        ended.get_or_insert_with(Instant::now);
                    }
                    Err(e) => return Err(e),
                }
            }
        }
        if ended.is_some_and(|time| disconnected || time.elapsed() > Duration::from_millis(500)) {
            break;
        }
    }
    let elapsed_ms = start.elapsed().as_millis() as u64;
    for stream in &mut streams {
        stream.flush(elapsed_ms, &mut relay, true)
    }
    if let Some(e) = save_error {
        return Err(e);
    }
    events.push("\n", elapsed_ms, &mut report);
    if let Some((record, Mode::Development | Mode::Conversation)) = tracked {
        events.persist_thread(record)?;
    }
    let [out, err] = streams;
    let cancelled = ticket.cancelled() || ticket.worker.requested.load(Ordering::Acquire);
    if let Some(ref error) = pipe_error {
        if !cancelled && !timed_out && exit.is_some_and(|s| s.success()) {
            return Err(error.clone());
        }
    }
    let complete = !events.structured || (events.completed && !events.failed);
    let err_clipped = err.truncated;
    let out_clipped = out.truncated;
    let mut stderr = err.text();
    if !complete && !cancelled && !timed_out {
        stderr.push('\n');
        stderr.push_str(
            events
                .error
                .as_deref()
                .unwrap_or("Codex turn did not complete."),
        );
    }
    let mut stdout = if events.structured
        && events
            .timeline
            .as_ref()
            .is_some_and(|t| !t.ends_with_answer())
    {
        String::new()
    } else if events.structured {
        events.message
    } else {
        out.text()
    };
    let history_clipped = events.timeline.as_ref().is_some_and(|t| t.clipped);
    let clipped = stdout.len() > MAX_BYTES || (!events.structured && out_clipped);
    if stdout.len() > MAX_BYTES {
        stdout.truncate(stdout.floor_char_boundary(MAX_BYTES));
    }
    Ok(Outcome {
        success: complete && !cancelled && !timed_out && exit.is_some_and(|s| s.success()),
        code: exit.and_then(|s| s.code()),
        cancelled,
        timed_out,
        steps: events.timeline.take().map(Timeline::finish),
        truncated: history_clipped
            || clipped
            || err_clipped
            || !disconnected
            || pipe_error.is_some(),
        stdout_incomplete: clipped || !disconnected || pipe_error.is_some(),
        elapsed_ms,
        stdout,
        stderr,
    })
}

fn run(
    config: &Path,
    folder: &Path,
    job: Request,
    ticket: &Ticket,
    report: impl FnMut(Frame),
) -> Result<Outcome> {
    let task = job.task.as_deref().or(job.owner.as_deref());
    let mut record = task
        .map(|key| Run::begin(folder, key, &job.id))
        .transpose()?;
    let scratch = if matches!(job.command, Job::Consult { .. }) {
        if job.task.is_some() {
            return Err("分析任务不接受工作目录。".into());
        }
        Some(tempfile::tempdir().map_err(|err| err.to_string())?)
    } else {
        None
    };
    let cwd: PathBuf = match (&job.task, &scratch) {
        (_, Some(folder)) => folder.path().into(),
        (Some(key), _) => job_directory(folder, &job.directory, key)?,
        _ => project(&job.directory)?,
    };
    let mut mode = Mode::Plain;
    let (mut command, data) = match &job.command {
        Job::Check { program, arguments } => (verification(program, arguments)?, vec![]),
        Job::Agent {
            agent,
            prompt,
            codex,
        } => {
            if job.task.is_none() {
                return Err("开发任务需要独立工作目录。".into());
            }
            if agent == "codex" {
                mode = Mode::Development;
            }
            if job.resume.is_some() && mode != Mode::Development {
                return Err("请检查任务和 Agent 状态。".into());
            }
            let thread = record
                .as_mut()
                .ok_or(BUSY)?
                .developer(&cwd, job.resume.as_deref())?;
            (
                agent_command(
                    config,
                    agent,
                    prompt,
                    agent_args(agent, false),
                    codex.as_ref(),
                    mode != Mode::Plain,
                    thread.as_deref(),
                )?,
                prompt.as_bytes().to_vec(),
            )
        }
        Job::Consult {
            agent,
            prompt,
            codex,
        } => {
            if agent == "codex" && task.is_some() {
                mode = Mode::Codex;
            }
            (
                agent_command(
                    config,
                    agent,
                    prompt,
                    agent_args(agent, true),
                    codex.as_ref(),
                    mode != Mode::Plain,
                    None,
                )?,
                prompt.as_bytes().to_vec(),
            )
        }
    };
    let result = execute_tracked(
        ticket,
        command.current_dir(cwd),
        data,
        Duration::from_secs(job.timeout_seconds.clamp(1, 7200)),
        record.as_mut().map(|record| (record, mode)),
        report,
    );
    ticket.worker.stop();
    if let Some(record) = record.as_mut() {
        record.finished()?;
    }
    result
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum Access {
    Ask,
    Auto,
    Full,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ThreadRequest {
    id: String,
    thread: String,
    directory: String,
    branch: Option<String>,
    resume: Option<String>,
    agent: String,
    prompt: String,
    #[serde(default)]
    images: Vec<String>,
    read_only: bool,
    access: Option<Access>,
    codex: Option<codex::Options>,
    model: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct ThreadResult {
    #[serde(flatten)]
    result: Outcome,
    branch: Option<String>,
    resumable: bool,
    #[serde(rename = "resumeError", skip_serializing_if = "Option::is_none")]
    resume_error: Option<&'static str>,
    changes: crate::git::turn::Changes,
}

fn writer_lock(folder: &Path, cwd: &Path) -> Result<std::fs::File> {
    use sha2::{Digest, Sha256};
    let mut key = cwd.to_str().ok_or("无效的工作区路径。")?.to_string();
    if cfg!(windows) {
        key.make_ascii_lowercase()
    }
    let path = folder.join("writers");
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    let lock = std::fs::File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path.join(format!("{:x}.lock", Sha256::digest(key.as_bytes()))))
        .map_err(|e| e.to_string())?;
    lock.try_lock()
        .map_err(|_| "该目录已有会话正在写入，请稍后重试或选择其他工作目录。".to_owned())?;
    Ok(lock)
}

fn thread_run(
    config: &Path,
    folder: &Path,
    job: ThreadRequest,
    ticket: &Ticket,
    mut report: impl FnMut(Frame),
) -> Result<ThreadResult> {
    server::validate_images(&job)?;
    let cwd = project(&job.directory)?;
    // Ask may approve edits and must share the directory lock and Git baseline.
    // 请我批准模式可以授权编辑，同样需要目录写锁和 Git 基线。
    if job.access.is_some() && (job.read_only || job.agent != "codex") {
        return Err(server::POLICY.into());
    }
    let _lock = (!job.read_only)
        .then(|| writer_lock(folder, &cwd))
        .transpose()?;
    let dir = cwd.to_str().ok_or("无效的工作区路径。")?;
    let branch = crate::git::current_branch(dir)?;
    if job.branch.is_some() && job.branch != branch {
        return Err("工作目录的分支已改变，请在当前分支新建会话。".into());
    }
    if job.read_only && !matches!(job.agent.as_str(), "codex" | "claude") {
        return Err("此 Agent 不支持只读模式。".into());
    }
    let mut record = Run::begin(folder, &job.thread, &job.id)?;
    let codex = job.agent == "codex";
    if !codex && job.resume.is_some() {
        return Err("原会话不可用，请取消恢复选项后新建会话。".into());
    }
    let thread = record.developer(&cwd, job.resume.as_deref())?;
    let mut command = agent_command(
        config,
        &job.agent,
        &job.prompt,
        match (job.agent.as_str(), job.read_only) {
            ("codex", false) if branch.is_none() => &[
                "exec",
                "--skip-git-repo-check",
                "--sandbox",
                "workspace-write",
            ],
            ("claude", true) => &[
                "--print",
                "--output-format",
                "text",
                "--tools",
                "Read,Grep,Glob",
            ],
            _ => agent_args(&job.agent, job.read_only),
        },
        job.codex.as_ref(),
        codex,
        thread.as_deref(),
    )?;
    if let Some(name) = job.model.as_ref().filter(|s| !s.is_empty()) {
        if !matches!(job.agent.as_str(), "claude" | "opencode" | "gemini" | "pi")
            || !codex::valid_model(name)
        {
            return Err("请检查模型名称。".into());
        }
        command.arg("--model").arg(name);
    }
    let track = !job.read_only && branch.is_some();
    let base = if track {
        crate::git::turn::Baseline::capture(dir)
    } else {
        None
    };
    let began = Instant::now();
    let result = (|| {
        if codex {
            if let Some(outcome) = server::run(
                config,
                &cwd,
                &job,
                thread.as_deref(),
                ticket,
                &mut record,
                &mut report,
            )? {
                return Ok(outcome);
            }
            if !job.images.is_empty() {
                return Err("发送图片需要支持图片输入的 Codex App Server，本轮未发送。".into());
            }
            if job.access.is_some() {
                return Err(server::POLICY.into());
            }
        }
        execute_tracked(
            ticket,
            command.current_dir(&cwd),
            job.prompt.into_bytes(),
            Duration::from_secs(7200),
            Some((
                &mut record,
                if codex {
                    Mode::Conversation
                } else {
                    Mode::Plain
                },
            )),
            report,
        )
    })();
    // Capture user cancellation before cleanup marks every worker cancelled.
    // 清理操作会将所有进程标为已取消，因此先记录用户是否主动停止。
    let stopped = ticket.cancelled() || ticket.worker.requested.load(Ordering::Acquire);
    ticket.worker.stop();
    record.finished()?;
    // The session record now uses this run's key even if the writer refused the resume.
    // 即使写入占用阻止了恢复，会话记录也已使用本轮的恢复标识。
    let resume_error = match result.as_ref().err().map(String::as_str) {
        Some(server::WRITER_BUSY) => Some("busy"),
        Some(server::RESUME_INTERRUPTED) => Some("interrupted"),
        Some(server::POLICY) => Some("policy"),
        _ => None,
    };
    if !stopped && thread.is_some() && resume_error.is_some() {
        return Ok(ThreadResult {
            result: Outcome {
                cancelled: false,
                ..Outcome::stopped(began)
            },
            branch,
            resumable: record.resumable(),
            resume_error,
            changes: Default::default(),
        });
    }
    let result = match result {
        Err(_) if stopped => Outcome::stopped(began),
        other => other?,
    };
    let resumable = codex
        && record.resumable()
        && (result.success || result.cancelled || result.timed_out || result.steps.is_some());
    let changes = base.and_then(|b| b.finish(dir)).unwrap_or_else(|| {
        let mut empty = crate::git::turn::Changes::default();
        empty.partial = track;
        empty
    });
    Ok(ThreadResult {
        result,
        branch,
        resumable,
        resume_error: None,
        changes,
    })
}

#[tauri::command]
pub(crate) async fn workbench_thread_check(
    app: tauri::AppHandle,
    state: tauri::State<'_, Jobs>,
    thread: String,
    run: String,
    directory: String,
) -> Result<Option<server::recovery::CheckedResult>> {
    id(&thread)?;
    let ticket = state.reserve(&run, Some(&thread))?;
    let config = app.path().app_data_dir().map_err(|e| e.to_string())?;
    background(move || {
        let cwd = project(&directory)?;
        let record = Run::acquire(&storage(&app)?.join("threads"), &thread)?;
        let Some((native, turn)) = record.original(&run, &cwd) else {
            return Ok(None);
        };
        server::recovery::check(&config, &cwd, &ticket, native, turn)
    })
    .await
}

#[tauri::command]
pub(crate) async fn workbench_thread_run(
    app: tauri::AppHandle,
    state: tauri::State<'_, Jobs>,
    job: ThreadRequest,
    output: Channel<Frame>,
) -> Result<ThreadResult> {
    id(&job.thread)?;
    let ticket = state.reserve(&job.id, Some(&job.thread))?;
    let config = app.path().app_data_dir().map_err(|e| e.to_string())?;
    background(move || {
        thread_run(
            &config,
            &storage(&app)?.join("threads"),
            job,
            &ticket,
            |frame| {
                let _ = output.send(frame);
            },
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn workbench_run(
    app: tauri::AppHandle,
    state: tauri::State<'_, Jobs>,
    job: Request,
    output: Channel<Frame>,
) -> Result<Outcome> {
    // Associate planning and review with their task without granting access to its checkout.
    // 将计划和审查关联到所属任务，仍在临时目录运行。
    let ticket = state.reserve(&job.id, job.task.as_deref().or(job.owner.as_deref()))?;
    let config = app.path().app_data_dir().map_err(|e| e.to_string())?;
    background(move || {
        run(&config, &storage(&app)?, job, &ticket, |frame| {
            let _ = output.send(frame);
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn workbench_interrupt(
    state: tauri::State<'_, Jobs>,
    task: String,
    run: String,
) -> Result<()> {
    id(&task)?;
    id(&run)?;
    let worker = state
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .running
        .get(&run)
        .filter(|worker| worker.checkout.as_deref() == Some(&task))
        .cloned();
    if let Some(worker) = worker {
        background(move || worker.interrupt()).await?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn workbench_task_active(
    app: tauri::AppHandle,
    state: tauri::State<'_, Jobs>,
    task: String,
    run: Option<String>,
) -> Result<bool> {
    let jobs = state.inner().clone();
    background(move || {
        if jobs.task_active(&task, run.as_deref())? {
            return Ok(true);
        }
        super::runtime::ensure_idle(&storage(&app)?, &task)?;
        Ok(false)
    })
    .await
}

#[tauri::command]
pub(crate) async fn workbench_cancel(state: tauri::State<'_, Jobs>, id: String) -> Result<()> {
    let jobs = state.inner().clone();
    background(move || jobs.stop(&id)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn unique() -> String {
        uuid::Uuid::new_v4().to_string()
    }
    #[test]
    fn thread_writers_lock_only_their_directory_and_release_on_drop() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let lock = writer_lock(root, root).unwrap();
        assert!(writer_lock(root, root).is_err());
        assert!(writer_lock(root, &root.join("other")).is_ok());
        drop(lock);
        assert!(writer_lock(root, root).is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn thread_writes_in_place_and_refuses_a_changed_branch() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let path = root.join("project with spaces");
        std::fs::create_dir(&path).unwrap();
        let directory = path.to_str().unwrap();
        crate::git::run(directory, &["init", "-b", "release"]).unwrap();
        let agent = utermd_local::resolve_program("tee").unwrap();
        let json = serde_json::json!([{"name":"QA","id":"writer","program":agent,"arguments":["answer.txt"]}]);
        std::fs::write(root.join("agents.json"), serde_json::to_vec(&json).unwrap()).unwrap();
        let jobs = Jobs::default();
        let folder = root.join("threads");
        let thread = unique();
        let send = |branch: &str, prompt: &str| {
            let job = ThreadRequest {
                id: unique(),
                thread: thread.clone(),
                directory: directory.into(),
                branch: Some(branch.into()),
                resume: None,
                agent: "writer".into(),
                prompt: prompt.into(),
                images: vec![],
                read_only: false,
                access: None,
                codex: None,
                model: None,
            };
            let ticket = jobs.reserve(&job.id, Some(&thread)).unwrap();
            thread_run(root, &folder, job, &ticket, |_| {})
        };
        let answer = send("release", "hello\n").unwrap();
        assert!(answer.result.success);
        assert_eq!(
            serde_json::to_value(answer.changes).unwrap()["files"][0]["path"],
            "answer.txt"
        );
        assert!(send("main", "wrong").is_err());
        assert_eq!(
            std::fs::read_to_string(path.join("answer.txt")).unwrap(),
            "hello\n"
        );
        assert_eq!(
            crate::git::current_branch(directory).unwrap().as_deref(),
            Some("release")
        );
        assert!(crate::git::run(directory, &["rev-parse", "--verify", "HEAD"]).is_err());
        assert!(crate::git::run(directory, &["ls-files"])
            .unwrap()
            .is_empty());
    }
    #[test]
    fn task_activity_tracks_checkout_and_temporary_runs_until_release() {
        let jobs = Jobs::default();
        let task = unique();
        let key = unique();
        let other = unique();
        let ticket = jobs.reserve(&key, Some(&task)).unwrap();
        jobs.stop(&key).unwrap();
        assert!(jobs.task_active(&task, None).unwrap());
        assert!(!jobs.task_active(&other, None).unwrap());
        drop(ticket);
        assert!(!jobs.task_active(&task, Some(&key)).unwrap());
        let _consult = jobs.reserve(&key, None).unwrap();
        assert!(jobs.task_active(&task, Some(&key)).unwrap());
        assert!(!jobs.task_active(&task, None).unwrap());
        assert!(jobs.task_active("invalid", None).is_err());
        assert!(jobs.task_active(&task, Some("invalid")).is_err());
    }
    #[test]
    fn cancellation_before_spawn_returns_a_stopped_outcome() {
        let jobs = Jobs::default();
        let key = unique();
        let ticket = jobs.reserve(&key, Some("one")).unwrap();
        jobs.stop(&key).unwrap();
        let result = execute(
            &ticket,
            &mut Command::new("missing-qa-command"),
            Vec::new(),
            Duration::from_secs(2),
            |_| panic!("unexpected output"),
        )
        .unwrap();
        assert!(result.cancelled && !result.timed_out && !result.success);
        assert_eq!(result.code, None);
    }
    #[cfg(unix)]
    #[test]
    fn stopping_codex_during_setup_keeps_the_previous_session_resumable() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let folder = root.join("threads");
        let key = unique();
        let thread = unique();
        let previous = unique();
        let native = unique();
        let program = utermd_local::resolve_program("tee").unwrap();
        let agents =
            serde_json::json!([{"name":"QA","id":"codex","program":program,"arguments":[]}]);
        std::fs::write(root.join("agents.json"), agents.to_string()).unwrap();
        {
            let mut first = Run::begin(&folder, &thread, &previous).unwrap();
            first.developer(root, None).unwrap();
            first.remember(&native).unwrap();
            first.finished().unwrap();
        }
        let jobs = Jobs::default();
        let ticket = jobs.reserve(&key, Some(&thread)).unwrap();
        jobs.stop(&key).unwrap();
        let job = ThreadRequest {
            id: key.clone(),
            thread: thread.clone(),
            directory: root.to_str().unwrap().into(),
            branch: None,
            resume: Some(previous),
            agent: "codex".into(),
            prompt: "skip".into(),
            images: vec![],
            read_only: true,
            access: None,
            codex: None,
            model: None,
        };
        let out = thread_run(root, &folder, job, &ticket, |_| panic!("unexpected output")).unwrap();
        assert!(out.result.cancelled && out.resumable);
        let mut next = Run::begin(&folder, &thread, &unique()).unwrap();
        assert_eq!(next.developer(root, Some(&key)).unwrap(), Some(native));
    }

    #[test]
    fn only_one_writer_is_allowed_and_cancellation_does_not_spread() {
        let pool = Jobs::default();
        let key = unique();
        let one = pool.reserve(&key, Some("task")).unwrap();
        let other = pool.reserve(&unique(), Some("second")).unwrap();
        assert!(pool.reserve(&unique(), Some("task")).is_err());
        assert!(pool.reserve(&key, None).is_err());
        pool.stop(&key).unwrap();
        assert!(one.cancelled() && !other.cancelled());
        drop(one);
        assert!(pool.reserve(&unique(), Some("task")).is_ok());
        pool.shutdown();
        assert!(other.cancelled() && pool.reserve(&unique(), None).is_err());
    }
    #[test]
    fn verify_only_accepts_known_check_commands() {
        for (tool, arguments) in [
            ("bash", vec!["-c", "true"]),
            ("git", vec!["push"]),
            ("node", vec!["--test", "--eval"]),
            ("python", vec!["-c"]),
            ("npm", vec!["install"]),
            ("pnpm", vec!["run", "test\nx"]),
        ] {
            assert!(verification(
                tool,
                &arguments.into_iter().map(String::from).collect::<Vec<_>>()
            )
            .is_err());
        }
        assert!(verification("git", &["diff".into(), "--check".into()]).is_ok());
    }
    #[test]
    fn streams_reassemble_unicode_frames_and_keep_a_bounded_tail() {
        let mut output = Output::new("stdout");
        let mut result = String::new();
        let mut collect = |event: Frame| result.push_str(&event.text);
        for byte in "工作区/a.ts 🔧".as_bytes().chunks(2) {
            output.push(byte);
            output.flush(12, &mut collect, false);
        }
        output.flush(23, &mut collect, true);
        assert_eq!(result, "工作区/a.ts 🔧");
        output.push(&vec![b'a'; MAX_BYTES + 350]);
        assert!(output.truncated);
        assert_eq!(output.bytes.len(), MAX_BYTES);
        output.push(b"private-tail\nvisible");
        assert_eq!(output.text(), "visible");
    }
    #[test]
    fn child_uses_the_task_checkout_even_with_stale_parent_pwd() {
        const FLAG: &str = "UBENCH_TEST_CWD_CHILD";
        if let Some(expected) = std::env::var_os(FLAG) {
            let actual = std::env::current_dir().unwrap().canonicalize().unwrap();
            assert_eq!(actual, Path::new(&expected).canonicalize().unwrap());
            assert_eq!(std::env::var_os("PWD").as_ref(), Some(&expected));
            assert_eq!(std::env::var_os("INIT_CWD").as_ref(), Some(&expected));
            assert!(std::env::var_os("OLDPWD").is_none());
            return;
        }
        let temp = tempfile::tempdir().unwrap();
        let checkout = temp.path().join("work tree 示例");
        std::fs::create_dir(&checkout).unwrap();
        let ticket = Jobs::default().reserve(&unique(), None).unwrap();
        let result=execute(&ticket,Command::new(std::env::current_exe().unwrap())
            .args(["--exact","workbench::jobs::tests::child_uses_the_task_checkout_even_with_stale_parent_pwd"])
            .current_dir(&checkout).env(FLAG,&checkout)
            .env("PWD",temp.path()).env("INIT_CWD",temp.path()).env("OLDPWD",temp.path()),
            vec![],Duration::from_secs(20),|_|{}).unwrap();
        assert!(
            result.success && result.stdout.contains("1 passed"),
            "{} {}",
            result.stdout,
            result.stderr
        );
    }
    #[test]
    fn pausing_drains_complete_output_before_resuming() {
        const FLAG: &str = "UBENCH_TEST_PAUSED_OUTPUT";
        if std::env::var_os(FLAG).is_some() {
            println!("READY_FOR_PAUSE");
            std::thread::sleep(Duration::from_secs(15));
            return;
        }
        let pool = Jobs::default();
        let key = unique();
        let ticket = pool.reserve(&key, Some("task")).unwrap();
        let mut output = String::new();
        let result = execute(
            &ticket,
            Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "workbench::jobs::tests::pausing_drains_complete_output_before_resuming",
                    "--nocapture",
                ])
                .env(FLAG, "1"),
            vec![],
            Duration::from_secs(10),
            |frame| {
                output.push_str(&frame.text);
                if output.contains("READY_FOR_PAUSE") {
                    pool.stop(&key).unwrap();
                }
            },
        )
        .unwrap();
        assert!(result.cancelled && !result.truncated && result.stdout.contains("READY_FOR_PAUSE"));
    }
    #[test]
    fn real_process_exit_success_and_failure() {
        let pool = Jobs::default();
        let ticket = pool.reserve(&unique(), None).unwrap();
        let mut frames = vec![];
        let result = execute(
            &ticket,
            Command::new("git").arg("--version"),
            vec![],
            Duration::from_secs(5),
            |v| frames.push(v),
        )
        .unwrap();
        assert!(result.success && result.stdout.starts_with("git version") && !frames.is_empty());
        let result = execute(
            &ticket,
            Command::new("git").arg("--no-such-option"),
            vec![],
            Duration::from_secs(5),
            |_| {},
        )
        .unwrap();
        assert!(!result.success && !result.stderr.is_empty());
    }
    #[cfg(unix)]
    #[test]
    fn cancellation_and_deadline_reap_background_commands() {
        let pool = Jobs::default();
        let key = unique();
        let hit = pool.reserve(&key, None).unwrap();
        let mut command = Command::new("sleep");
        command.arg("30");
        let result = execute(
            &hit,
            &mut command,
            vec![],
            Duration::from_millis(110),
            |_| {},
        )
        .unwrap();
        assert!(result.timed_out && !result.success);
        drop(hit);
        let hit = pool.reserve(&key, None).unwrap();
        let handle = std::thread::spawn(move || {
            execute(&hit, &mut command, vec![], Duration::from_secs(5), |_| {})
        });
        std::thread::sleep(Duration::from_millis(150));
        pool.stop(&key).unwrap();
        let result = handle.join().unwrap().unwrap();
        assert!(result.cancelled && !result.success && result.elapsed_ms < 4000);
    }
    #[cfg(unix)]
    #[test]
    fn custom_agent_in_a_temporary_directory_gets_the_prompt_as_data() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let agent = utermd_local::resolve_program("cat").unwrap();
        let json = serde_json::json!([{"name":"QA","id":"reader","program":agent,"arguments":[]}]);
        std::fs::write(root.join("agents.json"), serde_json::to_vec(&json).unwrap()).unwrap();
        let input = "review non-ASCII: 订单\n$(git status)\n";
        let job = Request {
            id: unique(),
            directory: root.display().to_string(),
            task: None,
            owner: None,
            resume: None,
            timeout_seconds: 5,
            command: Job::Consult {
                agent: "reader".into(),
                codex: None,
                prompt: input.into(),
            },
        };
        let ticket = Jobs::default().reserve(&job.id, None).unwrap();
        let result = run(root, root, job, &ticket, |_| {}).unwrap();
        assert!(result.success);
        assert_eq!(result.stdout, input);
    }
}

mod http;

use super::{
    background,
    jobs::{safe_command, Jobs, Ticket},
    Result,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    sync::mpsc::{sync_channel, Receiver, RecvTimeoutError},
    time::{Duration, Instant},
};

const LIMIT: usize = 1024 * 1024;
const OVERSIZED: &str = "MCP 响应超过 2 MiB，已取消。";
const BAD: &str = "MCP 服务返回了无效的 JSON-RPC 消息。";
const BLOCKED: &str = "当前权限不允许调用该工具。";
const CLOSED: &str = "MCP 服务已关闭。请检查程序和启动参数。";
const TIMEOUT: &str = "MCP 服务响应超时。";

#[derive(Deserialize, Serialize)]
#[serde(untagged, deny_unknown_fields)]
pub(crate) enum Server {
    Stdio {
        program: String,
        arguments: Vec<String>,
    },
    Http {
        endpoint: String,
    },
}

#[derive(Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Policy {
    ReadOnly,
    Ask,
    Deny,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum Action {
    Discover,
    Call {
        tool: String,
        arguments: Value,
        signature: String,
        policy: Policy,
        confirmed: bool,
    },
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Tool {
    name: String,
    description: String,
    read_only: bool,
    input_schema: Value,
    signature: String,
}

#[derive(Serialize, Debug)]
pub(crate) struct Response {
    server: String,
    version: String,
    tools: Vec<Tool>,
    result: Option<Value>,
}

fn parse_tool(server: &Server, tool: &Value) -> Result<Tool> {
    let name = tool["name"]
        .as_str()
        .filter(|n| !n.is_empty() && n.len() <= 128 && !n.contains(char::is_control))
        .ok_or(BAD)?;
    let annotations = &tool["annotations"];
    let read_only = annotations["readOnlyHint"] == true && annotations["destructiveHint"] != true;
    if !tool["inputSchema"].is_object() {
        return Err(BAD.into());
    }
    let bytes = serde_json::to_vec(&(server, tool)).map_err(|e| e.to_string())?;
    Ok(Tool {
        name: name.into(),
        description: tool["description"]
            .as_str()
            .unwrap_or("")
            .chars()
            .take(1600)
            .collect(),
        input_schema: tool["inputSchema"].clone(),
        read_only,
        signature: format!("{:x}", Sha256::digest(bytes)),
    })
}

fn verify(action: &Action, tools: &[Tool]) -> Result<()> {
    if let Action::Call {
        tool,
        policy,
        arguments,
        confirmed,
        signature,
    } = action
    {
        let found = tools
            .iter()
            .find(|m| m.name == *tool && m.signature == *signature)
            .ok_or("工具定义已改变，请重新连接后核对参数。")?;
        if *policy == Policy::Deny || !confirmed || *policy == Policy::ReadOnly && !found.read_only
        {
            return Err(BLOCKED.into());
        }
        if !arguments.is_object() || arguments.to_string().len() > 64 * 1024 {
            return Err("工具参数必须是 64 KiB 以内的 JSON 对象。".into());
        }
    }
    Ok(())
}

struct Client<'a> {
    ticket: &'a Ticket,
    deadline: Instant,
    input: std::sync::mpsc::SyncSender<Vec<u8>>,
    incoming: Receiver<Result<String>>,
    received: usize,
}

impl<'a> Client<'a> {
    fn start(ticket: &'a Ticket, command: &mut std::process::Command) -> Result<Self> {
        let (mut input, output, mut errors) = ticket.launch(command)?;
        let (tx, rx) = sync_channel(8);
        let (writer, queue) = sync_channel::<Vec<u8>>(16);
        // A blocked server must not keep the IO thread or a pending approval alive indefinitely.
        // 服务阻塞时，不让 IO 线程和待确认请求无限等待。
        std::thread::spawn(move || {
            for message in queue {
                if input
                    .write_all(&message)
                    .and_then(|_| input.flush())
                    .is_err()
                {
                    break;
                }
            }
        });
        std::thread::spawn(move || {
            let _ = std::io::copy(&mut errors, &mut std::io::sink());
        });
        std::thread::spawn(move || {
            let mut reader = BufReader::new(output);
            loop {
                let mut line = String::new();
                match reader.by_ref().take(LIMIT as u64 + 1).read_line(&mut line) {
                    Ok(0) => break,
                    Ok(count) if count <= LIMIT => {
                        if tx.send(Ok(line)).is_err() {
                            break;
                        }
                    }
                    _ => {
                        let _ = tx.send(Err(BAD.into()));
                        break;
                    }
                }
            }
        });
        Ok(Self {
            ticket,
            deadline: Instant::now() + Duration::from_secs(45),
            input: writer,
            incoming: rx,
            received: 0,
        })
    }
    fn send(&self, message: Value) -> Result<()> {
        let mut line = serde_json::to_vec(&message).map_err(|e| e.to_string())?;
        line.push(b'\n');
        self.input.try_send(line).map_err(|_| CLOSED.into())
    }
}

impl Transport for Client<'_> {
    fn initialized(&mut self, _: &str) -> Result<()> {
        self.send(json!({"jsonrpc":"2.0","method":"notifications/initialized"}))
    }
    fn request(&mut self, id: u32, method: &str, params: Value) -> Result<Value> {
        self.send(json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}))?;
        loop {
            if self.ticket.cancelled() {
                return Err("已取消任务。".into());
            }
            if Instant::now() >= self.deadline {
                return Err(TIMEOUT.into());
            }
            let line = match self.incoming.recv_timeout(Duration::from_millis(80)) {
                Ok(line) => line?,
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => return Err(CLOSED.into()),
            };
            self.received += line.len();
            if self.received > 2 * LIMIT {
                return Err(OVERSIZED.into());
            }
            if line.trim().is_empty() {
                continue;
            }
            let message: Value = serde_json::from_str(&line).map_err(|_| BAD)?;
            match response(message, id)? {
                Incoming::Reply(value) => return Ok(value),
                Incoming::Request(value) => self.send(value)?,
                Incoming::Notification => {}
            }
        }
    }
}

enum Incoming {
    Reply(Value),
    Request(Value),
    Notification,
}

fn response(message: Value, id: u32) -> Result<Incoming> {
    if message["jsonrpc"] != "2.0" {
        return Err(BAD.into());
    }
    if let Some(method) = message["method"].as_str() {
        if let Some(rid) = message.get("id") {
            if !rid.is_string() && !rid.is_number() {
                return Err(BAD.into());
            }
            let reply = if method == "ping" {
                json!({"jsonrpc":"2.0","id":rid,"result":{}})
            } else {
                json!({"jsonrpc":"2.0","id":rid,"error":{"code":-32601,"message":"Unsupported client method"}})
            };
            return Ok(Incoming::Request(reply));
        }
        return Ok(Incoming::Notification);
    }
    if message["id"] != id {
        return Err(BAD.into());
    }
    if let Some(err) = message.get("error") {
        return Err(err["message"]
            .as_str()
            .unwrap_or(BAD)
            .chars()
            .take(1000)
            .collect());
    }
    message
        .get("result")
        .filter(|value| value.is_object())
        .cloned()
        .map(Incoming::Reply)
        .ok_or_else(|| BAD.into())
}

trait Transport {
    fn request(&mut self, id: u32, method: &str, params: Value) -> Result<Value>;
    fn initialized(&mut self, version: &str) -> Result<()>;
}

fn exchange(ticket: &Ticket, server: &Server, action: Action) -> Result<Response> {
    if matches!(
        action,
        Action::Call {
            policy: Policy::Deny,
            ..
        } | Action::Call {
            confirmed: false,
            ..
        }
    ) {
        return Err(BLOCKED.into());
    }
    if ticket.cancelled() {
        return Err("已取消任务。".into());
    }
    match server {
        Server::Http { endpoint } => {
            let mut client = http::Http::new(ticket, endpoint)?;
            let result = negotiate(&mut client, server, action);
            client.close();
            result
        }
        Server::Stdio { program, arguments } => {
            if !Path::new(program).is_absolute() || arguments.len() > 32 {
                return Err("MCP 程序须使用绝对路径，最多 32 个参数。".into());
            }
            let program = utermd_local::resolve_program(program).map_err(|err| err.to_string())?;
            let mut command = safe_command(&program, arguments)?;
            let scratch = tempfile::tempdir().map_err(|e| e.to_string())?;
            let mut client = Client::start(ticket, command.current_dir(scratch.path()))?;
            negotiate(&mut client, server, action)
        }
    }
}

fn negotiate(client: &mut impl Transport, server: &Server, action: Action) -> Result<Response> {
    let init=client.request(1,"initialize",json!({"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"uBench","version":env!("CARGO_PKG_VERSION")}}))?;
    if !matches!(
        init["protocolVersion"].as_str(),
        Some("2024-11-05" | "2025-03-26" | "2025-06-18" | "2025-11-25")
    ) || !init["capabilities"]["tools"].is_object()
    {
        return Err("MCP 服务不支持工具调用或协商的协议版本。".into());
    }
    client.initialized(init["protocolVersion"].as_str().ok_or(BAD)?)?;
    let mut params = json!({});
    let mut tools = vec![];
    let mut req = 2;
    loop {
        let list = client.request(req, "tools/list", params)?;
        for entry in list["tools"].as_array().ok_or(BAD)? {
            let tool = parse_tool(server, entry)?;
            if tools.len() >= 128 || tools.iter().any(|t: &Tool| t.name == tool.name) {
                return Err("工具列表超过 128 项或包含重名工具。".into());
            }
            tools.push(tool);
        }
        req += 1;
        let Some(cursor) = list["nextCursor"].as_str() else {
            break;
        };
        if req > 18 {
            return Err(BAD.into());
        }
        params = json!({"cursor":cursor});
    }
    verify(&action, &tools)?;
    let result = match action {
        Action::Discover => None,
        Action::Call {
            tool, arguments, ..
        } => Some(client.request(
            req,
            "tools/call",
            json!({"name":tool,"arguments":arguments}),
        )?),
    };
    Ok(Response {
        server: init["serverInfo"]["name"].as_str().unwrap_or("MCP").into(),
        version: init["serverInfo"]["version"].as_str().unwrap_or("").into(),
        tools,
        result,
    })
}

#[tauri::command]
pub(crate) async fn workbench_mcp(
    state: tauri::State<'_, Jobs>,
    id: String,
    server: Server,
    action: Action,
) -> Result<Response> {
    let ticket = state.reserve(&id, None)?;
    background(move || exchange(&ticket, &server, action)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Server {
        Server::Stdio {
            program: "/invalid/example".into(),
            arguments: vec![],
        }
    }
    fn operation(signature: &str, policy: Policy, confirmed: bool) -> Action {
        Action::Call {
            tool: "hello".into(),
            arguments: json!({"test":"hi"}),
            signature: signature.into(),
            policy,
            confirmed,
        }
    }
    #[test]
    fn no_implicit_permission_and_definition_changes_require_a_new_decision() {
        let tools = vec![parse_tool(
            &sample(),
            &json!({"name":"hello","inputSchema":{"type":"object"}}),
        )
        .unwrap()];
        let sig = &tools[0].signature;
        assert!(verify(&operation(sig, Policy::ReadOnly, true), &tools).is_err());
        assert!(verify(&operation(sig, Policy::Ask, false), &tools).is_err());
        assert!(verify(&operation(sig, Policy::Deny, true), &tools).is_err());
        assert!(verify(&operation(sig, Policy::Ask, true), &tools).is_ok());
        assert!(verify(&operation("outdated", Policy::Ask, true), &tools).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn stdio_negotiates_lists_pages_checks_a_signature_and_calls_once() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("mcp test.py");
        std::fs::write(&file,r#"import sys,json
for line in sys.stdin:
 r=json.loads(line)
 m=r.get('method')
 if m=='notifications/initialized': continue
 if m=='initialize': a={'protocolVersion':'2025-06-18','capabilities':{'tools':{}},'serverInfo':{'name':'QA','version':'1'}}
 elif m=='tools/list':
  if not r['params']:
   print(json.dumps({'jsonrpc':'2.0','method':'notifications/message','params':{}}),flush=True)
   a={'tools':[], 'nextCursor':'two'}
  else:
   assert r['params']['cursor']=='two'
   a={'tools':[{'name':'hello','inputSchema':{'type':'object'},'annotations':{'readOnlyHint':True}}]}
 elif m=='tools/call':
  assert r['params']['name']=='hello'
  a={'content':[{'type':'text','text':r['params']['arguments']['test']}]}
 else: sys.exit(2)
 print(json.dumps({'jsonrpc':'2.0','id':r['id'],'result':a}),flush=True)
"#).unwrap();
        let server = Server::Stdio {
            program: utermd_local::resolve_program("python3")
                .unwrap()
                .display()
                .to_string(),
            arguments: vec![file.display().to_string()],
        };
        let request = |action| {
            exchange(
                &Jobs::default()
                    .reserve(&uuid::Uuid::new_v4().to_string(), None)
                    .unwrap(),
                &server,
                action,
            )
        };
        let list = request(Action::Discover).unwrap();
        assert_eq!(list.tools.len(), 1);
        let sig = &list.tools[0].signature;
        assert!(list.tools[0].read_only);
        assert!(request(operation(sig, Policy::Deny, true)).is_err());
        assert!(request(operation(sig, Policy::ReadOnly, false)).is_err());
        let called = request(operation(sig, Policy::ReadOnly, true)).unwrap();
        assert_eq!(called.result.unwrap()["content"][0]["text"], "hi");
    }
}

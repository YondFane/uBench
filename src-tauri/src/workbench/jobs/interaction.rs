use super::*;
use serde_json::{json, Value};
use std::sync::mpsc::{channel, Sender};

const ENDED: &str = "本轮已结束或不支持此操作。";
const INVALID: &str = "请检查本轮的提问和回答。";

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Action {
    Steer {
        text: String,
    },
    Reply {
        token: u64,
        allow: bool,
        answers: Vec<String>,
    },
}
pub(super) struct Command {
    pub action: Action,
    pub ack: Sender<Result<()>>,
}

#[tauri::command]
pub(crate) async fn workbench_thread_control(
    state: tauri::State<'_, Jobs>,
    id: String,
    action: Action,
) -> Result<()> {
    let worker = state
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .running
        .get(&id)
        .cloned()
        .ok_or(ENDED)?;
    let (ack, rx) = channel();
    worker
        .controls
        .lock()
        .map_err(|e| e.to_string())?
        .as_ref()
        .ok_or(ENDED)?
        .try_send(Command { action, ack })
        .map_err(|_| ENDED)?;
    background(move || {
        rx.recv_timeout(Duration::from_secs(18))
            .map_err(|_| "未确认本次操作，请检查执行记录后再试。".to_owned())?
    })
    .await
}

fn signal(data: Value, ms: u64, report: &mut impl FnMut(Frame)) {
    let mut f = Frame::event("turn", ms);
    f.signal = Some(data);
    report(f);
}
pub(super) fn ready(model: &str, reused: bool, ms: u64, report: &mut impl FnMut(Frame)) {
    signal(
        json!({"kind":"live","model":model,"reused":reused}),
        ms,
        report,
    );
}
pub(super) fn recovering(ms: u64, report: &mut impl FnMut(Frame)) {
    signal(json!({"kind":"recovering"}), ms, report);
}

struct Prompt {
    id: Value,
    method: String,
    params: Value,
}
impl Prompt {
    fn response(&self, allow: bool, answers: &[String]) -> Result<Value> {
        let p = &self.params;
        let result = match self.method.as_str() {
            "item/commandExecution/requestApproval" | "item/fileChange/requestApproval" => {
                json!({"decision":if allow {"accept"}else{"decline"}})
            }
            "item/permissions/requestApproval" => {
                json!({"permissions":if allow {p["permissions"].clone()} else {json!({})},"scope":"turn"})
            }
            "item/tool/requestUserInput" => {
                let mut results = serde_json::Map::new();
                if allow {
                    let q = p["questions"].as_array().ok_or(INVALID)?;
                    if answers.len() != q.len() {
                        return Err(INVALID.into());
                    }
                    for (row, text) in q.iter().zip(answers) {
                        if text.trim().is_empty() || text.len() > 4096 {
                            return Err(INVALID.into());
                        }
                        results.insert(
                            row["id"].as_str().ok_or(INVALID)?.into(),
                            json!({"answers":[text]}),
                        );
                    }
                }
                json!({"answers":results})
            }
            _ => {
                return Ok(
                    json!({"id":self.id,"error":{"code":-32601,"message":"Unsupported request"}}),
                )
            }
        };
        Ok(json!({"id":self.id,"result":result}))
    }
}

#[derive(Default)]
pub(super) struct Controls {
    seq: u64,
    pending: HashMap<u64, Prompt>,
    steering: Option<(u64, Sender<Result<()>>, Instant)>,
}
impl Controls {
    pub fn clear(&self) -> bool {
        self.pending.is_empty() && self.steering.is_none()
    }
    pub fn request(
        &mut self,
        row: &Value,
        turn: &server::Turn,
        readonly: bool,
        ms: u64,
        report: &mut impl FnMut(Frame),
    ) -> Result<Option<Value>> {
        let p = &row["params"];
        let method = row["method"].as_str().unwrap_or("");
        let prompt = Prompt {
            id: row["id"].clone(),
            method: method.into(),
            params: p.clone(),
        };
        let kind = match method {
            "item/tool/requestUserInput" => "question",
            "item/commandExecution/requestApproval" => "command",
            "item/fileChange/requestApproval" => "files",
            "item/permissions/requestApproval" => "permissions",
            _ => return prompt.response(false, &[]).map(Some),
        };
        let questions = p["questions"].as_array();
        let files = p["itemId"]
            .as_str()
            .and_then(|key| turn.timeline.pending_files(key));
        let command = p["command"].as_str().filter(|s| !s.trim().is_empty());
        let host = p["networkApprovalContext"]["host"]
            .as_str()
            .filter(|s| !s.trim().is_empty());
        // A session-wide grant or an unknown target cannot be approved as a one-off action.
        // 整个会话的授权或目标不明确的请求不能按单次操作批准。
        if turn.id.is_empty()
            || p["threadId"] != turn.thread
            || p["turnId"] != turn.id
            || (readonly && kind != "question")
            || (kind == "files" && (!p["grantRoot"].is_null() || files.is_none()))
            || (kind == "command" && command.is_none() && host.is_none())
            || (kind == "permissions" && !p["permissions"].is_object())
            || self.pending.len() >= 8
            || p.to_string().len() > 16384
            || (kind == "question"
                && !questions.is_some_and(|q| {
                    !q.is_empty()
                        && q.len() <= 12
                        && q.iter().all(|v| {
                            v["isSecret"] != true
                                && v["question"].is_string()
                                && v["id"].is_string()
                        })
                }))
        {
            return prompt.response(false, &[]).map(Some);
        }
        self.seq += 1;
        let details = match kind {
            "command" => [command, p["cwd"].as_str(), host]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join("\n"),
            "files" => files.unwrap_or_default().into(),
            "permissions" => serde_json::to_string_pretty(&p["permissions"]).unwrap_or_default(),
            _ => String::new(),
        };
        let fields = questions
            .into_iter()
            .flatten()
            .map(|q| {
                let options: Vec<_> = q["options"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|v| v["label"].as_str())
                    .collect();
                json!({"question":q["question"],"options":options})
            })
            .collect::<Vec<_>>();
        signal(
            json!({"kind":"prompt","token":self.seq,"action":kind,"reason":p["reason"].as_str().unwrap_or_default(),"detail":details,"questions":fields}),
            ms,
            report,
        );
        self.pending.insert(self.seq, prompt);
        Ok(None)
    }
    pub fn resolved(&mut self, id: &Value, ms: u64, report: &mut impl FnMut(Frame)) {
        if let Some(token) = self
            .pending
            .iter()
            .find_map(|(token, p)| (&p.id == id).then_some(*token))
        {
            self.pending.remove(&token);
            signal(json!({"kind":"resolved","token":token}), ms, report);
        }
    }
    pub fn handle(
        &mut self,
        cmd: Command,
        turn: &server::Turn,
        send: impl Fn(Value) -> Result<()>,
    ) {
        let result = match cmd.action {
            Action::Steer { text } => {
                if self.steering.is_some()
                    || !self.pending.is_empty()
                    || text.trim().is_empty()
                    || text.len() > 32768
                {
                    Err(INVALID.to_owned())
                } else {
                    self.seq += 1;
                    let key = 100 + self.seq;
                    match send(
                        json!({"id":key,"method":"turn/steer","params":{"threadId":turn.thread,"expectedTurnId":turn.id,"input":[{"type":"text","text":text,"text_elements":[]}]}}),
                    ) {
                        Ok(()) => {
                            self.steering = Some((key, cmd.ack, Instant::now()));
                            return;
                        }
                        Err(e) => Err(e),
                    }
                }
            }
            Action::Reply {
                token,
                allow,
                answers,
            } => {
                let r = self
                    .pending
                    .get(&token)
                    .ok_or(ENDED.into())
                    .and_then(|p| p.response(allow, &answers))
                    .and_then(send);
                if r.is_ok() {
                    self.pending.remove(&token);
                }
                r
            }
        };
        let _ = cmd.ack.send(result);
    }
    pub fn ack(&mut self, row: &Value, turn: &server::Turn) {
        if self
            .steering
            .as_ref()
            .is_some_and(|(id, _, _)| row["id"] == *id)
        {
            if let Some((_, ack, _)) = self.steering.take() {
                let _ = ack.send(if row["result"]["turnId"] == turn.id {
                    Ok(())
                } else {
                    Err(ENDED.into())
                });
            }
        }
    }
    pub fn expire(&mut self) {
        if self
            .steering
            .as_ref()
            .is_some_and(|(_, _, at)| at.elapsed() > Duration::from_secs(14))
        {
            self.steering.take();
        }
    }
}

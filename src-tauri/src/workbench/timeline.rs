use super::jobs::Frame;
use serde::Serialize;
use serde_json::Value;

const DETAIL: usize = 128 * 1024;
const TOTAL: usize = 512 * 1024;
const ROWS: usize = 160;

#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Step {
    #[serde(skip)]
    key: String,
    id: u32,
    kind: &'static str,
    state: &'static str,
    title: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    paths: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    action: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    retry_group: Option<u32>,
    input: String,
    output: String,
    started_ms: u64,
    duration_ms: Option<u64>,
    exit_code: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    command_issue: Option<&'static str>,
    truncated: bool,
    #[serde(skip)]
    dirty: bool,
}

#[derive(Default)]
pub(super) struct Timeline {
    rows: Vec<Step>,
    next: u32,
    last_flush: u64,
    answer: Option<u32>,
    explicit: bool,
    pub clipped: bool,
    pub retry_group: Option<u32>,
}

fn string(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}

fn bounded(text: &str, limit: usize) -> String {
    text[..text.floor_char_boundary(text.len().min(limit))].to_owned()
}

fn display(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        _ => v.to_string(),
    }
}

impl Timeline {
    pub fn pending_files(&self, key: &str) -> Option<&str> {
        self.rows
            .iter()
            .find(|row| {
                row.kind == "files"
                    && !key.is_empty()
                    && row.key == key
                    && row.state == "running"
                    && !row.truncated
                    && !row.title.trim().is_empty()
            })
            .map(|row| row.title.as_str())
    }

    fn row(&mut self, key: &str, kind: &'static str, ms: u64) -> &mut Step {
        if let Some(i) = self.rows.iter().rposition(|r| {
            r.kind == kind
                && if key.is_empty() {
                    r.state == "running"
                } else {
                    r.key == key
                }
        }) {
            return &mut self.rows[i];
        }
        if self.rows.len() >= ROWS {
            self.rows.remove(0);
            self.clipped = true;
        }
        self.next += 1;
        self.rows.push(Step {
            key: bounded(key, 256),
            id: self.next,
            kind,
            state: "running",
            started_ms: ms,
            ..Step::default()
        });
        self.rows.last_mut().unwrap()
    }

    // Provider IDs are only for pairing. Persist local ordinals and explicit public fields.
    // 提供方标识仅用于配对，只保存本轮序号及明确允许的公开字段。
    pub fn item(&mut self, item: &Value, done: bool, ms: u64) -> Option<&'static str> {
        let ty = string(&item["type"]);
        let kind = match ty {
            "agent_message" | "agentMessage" => "message",
            "command_execution" | "commandExecution" => "command",
            "file_change" | "fileChange" => "files",
            "mcp_tool_call"
            | "mcpToolCall"
            | "dynamicToolCall"
            | "collabAgentToolCall"
            | "collab_tool_call"
            | "web_search"
            | "webSearch" => "tool",
            "plan" | "todo_list" => "plan",
            "reasoning" => return Some("thinking"),
            _ => return None,
        };
        let row = self.row(string(&item["id"]), kind, ms);
        let mut body = String::new();
        match kind {
            "message" | "plan" => {
                body = string(&item["text"]).to_owned();
                if kind == "plan" && body.is_empty() {
                    body = display(&item["items"]);
                }
            }
            "command" => {
                if let Some(cmd) = item["command"].as_str() {
                    row.title = bounded(cmd, 8192);
                    row.truncated |= cmd.len() > 8192;
                }
                let actions = item["commandActions"]
                    .as_array()
                    .or_else(|| item["command_actions"].as_array());
                if let Some(actions) =
                    actions.filter(|a| !a.is_empty() && a.iter().all(|c| c["type"] == "read"))
                {
                    row.paths = file_paths(actions);
                    row.input = bounded(
                        &actions
                            .iter()
                            .filter_map(|a| a["name"].as_str().or_else(|| a["path"].as_str()))
                            .collect::<Vec<_>>()
                            .join(", "),
                        2048,
                    );
                }
                if let Some([action]) = actions.map(Vec::as_slice) {
                    let summary = match string(&action["type"]) {
                        "search" => Some(("search", string(&action["query"]))),
                        "listFiles" => Some(("listFiles", string(&action["path"]))),
                        _ => None,
                    };
                    if let Some((action, value)) = summary {
                        row.action = Some(action);
                        row.input = bounded(value, 512);
                        row.truncated |= value.len() > 512;
                    }
                }
                body = item["aggregatedOutput"]
                    .as_str()
                    .or_else(|| item["aggregated_output"].as_str())
                    .unwrap_or_default()
                    .to_owned();
                row.exit_code = item["exitCode"]
                    .as_i64()
                    .or_else(|| item["exit_code"].as_i64());
            }
            "files" => {
                if let Some(files) = item["changes"].as_array() {
                    row.paths = file_paths(files);
                    let paths: Vec<_> = files
                        .iter()
                        .filter_map(|f| f["path"].as_str())
                        .filter(|s| !s.trim().is_empty())
                        .collect();
                    let title = paths.join(", ");
                    row.truncated |= title.len() > 4096 || paths.len() != files.len();
                    row.title = bounded(&title, 4096);
                }
            }
            _ => {
                let name = [string(&item["server"]), string(&item["tool"])]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join(" · ");
                if !name.is_empty() {
                    row.title = bounded(&name, 512)
                } else if row.title.is_empty() {
                    row.title = bounded(item["query"].as_str().unwrap_or(ty), 512);
                }
                if !item["arguments"].is_null() {
                    let args = display(&item["arguments"]);
                    row.input = bounded(&args, 8192);
                    row.truncated |= args.len() > 8192;
                }
                let result = &item["result"];
                let contents = result["content"]
                    .as_array()
                    .or_else(|| item["contentItems"].as_array());
                if let Some(parts) = contents {
                    body = parts
                        .iter()
                        .filter_map(|p| p["text"].as_str())
                        .collect::<Vec<_>>()
                        .join("\n");
                }
                if body.is_empty() {
                    body = if result.is_string() {
                        display(result)
                    } else {
                        display(&result["structuredContent"])
                    };
                }
            }
        }
        if let Some(err) = item["error"]["message"]
            .as_str()
            .or_else(|| item["error"].as_str())
            .filter(|e| !e.is_empty())
        {
            // A terminal error can arrive without an aggregate after earlier output deltas.
            // 命令结束时可能只有错误信息，须保留此前收到的增量输出。
            if kind == "command" && body.is_empty() {
                body = std::mem::take(&mut row.output);
            }
            if !body.ends_with(err) {
                if !body.is_empty() {
                    body.push('\n');
                }
                body.push_str(err);
            }
        }
        if !body.is_empty() {
            row.output = bounded(&body, DETAIL);
            row.truncated |= body.len() > DETAIL;
        }
        let status = string(&item["status"]);
        let stopped = matches!(status, "interrupted" | "cancelled" | "canceled");
        let error = status == "error"
            || item["success"] == false
            || item["result"]["isError"] == true
            || !item["error"].is_null();
        if kind == "command" && !stopped {
            row.command_issue = if status == "declined" {
                Some("declined")
            } else if error {
                Some("error")
            } else {
                None
            };
        }
        let failed = !stopped
            && (matches!(status, "failed" | "declined")
                || error
                || row.exit_code.is_some_and(|code| code != 0));
        row.state = if stopped {
            "stopped"
        } else if failed {
            "failed"
        } else if done {
            "done"
        } else {
            "running"
        };
        if done || failed || stopped {
            row.duration_ms = Some(
                item["durationMs"]
                    .as_u64()
                    .or_else(|| item["duration_ms"].as_u64())
                    .unwrap_or_else(|| ms.saturating_sub(row.started_ms)),
            );
        }
        row.dirty = true;
        if kind == "message" && done && item["phase"] != "commentary" {
            let selected = row.id;
            if item["phase"] == "final_answer" || !self.explicit {
                self.answer = Some(selected);
                self.explicit = item["phase"] == "final_answer";
            }
        }
        self.bound();
        Some(if failed {
            "itemFailed"
        } else {
            match kind {
                "command" => {
                    if done {
                        "commandDone"
                    } else {
                        "command"
                    }
                }
                "files" => {
                    if done {
                        "filesDone"
                    } else {
                        "files"
                    }
                }
                "tool" => {
                    if done {
                        "toolDone"
                    } else {
                        "tool"
                    }
                }
                _ => kind,
            }
        })
    }

    pub fn delta(&mut self, method: &str, params: &Value, ms: u64) {
        let kind = match method {
            "item/agentMessage/delta" => "message",
            "item/commandExecution/outputDelta" => "command",
            "item/fileChange/outputDelta" => "files",
            "item/plan/delta" => "plan",
            _ => return,
        };
        let key = string(&params["itemId"]);
        if key.is_empty() {
            return;
        }
        let row = self.row(key, kind, ms);
        if row.state != "running" {
            return;
        }
        if row.output.len() >= DETAIL && row.truncated {
            return;
        }
        let delta = string(&params["delta"]);
        let count = delta.floor_char_boundary(delta.len().min(DETAIL - row.output.len()));
        row.output.push_str(&delta[..count]);
        row.truncated |= count < delta.len();
        row.dirty = true;
        self.bound();
    }

    pub fn retry(&mut self, reason: &str, ms: u64) {
        let group = *self.retry_group.get_or_insert(self.next + 1);
        let row = self.row("", "retry", ms);
        row.retry_group = Some(group);
        row.truncated = reason.len() > 2048;
        row.state = "done";
        row.output = bounded(reason, 2048);
        row.dirty = true;
        self.bound();
    }

    fn bound(&mut self) {
        let mut used = 0;
        for row in self.rows.iter_mut().rev() {
            if used + row.output.len() > TOTAL {
                row.output
                    .truncate(row.output.floor_char_boundary(TOTAL - used));
                row.truncated = true;
                row.dirty = true;
            }
            used += row.output.len();
        }
    }
    pub fn flush(&mut self, ms: u64, force: bool, report: &mut impl FnMut(Frame)) {
        if !force && ms.saturating_sub(self.last_flush) < 85 {
            return;
        }
        self.last_flush = ms;
        for row in self.rows.iter_mut().filter(|r| r.dirty) {
            row.dirty = false;
            report(Frame {
                elapsed_ms: ms,
                stream: "stdout",
                text: String::new(),
                activity: None,
                step: Some(row.clone()),
                signal: None,
            });
        }
    }
    pub fn ends_with_answer(&self) -> bool {
        self.explicit
            || self.answer.is_some()
                && self
                    .rows
                    .last()
                    .is_some_and(|row| Some(row.id) == self.answer)
    }
    pub fn finish(mut self) -> Vec<Step> {
        if self.ends_with_answer() {
            self.rows.retain(|row| Some(row.id) != self.answer);
        }
        for row in &mut self.rows {
            if row.state == "running" {
                row.state = "stopped";
            }
        }
        self.rows
    }
}

// Preserve literal file names, including commas, without turning a clipped path into a link.
// 保留逗号等文件名字符，不把截断的路径用作链接。
fn file_paths(items: &[Value]) -> Vec<String> {
    let mut remaining = 4096;
    items
        .iter()
        .filter_map(|item| item["path"].as_str())
        .filter(|path| !path.trim().is_empty())
        .take(32)
        .take_while(|path| {
            if path.len() > remaining {
                return false;
            }
            remaining -= path.len();
            true
        })
        .map(str::to_owned)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn file_targets_retain_names_and_follow_changes() {
        let mut t = Timeline::default();
        t.item(&json!({"type":"fileChange","id":"a","changes":[{"path":"docs/a,b.md"},{"path":"test.cs"}]}),true,1);
        t.item(&json!({"type":"commandExecution","id":"b","command":"cat README.md","commandActions":[{"type":"read","name":"README.md","path":"docs/README.md"}]}),true,2);
        let rows = t.finish();
        assert_eq!(rows[0].paths, ["docs/a,b.md", "test.cs"]);
        assert_eq!(rows[1].paths, ["docs/README.md"]);
    }
    #[test]
    fn command_diagnostics_preserve_streamed_text_and_distinguish_denials() {
        let mut t = Timeline::default();
        t.delta(
            "item/commandExecution/outputDelta",
            &json!({"itemId":"a","delta":"checking src"}),
            1,
        );
        t.item(&json!({"type":"commandExecution","id":"a","error":{"message":"Access denied"},"exitCode":1}), true, 20);
        t.item(
            &json!({"type":"commandExecution","id":"b","status":"declined","exitCode":1}),
            true,
            21,
        );
        t.item(&json!({"type":"command_execution","id":"c","command_actions":[{"type":"search","query":"file"}],"status":"failed","exit_code":1}), true, 22);
        let rows = t.finish();
        assert_eq!(rows[0].output, "checking src\nAccess denied");
        assert_eq!(rows[0].command_issue, Some("error"));
        assert_eq!(rows[1].command_issue, Some("declined"));
        assert_eq!(rows[2].action, Some("search"));
        assert_eq!(rows[2].command_issue, None);
        assert_eq!(rows[2].exit_code, Some(1));
    }
    #[test]
    fn interrupted_commands_keep_their_exit_code_and_structured_actions() {
        let mut t = Timeline::default();
        for (id, actions) in [
            ("a", json!([{"type":"search","query":"workbench"}])),
            ("b", json!([{"type":"listFiles","path":"src"}])),
            (
                "c",
                json!([{"type":"search","query":"a"},{"type":"unknown"}]),
            ),
        ] {
            let event = t.item(
                &json!({"type":"commandExecution","id":id,"commandActions":actions,
                "exitCode":130,"status":"interrupted"}),
                true,
                80,
            );
            assert_eq!(event, Some("commandDone"));
        }
        let rows = t.finish();
        assert!(rows
            .iter()
            .all(|s| s.state == "stopped" && s.exit_code == Some(130)));
        assert_eq!(rows[0].action, Some("search"));
        assert_eq!(rows[0].input, "workbench");
        assert_eq!(rows[1].action, Some("listFiles"));
        assert_eq!(rows[2].action, None);
    }

    #[test]
    fn pairs_overlapping_commands_and_excludes_private_content() {
        let mut t = Timeline::default();
        for (key, command) in [("alpha", "first"), ("beta", "next")] {
            t.item(
                &json!({"type":"commandExecution","id":key,"command":command}),
                false,
                15,
            );
        }
        t.delta(
            "item/commandExecution/outputDelta",
            &json!({"itemId":"beta","delta":"part"}),
            17,
        );
        t.delta(
            "item/reasoning/textDelta",
            &json!({"itemId":"x","delta":"hidden"}),
            18,
        );
        t.item(&json!({"type":"reasoning","summary":"hidden"}), true, 19);
        t.item(&json!({"type":"userMessage","text":"hidden"}), true, 20);
        t.item(&json!({"type":"commandExecution","id":"beta","exitCode":1,"aggregatedOutput":"partial","durationMs":3}),true,21);
        t.item(
            &json!({"type":"commandExecution","id":"alpha","exitCode":0,"aggregatedOutput":"ok"}),
            true,
            82,
        );
        let rows = t.finish();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].title, "first");
        assert_eq!(rows[0].duration_ms, Some(67));
        assert_eq!(rows[1].output, "partial");
        assert_eq!(rows[1].state, "failed");
        assert_eq!(rows[1].duration_ms, Some(3));
        let wire = serde_json::to_string(&rows).unwrap();
        for private in ["alpha", "beta", "hidden"] {
            assert!(!wire.contains(private));
        }
    }

    #[test]
    fn bounds_utf8_and_stops_unfinished_calls() {
        let mut t = Timeline::default();
        for i in 0..ROWS + 4 {
            t.item(
                &json!({"type":"fileChange","id":format!("x{i}"),"changes":[{"path":"test.ts"}]}),
                false,
                i as u64,
            );
        }
        t.item(&json!({"type":"mcpToolCall","id":"m","server":"db","tool":"list","arguments":{"kind":"table"},"error":{"message":"Not signed in"}}),true,1000);
        t.item(
            &json!({"type":"commandExecution","id":"a","aggregatedOutput":"好".repeat(DETAIL)}),
            true,
            1010,
        );
        assert!(t.clipped);
        let rows = t.finish();
        assert_eq!(rows.len(), ROWS);
        assert_eq!(rows[0].state, "stopped");
        assert_eq!(rows[0].title, "test.ts");
        assert_eq!(rows[ROWS - 2].title, "db · list");
        assert_eq!(rows[ROWS - 2].state, "failed");
        assert!(rows.last().unwrap().truncated);
        assert!(rows.last().unwrap().output.len() <= DETAIL);
    }
}

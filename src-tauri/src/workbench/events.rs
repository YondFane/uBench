use super::{jobs::Frame, runtime::Run, timeline::Timeline, Result};
use serde_json::Value;

const LINE_LIMIT: usize = 1024 * 1024;

#[derive(Default)]
pub(super) struct Events {
    line: String,
    skipping: bool,
    pub structured: bool,
    pub completed: bool,
    pub failed: bool,
    pub message: String,
    pub error: Option<String>,
    thread: Option<String>,
    pub timeline: Option<Timeline>,
}

impl Events {
    pub fn conversation() -> Self {
        Self {
            timeline: Some(Timeline::default()),
            ..Self::default()
        }
    }
    // Only conversations request public details. Other requests only report status.
    // 仅项目会话请求公开详情，其他请求只提供状态。
    pub fn push(&mut self, text: &str, elapsed: u64, report: &mut impl FnMut(Frame)) {
        for part in text.split_inclusive('\n') {
            if self.line.len() + part.len() > LINE_LIMIT {
                self.line.clear();
                self.skipping = true;
                self.structured = true;
            }
            if !self.skipping {
                self.line.push_str(part);
            }
            if part.ends_with('\n') {
                if !self.skipping {
                    let line = std::mem::take(&mut self.line);
                    if let Some(kind) = self.event(&line, elapsed) {
                        report(Frame::event(kind, elapsed));
                    } else if !self.structured
                        && !line.trim().is_empty()
                        && !line.trim_start().starts_with('{')
                    {
                        report(Frame {
                            elapsed_ms: elapsed,
                            stream: "stdout",
                            text: line,
                            activity: None,
                            step: None,
                            signal: None,
                        });
                    }
                }
                if let Some(t) = &mut self.timeline {
                    t.clipped |= self.skipping;
                    t.flush(elapsed, true, report);
                }
                self.skipping = false;
            }
        }
    }

    pub fn persist_thread(&mut self, run: &mut Run) -> Result<()> {
        if let Some(thread) = self.thread.take() {
            run.remember(&thread)?;
        }
        Ok(())
    }

    fn event(&mut self, line: &str, elapsed: u64) -> Option<&'static str> {
        let row: Value = serde_json::from_str(line).ok()?;
        let name = row["type"].as_str()?;
        self.structured = true;
        match name {
            "thread.started" => {
                self.thread = row["thread_id"].as_str().map(str::to_owned);
                Some("session")
            }
            "turn.started" => Some("turn"),
            "turn.completed" => {
                self.completed = true;
                Some("complete")
            }
            "error" | "turn.failed" => {
                if name == "error" && row["will_retry"] == true {
                    if let Some(t) = &mut self.timeline {
                        t.retry(row["message"].as_str().unwrap_or_default(), elapsed);
                    }
                }
                self.failed |= name == "turn.failed";
                self.error = row["error"]["message"]
                    .as_str()
                    .or_else(|| row["message"].as_str())
                    .map(|s| s.chars().take(2048).collect());
                Some(if self.failed { "failed" } else { "warning" })
            }
            "item.started" | "item.updated" | "item.completed" => {
                let item = &row["item"];
                let done = name == "item.completed";
                if let Some(t) = &mut self.timeline {
                    t.item(item, done, elapsed);
                }
                if item["status"] == "failed" {
                    return Some("itemFailed");
                }
                match item["type"].as_str()? {
                    "agent_message" => {
                        if done {
                            if let Some(text) = item["text"].as_str() {
                                self.message = text.to_owned();
                            }
                        }
                        Some("message")
                    }
                    "reasoning" => Some("thinking"),
                    "command_execution" => Some(if done { "commandDone" } else { "command" }),
                    "file_change" => Some(if done { "filesDone" } else { "files" }),
                    "mcp_tool_call" | "web_search" | "collab_tool_call" => {
                        Some(if done { "toolDone" } else { "tool" })
                    }
                    "todo_list" | "plan" => Some("plan"),
                    "user_input" | "approval_request" if !done => Some("input"),
                    _ => None,
                }
            }
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_final_messages_survive_chunked_codex_events() {
        let mut stream = Events::default();
        let mut events = Vec::new();
        for part in [
            "{\"type\":\"turn.st", "arted\"}\n{\"type\":\"item.started\",\"item\":{\"type\":\"command_execution\",\"command\":\"secret\"}}\n",
            "{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"interim\"}}\n",
            "{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"结果\"}}\n{\"type\":\"turn.completed\"}\n",
        ] { stream.push(part, 10, &mut |e| events.push(e)); }
        assert!(stream.structured && stream.completed && !stream.failed);
        assert_eq!(stream.message, "结果");
        assert_eq!(events.len(), 5);
        assert!(!serde_json::to_string(&events).unwrap().contains("secret"));
    }

    #[test]
    fn conversations_pair_cli_output_and_do_not_promote_interrupted_progress() {
        let mut stream = Events::conversation();
        let mut captured = Vec::new();
        let mut push = |frame| captured.push(frame);
        stream.push(
            r#"{"type":"item.completed","item":{"type":"agent_message","text":"searching"}}
{"type":"item.started","item":{"type":"command_execution","id":"x","command":"git status"}}
"#,
            5,
            &mut push,
        );
        stream.push(r#"{"type":"item.completed","item":{"type":"command_execution","id":"x","exit_code":1,"aggregated_output":"no repository"}}
"#,28,&mut push);
        let timeline = stream.timeline.unwrap();
        assert!(!timeline.ends_with_answer());
        let rows = serde_json::to_value(timeline.finish()).unwrap();
        assert_eq!(rows[0]["output"], "searching");
        assert_eq!(rows[1]["exitCode"], 1);
        assert_eq!(rows[1]["durationMs"], 23);
        assert_eq!(rows[1]["output"], "no repository");
        assert_eq!(rows.as_array().unwrap().len(), 2);
    }

    #[test]
    fn large_tool_output_recovers_at_next_line_and_failed_turn_stays_failed() {
        let mut stream = Events::default();
        stream.push(&"x".repeat(LINE_LIMIT + 1), 0, &mut |_| {});
        assert!(stream.line.is_empty());
        stream.push(
            "\n{\"type\":\"turn.failed\",\"error\":{\"message\":\"timeout\"}}\n",
            1,
            &mut |_| {},
        );
        assert!(stream.failed && !stream.completed);
        assert_eq!(stream.error.as_deref(), Some("timeout"));
    }
}

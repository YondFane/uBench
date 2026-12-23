use super::*;

pub(super) const UNSUPPORTED: &str = "ubench:history-pagination-unsupported";
const MAX_PAGES: usize = 16;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CheckedResult {
    status: &'static str,
    answer: String,
    error: String,
    truncated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    elapsed_ms: Option<u64>,
}

fn verified(data: &Value, thread: &str, cwd: &Path) -> bool {
    let meta = &data["thread"];
    meta["id"] == thread
        && (meta["cwd"].is_null()
            || meta["cwd"]
                .as_str()
                .and_then(|path| Path::new(path).canonicalize().ok())
                .as_deref()
                == Some(cwd))
}

fn pages(
    method: &str,
    mut params: Value,
    call: &mut impl FnMut(&str, Value) -> Result<Value>,
    mut visit: impl FnMut(&Value) -> Result<bool>,
) -> Result<()> {
    let mut seen = std::collections::HashSet::new();
    for _ in 0..MAX_PAGES {
        let page = call(method, params.clone())?;
        for entry in page["data"].as_array().ok_or(CLOSED)? {
            if visit(entry)? {
                return Ok(());
            }
        }
        if page["nextCursor"].is_null() {
            return Ok(());
        }
        let cursor = page["nextCursor"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 8192)
            .ok_or(CLOSED)?;
        if !seen.insert(cursor.to_owned()) {
            return Err(CLOSED.into());
        }
        params["cursor"] = json!(cursor);
    }
    Err(CLOSED.into())
}

fn paginated(
    thread: &str,
    turn: &str,
    call: &mut impl FnMut(&str, Value) -> Result<Value>,
) -> Result<Option<Value>> {
    let mut found = None;
    pages(
        "thread/turns/list",
        json!({"threadId":thread,"limit":24}),
        call,
        |row| {
            if row["id"] != turn {
                return Ok(false);
            }
            if matches!(
                row["status"].as_str(),
                Some("completed" | "failed" | "interrupted")
            ) {
                found = Some(row.clone());
            }
            Ok(true)
        },
    )?;
    let Some(mut saved) = found else {
        return Ok(None);
    };
    let mut items = vec![];
    pages(
        "thread/items/list",
        json!({"threadId":thread,"turnId":turn,"limit":48}),
        call,
        |entry| {
            if entry["turnId"] != turn || !entry["item"]["id"].is_string() {
                return Err(CLOSED.into());
            }
            items.push(entry["item"].clone());
            Ok(false)
        },
    )?;
    saved["items"] = Value::Array(items);
    Ok(Some(json!({"thread":{"id":thread,"turns":[saved]}})))
}

// Read only the bound thread. Missing pages, unexpected IDs and unknown states are inconclusive.
// 仅读取已绑定会话。分页缺失、标识不符和未知状态均保留待确认。
fn lookup(
    cwd: &Path,
    thread: &str,
    turn: &str,
    mut call: impl FnMut(&str, Value) -> Result<Value>,
) -> Result<Option<Value>> {
    let info = call(
        "thread/read",
        json!({"threadId":thread,"includeTurns":false}),
    )?;
    if !verified(&info, thread, cwd) {
        return Ok(None);
    }
    if info["thread"]["turns"]
        .as_array()
        .is_some_and(|v| v.iter().any(|t| t["id"] == turn))
    {
        return Ok(Some(info));
    }
    match paginated(thread, turn, &mut call) {
        Err(e) if e == UNSUPPORTED => {
            let data = call(
                "thread/read",
                json!({"threadId":thread,"includeTurns":true}),
            )?;
            Ok(verified(&data, thread, cwd).then_some(data))
        }
        result => result,
    }
}

pub(super) fn read_turn(
    wire: &mut Wire,
    ticket: &Ticket,
    cwd: &Path,
    thread: &str,
    turn: &str,
) -> Result<Option<Value>> {
    let mut key = 50;
    let start = Instant::now();
    let mut remaining = LIMIT as usize;
    lookup(cwd, thread, turn, |method, params| {
        key += 1;
        let wait = 12u64.saturating_sub(start.elapsed().as_secs()).min(5);
        if wait == 0 {
            return Err(TIMEOUT.into());
        }
        let value = wire.call(ticket, request(method, key, params), wait)?;
        remaining = remaining
            .checked_sub(value.to_string().len())
            .ok_or(CLOSED)?;
        Ok(value)
    })
}

fn checked(read: &Value, thread: &str, id: &str) -> Option<CheckedResult> {
    let saved = read["thread"]["turns"]
        .as_array()?
        .iter()
        .find(|row| row["id"] == id)?;
    let mut turn = Turn {
        thread: thread.into(),
        id: id.into(),
        ..Default::default()
    };
    let elapsed_ms = saved["durationMs"].as_u64();
    if !turn.restore(read, elapsed_ms.unwrap_or_default(), &mut |_| {}) {
        return None;
    }
    let status = match saved["status"].as_str()? {
        "interrupted" => "stopped",
        "failed" => "failed",
        "completed" => "complete",
        _ => return None,
    };
    if !turn.timeline.ends_with_answer() {
        turn.answer.clear();
    }
    let truncated = turn.answer.len() > MAX_BYTES || turn.error.len() > 4096;
    turn.answer.truncate(
        turn.answer
            .floor_char_boundary(MAX_BYTES.min(turn.answer.len())),
    );
    turn.error
        .truncate(turn.error.floor_char_boundary(4096.min(turn.error.len())));
    Some(CheckedResult {
        status,
        answer: turn.answer,
        error: turn.error,
        truncated,
        elapsed_ms,
    })
}

pub(in crate::workbench::jobs) fn check(
    config: &Path,
    cwd: &Path,
    ticket: &Ticket,
    thread: &str,
    turn: &str,
) -> Result<Option<CheckedResult>> {
    let mut wire = Wire::launch(ticket, command(config, cwd)?, None)?;
    let data = read_turn(&mut wire, ticket, cwd, thread, turn)?;
    Ok(data.as_ref().and_then(|read| checked(read, thread, turn)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_exact_pages_without_replaying_user_input() {
        let tmp = tempfile::tempdir().unwrap();
        let cwd = tmp.path().canonicalize().unwrap();
        let mut calls = vec![];
        let read=lookup(&cwd,"t","target",|method,params|{
            calls.push(method.to_owned());
            assert_eq!(params["threadId"],"t");
            Ok(match method{
                "thread/read"=>json!({"thread":{"id":"t","cwd":cwd,"turns":[]}}),
                "thread/turns/list" if params["cursor"].is_null()=>json!({"data":[{"id":"latest","status":"completed"}],"nextCursor":"more"}),
                "thread/turns/list"=>{assert_eq!(params["cursor"],"more");json!({"data":[{"id":"target","durationMs":125,"status":"completed"}]})},
                "thread/items/list" if params["cursor"].is_null()=>{
                    assert_eq!(params["turnId"],"target");
                    json!({"data":[{"turnId":"target","item":{"id":"u","type":"userMessage","text":"private body"}}],"nextCursor":"next"})
                },
                "thread/items/list"=>{assert_eq!(params["cursor"],"next");json!({"data":[{"turnId":"target","item":{"id":"f","type":"agentMessage","phase":"final_answer","text":"verified"}}]})},
                _=>panic!("unexpected write")
            })
        }).unwrap().unwrap();
        assert_eq!(calls.len(), 5);
        for _ in 0..2 {
            let result = checked(&read, "t", "target").unwrap();
            assert_eq!(result.answer, "verified");
            assert_eq!(result.status, "complete");
            assert_eq!(result.elapsed_ms, Some(125));
            assert!(!serde_json::to_string(&result)
                .unwrap()
                .contains("private body"));
        }
        assert!(checked(&read, "t", "latest").is_none());
        assert!(checked(&read, "another", "target").is_none());
    }

    #[test]
    fn rejects_mismatches_and_incomplete_pages_and_falls_back_only_when_unsupported() {
        let tmp = tempfile::tempdir().unwrap();
        let cwd = tmp.path().canonicalize().unwrap();
        for info in [
            json!({"id":"wrong"}),
            json!({"id":"t","cwd":cwd.join("wrong")}),
        ] {
            assert!(lookup(&cwd, "t", "turn", |method, _| {
                assert_eq!(method, "thread/read");
                Ok(json!({"thread":info}))
            })
            .unwrap()
            .is_none());
        }
        for status in ["failed", "interrupted", "inProgress"] {
            let read=lookup(&cwd,"t","turn",|method,params| match method {
                "thread/read" if params["includeTurns"]==false=>Ok(json!({"thread":{"id":"t"}})),
                "thread/turns/list"=>Err(UNSUPPORTED.into()),
                "thread/read"=>Ok(json!({"thread":{"id":"t","turns":[{"id":"turn","status":status,"error":{"message":"reported"}}]}})),
                _=>panic!()
            }).unwrap().unwrap();
            let result = checked(&read, "t", "turn");
            match status {
                "failed" => assert_eq!(result.unwrap().error, "reported"),
                "interrupted" => assert_eq!(result.unwrap().status, "stopped"),
                _ => assert!(result.is_none()),
            }
        }
        for page in [
            json!({"data":[],"nextCursor":"again"}),
            json!({"data":[{"turnId":"another","item":{"id":"x"}}]}),
        ] {
            assert!(lookup(&cwd, "t", "turn", |method, _| match method {
                "thread/read" => Ok(json!({"thread":{"id":"t"}})),
                "thread/turns/list" => Ok(json!({"data":[{"id":"turn","status":"completed"}]})),
                "thread/items/list" => Ok(page.clone()),
                _ => panic!(),
            })
            .is_err());
        }
    }
}

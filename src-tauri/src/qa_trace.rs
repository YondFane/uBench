use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;

const MAX_EVENTS: usize = 512;
const MAX_EVENT_BYTES: usize = 512 * 1024;
const MAX_ATTACHMENT_BYTES: usize = 1024 * 1024;

fn retain_trace(
    evidence: &Path,
    context: &Value,
    object: &mut Value,
    key: &str,
    stem: &str,
) -> Result<(), String> {
    let Some(trace) = object.get(key) else {
        return Ok(());
    };
    let events = trace["events"]
        .as_array()
        .ok_or("Invalid QA trace events")?;
    let reported = trace["encodedBytes"]
        .as_u64()
        .ok_or("Invalid QA trace size")?;
    if events.len() > MAX_EVENTS || reported > MAX_EVENT_BYTES as u64 {
        return Err("Oversized QA trace".into());
    }
    let event_bytes = events
        .iter()
        .try_fold(0usize, |sum, event| {
            serde_json::to_vec(event).map(|bytes| sum.saturating_add(bytes.len()))
        })
        .map_err(|error| error.to_string())?;
    if event_bytes > MAX_EVENT_BYTES || !trace["truncated"].is_boolean() {
        return Err("Invalid QA trace budget".into());
    }
    let bytes = serde_json::to_vec(&json!({"context": context, "trace": trace}))
        .map_err(|error| error.to_string())?;
    if bytes.len() > MAX_ATTACHMENT_BYTES {
        return Err("Oversized QA trace attachment".into());
    }
    let directory = evidence.join("terminal-traces");
    std::fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    if std::fs::symlink_metadata(&directory)
        .map_err(|error| error.to_string())?
        .file_type()
        .is_symlink()
    {
        return Err("QA trace directory cannot be a symlink".into());
    }
    let file = format!("{stem}.json");
    let mut temporary =
        tempfile::NamedTempFile::new_in(&directory).map_err(|error| error.to_string())?;
    std::io::Write::write_all(temporary.as_file_mut(), &bytes)
        .map_err(|error| error.to_string())?;
    temporary
        .persist(directory.join(&file))
        .map_err(|error| error.to_string())?;
    let object = object.as_object_mut().ok_or("Invalid QA trace container")?;
    object.remove(key);
    object.insert(
        format!("{key}Evidence"),
        json!({
            "file": format!("terminal-traces/{file}"),
            "sha256": format!("{:x}", Sha256::digest(&bytes)),
            "bytes": bytes.len(),
        }),
    );
    Ok(())
}

pub fn retain_terminal_traces(
    evidence: &Path,
    context: &Value,
    checks: &mut Value,
    stem: &str,
) -> Result<(), String> {
    if stem.is_empty()
        || stem.len() > 100
        || !stem
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    {
        return Err("Invalid QA trace stem".into());
    }
    // Keep the bounded raw trace out of the smaller screenshot acknowledgement envelope.
    // 将有界原始追踪保存在较小的截图确认消息之外。
    retain_trace(
        evidence,
        context,
        checks,
        "terminalTrace",
        &format!("{stem}-main"),
    )?;
    if let Some(terminals) = checks.get_mut("terminals").and_then(Value::as_array_mut) {
        if terminals.len() > 8 {
            return Err("Too many QA terminal diagnostics".into());
        }
        for (index, terminal) in terminals.iter_mut().enumerate() {
            retain_trace(
                evidence,
                context,
                terminal,
                "layoutTrace",
                &format!("{stem}-{index}"),
            )?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn trace() -> Value {
        let event = json!({"text": "中".repeat(1024), "sequence": "18446744073709551615"});
        let length = serde_json::to_vec(&event).unwrap().len();
        json!({"events": vec![event; 24], "encodedBytes": length * 24, "truncated": false})
    }

    #[test]
    fn a_large_ssh_trace_survives_below_the_small_scene_envelope() {
        let root = tempfile::tempdir().unwrap();
        let context = json!({"head": "source", "tested": "merge"});
        let original = trace();
        let mut checks = json!({"terminalTrace": original, "replayTextRetained": true});
        assert!(serde_json::to_vec(&checks).unwrap().len() > 32768);
        retain_terminal_traces(root.path(), &context, &mut checks, "ssh-ssh-terminal").unwrap();
        assert!(serde_json::to_vec(&checks).unwrap().len() < 32768);
        assert_eq!(checks["replayTextRetained"], true);
        let reference = &checks["terminalTraceEvidence"];
        let bytes = std::fs::read(root.path().join(reference["file"].as_str().unwrap())).unwrap();
        assert_eq!(reference["sha256"], format!("{:x}", Sha256::digest(&bytes)));
        assert_eq!(reference["bytes"], bytes.len());
        let saved: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(saved["context"], context);
        assert_eq!(saved["trace"], original);
    }

    #[test]
    fn failure_reports_keep_the_original_error_and_each_terminal_trace() {
        let root = tempfile::tempdir().unwrap();
        let mut checks =
            json!({"error": "Original failure", "terminals": [{"layoutTrace": trace()}]});
        retain_terminal_traces(
            root.path(),
            &json!({"head": "source"}),
            &mut checks,
            "ssh-failure",
        )
        .unwrap();
        assert_eq!(checks["error"], "Original failure");
        assert!(checks["terminals"][0].get("layoutTrace").is_none());
        assert!(checks["terminals"][0]["layoutTraceEvidence"]["file"].is_string());
        assert!(serde_json::to_vec(&checks).unwrap().len() < 32768);
    }

    #[test]
    fn oversized_or_redirected_traces_are_rejected() {
        let root = tempfile::tempdir().unwrap();
        for invalid in [
            json!({"events": vec![json!({}); 513], "encodedBytes": 0, "truncated": true}),
            json!({"events": [], "encodedBytes": 524289, "truncated": true}),
            json!({"events": [{"text": "x".repeat(524289)}], "encodedBytes": 0, "truncated": false}),
        ] {
            assert!(retain_terminal_traces(
                root.path(),
                &Value::Null,
                &mut json!({"terminalTrace": invalid}),
                "ssh-failure"
            )
            .is_err());
        }
        assert!(retain_terminal_traces(
            root.path(),
            &Value::Null,
            &mut json!({"terminalTrace": trace()}),
            "../outside"
        )
        .is_err());
        #[cfg(unix)]
        {
            let outside = tempfile::tempdir().unwrap();
            std::os::unix::fs::symlink(outside.path(), root.path().join("terminal-traces"))
                .unwrap();
            assert!(retain_terminal_traces(
                root.path(),
                &Value::Null,
                &mut json!({"terminalTrace": trace()}),
                "ssh-failure"
            )
            .is_err());
            assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 0);
        }
    }
}

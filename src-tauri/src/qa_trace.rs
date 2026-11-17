use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;

pub fn observe_host_cache(
    trace: &mut Value,
    id: &str,
    generation: &str,
    mut read: impl FnMut(Option<u64>) -> Result<utermd_local::daemon::Frame, String>,
) -> Result<(), String> {
    use base64::Engine;
    let after = trace["events"].as_array().and_then(|events| {
        events
            .iter()
            .rev()
            .find(|event| event["event"] == "frame-after")
            .and_then(|event| event["sequence"].as_str()?.parse::<u64>().ok())
    });
    let snapshot = read(None)?;
    attach_host_cache_snapshot(trace, id, generation, &snapshot)?;
    let target = snapshot.sequence;
    let mut frames = Vec::new();
    let mut bytes = 0usize;
    let mut cursor = after.unwrap_or(target);
    let mut failure = if after.is_none() {
        Some("Missing captured client sequence".to_owned())
    } else if cursor > target {
        Some("Captured client sequence is ahead of the cache".to_owned())
    } else {
        None
    };
    // Capture output that arrived after the client trace, without claiming input or resizing.
    // 补采客户端追踪结束后到达的输出，不认领输入或调整尺寸。
    while failure.is_none() && cursor < target && frames.len() < 8 {
        let frame = match read(Some(cursor)) {
            Ok(frame) => frame,
            Err(error) => {
                failure = Some(error.chars().take(1024).collect());
                break;
            }
        };
        if frame.sequence <= cursor || frame.rows == 0 || frame.cols == 0 {
            failure = Some("Invalid or nonadvancing QA cache frame".to_owned());
            break;
        }
        if frame.data.len() > (64 * 1024usize).saturating_sub(bytes) {
            failure = Some("QA cache reads exceed the 64KiB byte budget".to_owned());
            break;
        }
        bytes += frame.data.len();
        frames.push(json!({
            "after": cursor.to_string(), "sequence": frame.sequence.to_string(),
            "rows": frame.rows, "columns": frame.cols, "reset": frame.reset, "resizeReset": frame.resize_reset,
            "bytesBase64": base64::engine::general_purpose::STANDARD.encode(&frame.data),
            "error": frame.error, "exited": frame.exited,
        }));
        cursor = frame.sequence;
        if frame.reset && !frame.resize_reset {
            failure = Some("QA cache reads encountered a reset gap".to_owned());
        }
    }
    if failure.is_none() && cursor < target {
        failure = Some("QA cache reads exceed the eight-frame budget".to_owned());
    }
    trace["hostCacheReads"] = json!({
        "after": after.map(|value| value.to_string()), "target": target.to_string(),
        "through": cursor.to_string(), "completeThroughSnapshot": failure.is_none(),
        "failure": failure, "frames": frames,
    });
    Ok(())
}

pub fn attach_host_cache_snapshot(
    trace: &mut Value,
    id: &str,
    generation: &str,
    frame: &utermd_local::daemon::Frame,
) -> Result<(), String> {
    use base64::Engine;
    if !frame.reset || frame.rows == 0 || frame.cols == 0 || frame.data.len() > 256 * 1024 {
        return Err("Invalid or oversized QA host cache snapshot".into());
    }
    let object = trace.as_object_mut().ok_or("Invalid QA trace container")?;
    // Observe the current cache without claiming input or changing the PTY size.
    // 只读观察当前缓存，不认领输入或改变 PTY 尺寸。
    object.insert(
        "hostCacheSnapshot".into(),
        json!({
            "sessionID": id, "generation": generation,
            "sequence": frame.sequence.to_string(), "rows": frame.rows, "columns": frame.cols,
            "bytesBase64": base64::engine::general_purpose::STANDARD.encode(&frame.data),
            "error": frame.error, "exited": frame.exited,
        }),
    );
    Ok(())
}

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

    fn cache_frame() -> utermd_local::daemon::Frame {
        utermd_local::daemon::Frame {
            input_control: None,
            agent_activity_error: None,
            agent_events: None,
            agent_state: None,
            foreground_agent: None,
            sequence: u64::MAX,
            reset: true,
            resize_reset: false,
            rows: 24,
            cols: 80,
            data: "\0中文 é".as_bytes().to_vec(),
            exited: false,
            code: None,
            error: Some("Original cache error".into()),
        }
    }

    #[test]
    fn trailing_cache_reads_keep_grid_boundaries_raw_bytes_and_full_u64() {
        use base64::Engine;
        let mut trace =
            json!({"events": [{"event": "frame-after", "sequence": (u64::MAX - 2).to_string()}]});
        let mut calls = Vec::new();
        observe_host_cache(&mut trace, "session", "generation", |after| {
            calls.push(after);
            let mut frame = cache_frame();
            if let Some(after) = after {
                frame.reset = false;
                frame.sequence = after + 1;
                frame.cols = if frame.sequence == u64::MAX { 34 } else { 35 };
            }
            Ok(frame)
        })
        .unwrap();
        assert_eq!(calls, [None, Some(u64::MAX - 2), Some(u64::MAX - 1)]);
        assert_eq!(trace["hostCacheReads"]["completeThroughSnapshot"], true);
        assert_eq!(trace["hostCacheReads"]["through"], u64::MAX.to_string());
        let frames = trace["hostCacheReads"]["frames"].as_array().unwrap();
        assert_eq!(frames.len(), 2);
        assert_eq!(frames[0]["columns"], 35);
        assert_eq!(frames[1]["columns"], 34);
        assert_eq!(frames[0]["error"], "Original cache error");
        assert_eq!(
            base64::engine::general_purpose::STANDARD
                .decode(frames[1]["bytesBase64"].as_str().unwrap())
                .unwrap(),
            cache_frame().data
        );
    }

    #[test]
    fn trailing_cache_reads_distinguish_ordered_resize_snapshots_from_gaps() {
        let mut trace = json!({"events": [{"event": "frame-after", "sequence": "0"}]});
        observe_host_cache(&mut trace, "session", "generation", |after| {
            let mut frame = cache_frame();
            frame.sequence = 1;
            frame.resize_reset = after.is_some();
            Ok(frame)
        })
        .unwrap();
        assert_eq!(trace["hostCacheReads"]["completeThroughSnapshot"], true);
        assert_eq!(trace["hostCacheReads"]["frames"][0]["resizeReset"], true);
        assert_eq!(trace["hostCacheReads"]["frames"][0]["reset"], true);
    }

    #[test]
    fn trailing_cache_reads_bound_frames_bytes_and_failed_readers() {
        for mode in 0..5 {
            let mut trace = json!({"events": [{"event": "frame-after", "sequence": "0"}]});
            let mut calls = 0;
            observe_host_cache(&mut trace, "session", "generation", |after| {
                calls += 1;
                let mut frame = cache_frame();
                frame.sequence = 10;
                if let Some(after) = after {
                    if mode == 4 {
                        return Err("reader unavailable".to_owned());
                    }
                    frame.sequence = if mode == 0 { after } else { after + 1 };
                    frame.reset = mode == 1;
                    frame.data = if mode == 2 { vec![0; 65537] } else { vec![] };
                }
                Ok(frame)
            })
            .unwrap();
            assert!(calls <= 9);
            assert_eq!(trace["hostCacheReads"]["completeThroughSnapshot"], false);
            let failure = trace["hostCacheReads"]["failure"].as_str().unwrap();
            assert!(failure.contains(match mode {
                0 => "nonadvancing",
                1 => "reset gap",
                2 => "64KiB",
                3 => "eight-frame",
                _ => "reader unavailable",
            }));
            assert_eq!(trace["hostCacheSnapshot"]["sequence"], "10");
            assert_eq!(trace["hostCacheSnapshot"]["error"], "Original cache error");
            if mode == 1 {
                assert_eq!(trace["hostCacheReads"]["frames"][0]["reset"], true);
            }
        }
    }

    #[test]
    fn trailing_cache_reads_never_guess_a_missing_or_future_sequence() {
        for sequence in [Value::Null, json!("9007199254740993"), json!("invalid")] {
            let mut trace = json!({"events": [
                {"event": "frame-after", "sequence": "0"},
                {"event": "frame-after", "sequence": sequence}
            ]});
            let mut calls = 0;
            observe_host_cache(&mut trace, "session", "generation", |_| {
                calls += 1;
                let mut frame = cache_frame();
                frame.sequence = 5;
                Ok(frame)
            })
            .unwrap();
            assert_eq!(calls, 1);
            assert_eq!(trace["hostCacheReads"]["completeThroughSnapshot"], false);
            assert!(trace["hostCacheReads"]["frames"]
                .as_array()
                .unwrap()
                .is_empty());
            assert_eq!(trace["hostCacheSnapshot"]["sequence"], "5");
        }
    }

    #[test]
    fn observed_cache_preserves_binary_bytes_u64_and_original_failure_in_attachment() {
        use base64::Engine;
        let frame = cache_frame();
        let original = trace();
        let mut checks = json!({"error": "Original scene failure", "terminalTrace": original});
        attach_host_cache_snapshot(
            &mut checks["terminalTrace"],
            "session",
            "generation",
            &frame,
        )
        .unwrap();
        assert_eq!(checks["error"], "Original scene failure");
        assert_eq!(checks["terminalTrace"]["events"], original["events"]);
        let root = tempfile::tempdir().unwrap();
        retain_terminal_traces(
            root.path(),
            &json!({"head":"source","tested":"merge"}),
            &mut checks,
            "ssh-cache",
        )
        .unwrap();
        let path = root
            .path()
            .join(checks["terminalTraceEvidence"]["file"].as_str().unwrap());
        let saved: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let snapshot = &saved["trace"]["hostCacheSnapshot"];
        assert_eq!(snapshot["sequence"], "18446744073709551615");
        assert_eq!(snapshot["error"], "Original cache error");
        assert_eq!(
            base64::engine::general_purpose::STANDARD
                .decode(snapshot["bytesBase64"].as_str().unwrap())
                .unwrap(),
            frame.data
        );
    }

    #[test]
    fn invalid_or_oversized_observed_cache_never_replaces_retained_evidence() {
        let mut original = trace();
        attach_host_cache_snapshot(&mut original, "session", "generation", &cache_frame()).unwrap();
        for mode in 0..4 {
            let mut frame = cache_frame();
            match mode {
                0 => frame.reset = false,
                1 => frame.rows = 0,
                2 => frame.cols = 0,
                _ => frame.data.resize(256 * 1024 + 1, 0),
            }
            let mut retained = original.clone();
            assert!(
                attach_host_cache_snapshot(&mut retained, "session", "generation", &frame).is_err()
            );
            assert_eq!(retained, original);
        }
        assert!(attach_host_cache_snapshot(
            &mut Value::Null,
            "session",
            "generation",
            &cache_frame()
        )
        .is_err());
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

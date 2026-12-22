#!/usr/bin/python3
"""Test standard input, launch directory, Unicode, and process cancellation.
测试标准输入、启动目录、Unicode 和进程取消。
"""

import json
import os
import signal
import sys
import time
from pathlib import Path

if "--version" in sys.argv:
    print("workbench-qa 1")
    sys.exit()
if sys.argv[-2:] == ["debug", "models"]:
    assert not sys.stdin.read()
    # Real CLI catalogs can be much larger than a terminal stream's retained tail.
    # 真实 CLI 的模型列表可能远大于终端流保留的尾部内容。
    model = {
        "slug": "qa-model",
        "instructions": "fixture" * 40000,
        "supported_reasoning_levels": [{"effort": "high"}],
    }
    print(json.dumps({"models": [model]}))
    sys.exit()
prompt = sys.stdin.read()
name = Path(sys.argv[0]).name
if not prompt.strip():
    sys.exit(2)
if (
    "QA_RESTART" in prompt
    and ".qa-workbench.local" in Path.cwd().parts
    and (Path.cwd() / ".git").is_file()
):
    directory = Path(sys.argv[0]).resolve().parents[1]
    with (directory / "agent-starts.log").open("a") as log:
        print(os.getpid(), file=log)
    pending = Path("resume.txt")
    thread = "41f44a47-d570-4ec4-b3aa-a4d6d9be8105"
    assert "--json" in sys.argv
    print(json.dumps({"type":"thread.started", "thread_id":thread}),flush=True)
    print(json.dumps({"type":"turn.started"}),flush=True)
    if not pending.exists():
        assert "resume" not in sys.argv
        pending.write_text("changed before quit\n")
        print(json.dumps({"type":"item.started","item":{"type":"command_execution","command":"QA_PRIVATE_COMMAND"}}),flush=True)
        print("READY_RESTART", file=sys.stderr, flush=True)
        time.sleep(60)
    elif pending.read_text() != "changed before quit\n":
        sys.exit(3)
    assert sys.argv[-3:] == ["resume", thread, "-"]
    print(json.dumps({"type":"item.completed","item":{"type":"agent_message","text":"QA_RESUME_OK"}}))
    print(json.dumps({"type":"turn.completed"}))
    sys.exit()
if "QA_FORCE" in prompt and (Path.cwd() / ".git").is_file():
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    print(json.dumps({"type":"turn.started"}), flush=True)
    print(json.dumps({"type":"item.started","item":{"type":"command_execution","command":"QA_PRIVATE_COMMAND"}}),flush=True)
    time.sleep(60)
if "QA_CODEX_RETRY" in prompt:
    marker = Path(sys.argv[0]).resolve().parents[1] / "probe-failed"
    assert sys.argv[sys.argv.index("--model") + 1] == "qa-model"
    assert "model_reasoning_effort=high" in sys.argv
    if not marker.exists():
        assert "read-only" in sys.argv
        marker.write_text("first")
        print("failed to refresh available models: request timed out", file=sys.stderr)
        print("ERROR rmcp::transport::worker AuthRequired mcp.notion.com", file=sys.stderr)
        print(prompt, file=sys.stderr)
        print("Authorization: Bearer QA_PRIVATE_VALUE", file=sys.stderr)
        print("startup trace\n" * 150, file=sys.stderr)
        print("ERROR: model_not_found QA_FINAL", file=sys.stderr)
        sys.exit(7)
    if "read-only" in sys.argv:
        print("startup trace\n" * 21000, file=sys.stderr)
        print("ERROR rmcp::transport::worker AuthRequired mcp.notion.com", file=sys.stderr)
        print("QA_RETRY_PLAN")
    else:
        assert "QA_RETRY_PLAN" in prompt and "QA_FINAL" not in prompt
        print("QA_RETRY_OK")
    sys.exit()
if "QA_ANALYSIS_ONLY" in prompt:
    print("Read-only analysis complete.")
    sys.exit()
if "QA_MANUAL" in prompt:
    if '"lowRisk":false' in prompt:
        with (Path(sys.argv[0]).resolve().parents[1] / "manual-reviews").open("a") as log:
            log.write("review\n")
        print(json.dumps({"approved": False, "summary": "Inspect documentation", "message": "AI message", "review": "QA_RISK_CHECK", "lowRisk": False}))
    elif (Path.cwd() / ".git").is_file() and ".qa-workbench.local" in Path.cwd().parts:
        path = "notes.md" if "KEEP_ONLY" in prompt else "analysis.md" if "BLOCKED" in prompt else "changes.md"
        Path(path).write_text("QA document\n")
        print("Created " + path)
    else:
        print("Prepare project documentation")
    sys.exit()
if "QA_SMART" in prompt and '"lowRisk":false' in prompt:
    assert "codex.ts" in prompt
    print('{"approved":true,"summary":"Order validation added.","message":"feat: validate order","review":"Review OK","lowRisk":false}')
    sys.exit()
if "QA_CHAT_2" in prompt:
    if "QA_ANSWER_1" not in prompt or "QA_PRIVATE_FILE" in prompt:
        sys.exit(4)
    print("QA_ANSWER_2")
    sys.exit()
if "QA_CHAT_1" in prompt:
    if "QA_PRIVATE_FILE" not in prompt or "chat-secret" in prompt or "const port" in prompt:
        sys.exit(5)
    print("QA_ANSWER_1 · **Order lookup**\n\n```ts\nconst order = getOrder(101);\n```\n")
    print("[link](https://example.invalid) ![icon](https://example.invalid/img) token=reply-secret")
    sys.exit()
if "QA_BATCH" in prompt and "BATCH_READY" not in prompt:
    print("BATCH_READY", flush=True)
    time.sleep(60)
if "QA_CANCEL" in prompt:
    print("waiting", flush=True)
    time.sleep(30)
if ".qa-workbench.local" in Path.cwd().parts and (Path.cwd() / ".git").is_file():
    result = Path(f"{name}.ts")
    if "QA_REVISION" in prompt:
        assert result.is_file()
        Path("revision.txt").write_text("feedback incorporated\n")
    result.write_text(f"export const agent = '{name}';\n")
    print(f"已写入 {result.name}", flush=True)
    print("Verified in linked checkout")
elif "8080" in prompt and "8081" in prompt and "<<<<<<<" in prompt:
    print("const port = 9080;")
elif "SQL" in prompt:
    print("SELECT 1 AS result;")
else:
    print("Check src/order.ts:9 and run node --test.")

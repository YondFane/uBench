#!/usr/bin/python3
"""Test standard input, launch directory, Unicode, and process cancellation.
测试标准输入、启动目录、Unicode 和进程取消。
"""

import os
import sys
import time
from pathlib import Path

if "--version" in sys.argv:
    print("workbench-qa 1")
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
    if not pending.exists():
        pending.write_text("changed before quit\n")
        print("READY_RESTART", flush=True)
        time.sleep(60)
    elif pending.read_text() != "changed before quit\n":
        sys.exit(3)
if "QA_ANALYSIS_ONLY" in prompt:
    print("Read-only analysis complete.")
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

#!/usr/bin/python3
"""Test standard input, launch directory, Unicode, and process cancellation.
测试标准输入、启动目录、Unicode 和进程取消。
"""

import base64
import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

def controls_server():
    # A fenced test peer exercises live requests, early frames, transport loss and reuse.
    # 隔离测试端验证轮中请求、早到事件、连接中断和复用。
    base = Path(__file__).resolve().parents[1]
    thread = "10210110-1111-4921-b812-123456789012"
    turn = ""
    model = "qa-live"
    auto = "threads_review-" in __file__
    queue = "threads_queue-" in __file__
    full = False
    reviewer = "auto_review" if auto else "user"
    def emit(**event):
        print(json.dumps(event), flush=True)

    def notification(method, **fields):
        emit(method=method, params={"threadId": thread, "turnId": turn, **fields})

    def message(text, phase="final_answer"):
        notification("item/completed", item={"id": phase, "type": "agentMessage", "phase": phase, "text": text})

    def end(status="completed"):
        notification("turn/completed", turn={"id": turn, "status": status})

    for line in sys.stdin:
        row = json.loads(line)
        method, params, key = row.get("method"), row.get("params", {}), row.get("id")
        if method == "initialize":
            emit(id=key, result={"userAgent": "qa"})
        elif method == "model/list":
            emit(id=key, result={"data": [{"id": model, "model": model, "displayName": "QA Live", "isDefault": True}]})
        elif method == "config/read":
            emit(id=key, result={"config": {"model": model}})
        elif method in ("thread/start", "thread/resume"):
            if queue and method == "thread/resume":
                assert params["threadId"] == thread and (base / "interrupted").read_text() == "review"
                assert params["sandbox"] == "danger-full-access" and params["approvalPolicy"] == "never"
                full = True
                emit(id=key, result={"thread": {"id": thread}, "cwd": str(Path.cwd()),
                                    "sandbox": {"type": "dangerFullAccess"}, "model": model,
                                    "serviceTier": "default", "approvalPolicy": "never"})
                continue
            assert params["approvalPolicy"] == "on-request"
            assert params["sandbox"] == ("workspace-write" if auto else "read-only")
            assert params["approvalsReviewer"] == reviewer
            assert params["serviceTier"] == "default"
            if method == "thread/resume":
                assert params["threadId"] == thread
                attempts = base / "resume.log"
                with attempts.open("a") as log:
                    print(key, file=log)
                if len(attempts.read_text().splitlines()) <= 3:
                    emit(id=key, error={"code": -32600, "message": f"thread {thread} already has an active writer"})
                    continue
            emit(id=key, result={"thread": {"id": thread}, "cwd": str(Path.cwd()),
                                "sandbox": {"type": "workspaceWrite" if auto else "readOnly"},
                                "approvalsReviewer": reviewer, "model": model,
                                "serviceTier": "default", "approvalPolicy": "on-request"})
        elif method == "turn/start":
            turn = params["input"][0]["text"].strip().splitlines()[-1]
            assert params["threadId"] == thread
            with (base / "turns.log").open("a") as f:
                f.write(turn + " " + str(os.getpid()) + "\n")
            message("Checking the workspace", "commentary")
            emit(id=key, result={"turn": {"id": turn}})
            notification("thread/tokenUsage/updated", tokenUsage={"last": {"totalTokens": 84000},
                         "total": {"totalTokens": 480000}, "modelContextWindow": 200000})
            if full:
                assert params["approvalPolicy"] == "never" and "review" not in turn
                if turn in ("first", "last"):
                    message("DONE_" + turn)
                    end()
                else:
                    assert "中断处" in turn or "interruption" in turn
            elif "threads_images-" in __file__:
                count = len((base / "turns.log").read_text().splitlines())
                assert "data:image" not in params["input"][0]["text"]
                if count < 3:
                    assert len(params["input"]) == 2
                    image = params["input"][1]
                    assert image["type"] == "image" and image["url"].startswith("data:image/png;base64,")
                    png = base64.b64decode(image["url"].split(",")[1], validate=True)
                    assert png.startswith(bytes.fromhex("89504e470d0a1a0a"))
                    assert ("Explain the spike" in turn) == (count == 2)
                    for event in ("item/started", "item/completed"):
                        notification(event, item={"type": "userMessage", "id": "request", "content": params["input"]})
                    if count == 1:
                        assert Path.cwd().resolve() == (base / "order-service").resolve()
                        command = ["git", "switch", "-c", "qa-picture"]
                        subprocess.run(command, check=True, capture_output=True)
                        notification("item/completed", item={"type": "commandExecution", "id": "switch",
                                     "status": "completed", "command": " ".join(command), "exitCode": 0})
                    message("IMAGE_ONLY" if count == 1 else "WITH_TEXT")
                else:
                    assert len(params["input"]) == 1 and turn == "continue"
                    steers = 0
                    continue
                end()
            elif auto:
                assert params["approvalsReviewer"] == reviewer and params["approvalPolicy"] == "on-request"
                notification("thread/tokenUsage/updated", tokenUsage={"last": {"totalTokens": 180000},
                             "modelContextWindow": 200000})
                notification("item/autoApprovalReview/completed", reviewId="checked", startedAtMs=1,
                             completedAtMs=2, review={"status":"denied","rationale":"Check scope"},
                             action={"type":"command","source":"unifiedExec","command":"git status","cwd":str(Path.cwd())})
            elif turn == "review":
                emit(id=701, method="item/commandExecution/requestApproval",
                     params={"turnId": turn, "threadId": thread, "reason": "Inspect changes",
                             "command": "git diff --stat", "cwd": str(Path.cwd())})
            elif "Inspect the configuration" in turn or "检查配置文件" in turn:
                notification("item/started", item={"id": "read", "type": "commandExecution", "command": "cat server.js"})
            elif turn == "recover":
                return
            elif turn == "continue":
                message("RESUMED")
                end()
            elif turn == "writer":
                message("[WRITER_READY](./server.js#L1)")
                end()
        elif method == "thread/approveGuardianDeniedAction":
            event = params["event"]
            assert auto and params["threadId"] == thread
            assert event["turn_id"] == turn and event["id"] == "checked"
            assert event["action"] == {"type":"command","source":"unified_exec","command":"git status","cwd":str(Path.cwd())}
            emit(id=key, result={})
            notification("thread/tokenUsage/updated", tokenUsage={"last":{"totalTokens":12000},
                         "modelContextWindow":200000})
            message("APPROVED_ONCE")
            end()
        elif key == 701:
            assert row["result"] == {"decision": "accept"}
            emit(id=702, method="item/tool/requestUserInput", params={
                "turnId": turn, "threadId": thread, "questions": [
                    {"id": "language", "question": "Documentation language?", "options": [{"label": "Chinese"}, {"label": "English"}]}]})
        elif key == 702:
            assert row["result"]["answers"]["language"]["answers"] == ["Chinese"]
            message("Waiting for your changes", "commentary")
            for index, code in enumerate([0, None, 0, 0, 1, 0, 0, 1, 1, 0]):
                script = ["git status", "Get-ChildItem; node --test tests/*.test.mjs", "git branch"][min(index, 2)]
                output = "Fixture error" if code else ""
                if index == 4:
                    script = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; @'\nimport 'lossless-json'\n'@ | node --input-type=module"
                    output = r"Error: EPERM: operation not permitted, open 'C:\Temp\repo\node_modules\.pnpm\lossless-json@4.3.4\node_modules\lossless-json\lib\esm\types.js'"
                if index == 7:
                    script = "Get-ChildItem; missing.exe"
                    output = "FullyQualifiedErrorId : CommandNotFoundException"
                notification("item/started" if code is None else "item/completed", item={
                    "id": f"check-{index}", "type": "commandExecution",
                    "command": rf'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -Command "{script}"',
                    "exitCode": code, "durationMs": 125 if code is not None else None,
                    "aggregatedOutput": output,
                })
            for index, script in enumerate(["rg missing src", "git diff --quiet", "pnpm test"]):
                notification("item/completed", item={
                    "id": f"probe-{index}", "type": "commandExecution",
                    "command": f"pwsh -NoProfile -Command '{script}'",
                    "exitCode": 1 if index < 2 else None, "durationMs": 25,
                    "status": "failed" if index < 2 else "declined",
                })
            for attempt in range(2, 6):
                notification("error", willRetry=True, error={"message": f"Reconnecting... {attempt}/5 (timeout)"})
            notification("item/commandExecution/outputDelta", itemId="check-1", delta="Working")
            # Resume only once the WebView has opened the details, regardless of screenshot speed.
            # 等界面展开明细后再恢复，避免截图速度影响事件顺序。
            for _ in range(600):
                if '"retryDetailsOpen":true' in (base / "trace.jsonl").read_text():
                    break
                time.sleep(0.1)
            else:
                raise TimeoutError("Retry details did not open")
            notification("item/agentMessage/delta", itemId="next", delta="Connection restored")
            notification("item/completed", item={"id": "next", "type": "agentMessage", "phase": "commentary", "text": "Connection restored"})
        elif method == "turn/steer":
            if "threads_images-" in __file__:
                assert params["threadId"] == thread and params["expectedTurnId"] == turn == "continue"
                parts = params["input"]
                assert len(parts) == steers + 1
                if steers:
                    assert parts[0]["type"] == "text" and parts[0]["text"] == "check the spike"
                assert parts[-1]["type"] == "image" and parts[-1]["url"].startswith("data:image/png;base64,")
                emit(id=key, result={"turnId": turn})
                steers += 1
                if steers == 2:
                    message("IMAGES_STEERED")
                    end()
                continue
            if queue:
                assert full
            assert params["expectedTurnId"] == turn and params["input"][0]["text"] == "include tests"
            emit(id=key, result={"turnId": turn})
            time.sleep(0.25)
            message("STEERED")
            notification("item/completed", item={"id": "cmd", "type": "commandExecution", "command": "git status", "exitCode": 0})
            end()
        elif method == "turn/interrupt":
            assert params["turnId"] == turn
            (base / "interrupted").write_text(turn)
            emit(id=key, result={})
            end("interrupted")
        elif method == "thread/read":
            assert params["threadId"] == thread
            emit(id=key, result={"thread": {"id": thread, "turns": [
                {"id": "recover", "status": "completed", "items": [
                    {"id": "answer", "type": "agentMessage", "phase": "final_answer", "text": "RESTORED"}]}]}})


if "threads_images-" in __file__ and "fork" in sys.argv:
    assert Path(__file__).name == "QA Codex"
    assert sys.argv[1:] == ["--profile", "QA local", "fork", "10210110-1111-4921-b812-123456789012"]
    with Path("qa-fork.txt").open("a") as output:
        print(sys.argv[-1], file=output)
    time.sleep(90)
    sys.exit()

if "app-server" in sys.argv and ("threads_queue-" in __file__ or "threads_images-" in __file__ or "threads_controls-" in __file__ or "threads_review-" in __file__ or
        ("threads-" in __file__ and (Path(__file__).resolve().parent / "structured").exists())):
    controls_server()
    sys.exit()

if "app-server" in sys.argv:
    # Exercise the exec-only fallback without reading a prompt.
    # 不读取提示词，验证仅支持 exec 的兼容路径。
    sys.exit(2)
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
    if ".qa-workbench.local" in __file__ and "threads-" in __file__:
        model.update(
            display_name="QA Model",
            additional_speed_tiers=["fast"],
            supported_reasoning_levels=[
                {"effort": level} for level in ["low", "medium", "high", "max"]
            ],
        )
    print(json.dumps({"models": [model]}))
    sys.exit()
prompt = sys.stdin.read()
name = Path(sys.argv[0]).name
if not prompt.strip():
    sys.exit(2)
if Path.cwd().parent.name.startswith("threads-") and ".qa-workbench.local" in Path.cwd().parts:
    assert name == "codex" and "--json" in sys.argv and (Path.cwd() / ".git").is_dir()
    thread = "41f44a47-d570-4ec4-b3aa-a4d6d9be8105"
    def emit(kind, **fields):
        print(json.dumps({"type": kind, **fields}), flush=True)
    emit("thread.started", thread_id=thread)
    emit("turn.started")
    chinese = "本次问题" in prompt
    note = (
        "我先检查项目配置和工作目录。"
        if chinese
        else "I’ll check the project settings and working directory."
    )
    emit("item.completed", item={"type": "agent_message", "id": "note", "text": note})
    commands = [
        ("git status --short", "M server.js\nTOKEN=QA_PRIVATE_COMMAND\n" + "sample output\n" * 240),
        ("node --version", "v22.18.0"),
        ("git branch --show-current", "release"),
    ]
    for i, (command, output) in enumerate(commands):
        record = {"type": "command_execution", "id": str(i), "command": command}
        emit("item.started", item=record)
        emit("item.completed", item={
            **record, "exit_code": 0, "duration_ms": 35 + i * 230, "aggregated_output": output
        })
    read = {"type": "command_execution", "id": "read", "command": "cat server.js"}
    emit("item.started", item=read)
    if "Inspect the configuration" in prompt or "检查配置文件" in prompt:
        time.sleep(60)
    elif "Configure the server port" in prompt or "支持通过环境变量配置端口" in prompt:
        assert "workspace-write" in sys.argv and "resume" not in sys.argv
        assert {"qa-model", 'service_tier="fast"', "model_reasoning_effort=max"} <= set(sys.argv)
        assert "const port = 3000" in prompt
        Path("server.js").write_text("const port = Number(process.env.PORT || 3000);\n")
        Path("PORT.md").write_text(
            ("# 服务端口配置\n\n设置环境变量 `PORT` 可修改启动端口。默认端口为 **3000**。\n\n## 临时启动\n\n" if chinese
             else "# Server port\n\nSet `PORT` to override the default port of **3000**.\n\n## Run locally\n\n")
            + "```sh\nPORT=8080 node server.js\n```\n\n[server.js](server.js#L1)\n"
            + ("\n| 业务模块 | 实例 | 端口 | 环境变量 | 协议 | 网络范围 | 检查路径 | 超时 | 重试次数 |\n" if chinese
               else "\n| Service | Instance | Port | Variable | Protocol | Scope | Health check | Timeout | Retries |\n")
            + "| --- | --- | --- | --- | --- | --- | --- | --- | --- |\n"
            + "".join(f"| {'订阅刷新' if chinese else 'Refresh'} | api-{i} | {3000+i} | `PORT` | HTTP | localhost | /health | 10s | 3 |\n" for i in range(24))
        )
        answer = "已修改 `server.js`，启动时读取 **PORT**，未设置时仍使用 `3000`。\n\n[查看《服务端口配置.md》](./PORT.md)" if chinese else "The server now reads **PORT** and falls back to `3000`. [View PORT.md](./PORT.md)"
    else:
        assert "resume" in sys.argv and thread in sys.argv
        # The legacy conversation uses exec. A new Ask conversation requires App Server.
        # 旧会话使用 exec，新建的请我批准会话需要 App Server。
        (Path(__file__).resolve().parent / "structured").touch()
        answer = "在项目根目录运行 `PORT=8080 node server.js`，仅对这次启动生效。" if chinese else "Use `PORT=8080 node server.js` to override the port."
    emit("item.completed", item={**read, "exit_code": 0, "aggregated_output": "const port = 3000;"})
    emit("item.completed", item={"type":"agent_message","text":answer})
    emit("turn.completed")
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
if "QA_CANCEL" in prompt:
    print("waiting", flush=True)
    time.sleep(30)
if "8080" in prompt and "8081" in prompt and "<<<<<<<" in prompt:
    print("const port = 9080;")
elif "SQL" in prompt:
    print("SELECT 1 AS result;")
else:
    print("Check src/order.ts:9 and run node --test.")

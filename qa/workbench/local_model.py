"""Run installed CLIs against deterministic model responses on loopback.
使用本机回环地址的固定模型响应检查已安装的 CLI。
"""

import json
import os
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer, ThreadingHTTPServer
from pathlib import Path
from threading import Thread


class Plan(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/v1/responses" or self.headers.get("Authorization"):
            self.send_error(400)
            return
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        content = json.dumps(data["input"], ensure_ascii=False)
        if "QA_LOOPBACK" not in content:
            self.send_error(400)
            return
        self.server.requests += 1
        text = "QA_RESULT · one local response" if "QA_PLAN" in content else "QA_PLAN · 步骤一"
        if self.server.requests == self.server.expected:
            # Only a resumed thread has a prior assistant turn, even when the prompt quotes the summary.
            # 即使提示词引用了摘要，也只有恢复原会话才会包含上一轮助手消息。
            resumed = any(
                item.get("role") == "assistant" and "QA_RESULT" in json.dumps(item)
                for item in data["input"]
            )
            text = "QA_SESSION_RESTORED" if resumed else "QA_NEW_SESSION"
        message = {
            "id": "msg_qa",
            "type": "message",
            "role": "assistant",
            "status": "completed",
            "content": [{"type": "output_text", "text": text, "annotations": []}],
        }
        events = [
            {"type": "response.created", "response": {"id": "resp_qa", "status": "in_progress"}},
            {
                "type": "response.output_item.added",
                "output_index": 0,
                "item": {**message, "content": [], "status": "in_progress"},
            },
            {
                "type": "response.output_text.delta",
                "item_id": "msg_qa",
                "content_index": 0,
                "output_index": 0,
                "delta": text,
            },
            {"type": "response.output_item.done", "output_index": 0, "item": message},
            {
                "type": "response.completed",
                "response": {
                    "id": "resp_qa",
                    "status": "completed",
                    "model": data["model"],
                    "output": [message],
                },
            },
        ]
        if "QA_PUBLIC_STEPS" in content and self.server.requests == 1:
            note = {**message, "id": "msg_note", "phase": "commentary",
                    "content": [{"type": "output_text", "text": "QA_CHECKING", "annotations": []}]}
            for event in events[1:-1]:
                event["output_index"] = 1
            events[1:1] = [
                {"type": "response.output_item.added", "output_index": 0,
                 "item": {**note, "status": "in_progress", "content": []}},
                {"type": "response.output_text.delta", "item_id": "msg_note",
                 "content_index": 0, "output_index": 0, "delta": "QA_CHECKING"},
                {"type": "response.output_item.done", "output_index": 0, "item": note},
            ]
            events[-1]["response"]["output"].insert(0, note)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for i, event in enumerate(events):
            body = json.dumps({**event, "sequence_number": i}, ensure_ascii=False)
            self.wfile.write(f"event: {event['type']}\ndata: {body}\n\n".encode())
            self.wfile.flush()


def install_wrapper(folder, env, client):
    variable = "UBENCH_QA_" + client.upper()
    executable = Path(os.environ[variable]).resolve(strict=True)
    if not executable.is_file() or not os.access(executable, os.X_OK):
        raise RuntimeError(f"{variable} must be an installed executable")
    wrapper = folder / "bin" / client
    # Copy the path to the wrapper. Keep external executables and credentials out of the test source tree.
    # 包装程序只引用可执行文件路径，不向项目源码目录复制外部程序或凭据。
    wrapper.write_text(
        "#!/usr/bin/python3\nimport os,sys\n"
        + f"os.execv({str(executable)!r},[{client!r},*sys.argv[1:]])\n"
    )
    wrapper.chmod(0o700)
    env.update(
        NO_PROXY="127.0.0.1",
        HTTPS_PROXY="http://127.0.0.1:9",
        HTTP_PROXY="http://127.0.0.1:9",
    )


@contextmanager
def local_codex(folder, env, enabled, expected=5):
    if not enabled:
        yield
        return
    install_wrapper(folder, env, "codex")
    config = folder / "codex"
    config.mkdir(mode=0o700)
    env["CODEX_HOME"] = str(config)
    with HTTPServer(("127.0.0.1", 0), Plan) as server:
        server.requests = 0
        server.expected = expected
        (config / "config.toml").write_text(f"""
model_provider = "workbench_qa"
model = "gpt-5"
check_for_update_on_startup = false

[model_providers.workbench_qa]
name = "Local QA"
base_url = "http://127.0.0.1:{server.server_port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0

[analytics]
enabled = false
""")
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield
        finally:
            server.shutdown()
        assert server.requests == expected


class Completions(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/v1/chat/completions" or self.headers.get("Authorization") not in (
            None,
            "Bearer fixture",
        ):
            self.send_error(400)
            return
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        messages = data["messages"]
        content = json.dumps(messages, ensure_ascii=False)
        if "QA_LOOPBACK" not in content or not data.get("stream"):
            self.send_error(400)
            return
        main = bool(data.get("tools"))
        ready = "QA_PLAN" in content
        completed = any(msg.get("role") == "tool" for msg in messages)
        write = main and ready and "QA_WORKTREE_WRITE" in content and not completed
        if main:
            self.server.requests += 1
        if write:
            self.server.writes += 1
            # Request a single relative file in the disposable task checkout.
            # 仅在临时任务工作目录中请求一个使用相对路径的文件。
            args = {"filePath": "ubench-qa-local.txt", "content": "QA generated example."}
            tool = {
                "index": 0,
                "id": "call-1",
                "type": "function",
                "function": {"name": "write", "arguments": json.dumps(args)},
            }
            item = {"role": "assistant", "tool_calls": [tool]}
        else:
            text = "QA_RESULT · one local response" if ready else "QA_PLAN · 步骤一"
            item = {"role": "assistant", "content": text if main else "Local QA"}
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for delta in (item, {}):
            reason = "tool_calls" if write else "stop"
            choice = {"index": 0, "delta": delta, "finish_reason": None if delta else reason}
            reply = {
                "id": "chatcmpl-qa",
                "object": "chat.completion.chunk",
                "created": 1,
                "model": "fixture",
                "choices": [choice],
            }
            self.wfile.write(f"data: {json.dumps(reply)}\n\n".encode())
        self.wfile.write(b"data: [DONE]\n\n")


@contextmanager
def local_opencode(folder, env, enabled):
    if not enabled:
        yield
        return
    install_wrapper(folder, env, "opencode")
    config = folder / "opencode.json"
    env.update(
        OPENCODE_CONFIG=str(config),
        OPENCODE_DISABLE_MODELS_FETCH="true",
        OPENCODE_DISABLE_AUTOUPDATE="true",
        OPENCODE_DISABLE_LSP_DOWNLOAD="true",
        OPENCODE_DISABLE_DEFAULT_PLUGINS="true",
        OPENCODE_DISABLE_TERMINAL_TITLE="true",
    )
    with ThreadingHTTPServer(("127.0.0.1", 0), Completions) as server:
        server.requests = server.writes = 0
        settings = {
            "model": "local/fixture",
            "small_model": "local/fixture",
            "enabled_providers": ["local"],
            "autoupdate": False,
            "provider": {
                "local": {
                    "npm": "@ai-sdk/openai-compatible",
                    "name": "Loopback",
                    "options": {
                        "baseURL": f"http://127.0.0.1:{server.server_port}/v1",
                        "apiKey": "fixture",
                    },
                    "models": {"fixture": {"name": "fixture"}},
                }
            },
        }
        config.write_text(json.dumps(settings))
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield
        finally:
            server.shutdown()
        assert (server.requests, server.writes) == (5, 1), (server.requests, server.writes)

"""Loopback-only Streamable HTTP fixture with split SSE frames.
仅供回环测试的 Streamable HTTP 服务，拆分 SSE 帧。
"""

import json
import time
from http.server import BaseHTTPRequestHandler


class McpEndpoint(BaseHTTPRequestHandler):
    def empty(self, code):
        self.send_response(code)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_DELETE(self):
        assert self.path == "/mcp"
        session = self.headers["Mcp-Session-Id"]
        assert session in self.server.sessions
        self.server.sessions.remove(session)
        self.server.events.append("close")
        self.empty(204)

    def do_POST(self):
        if self.path != "/mcp":
            self.empty(404)
            return
        assert "text/event-stream" in self.headers["Accept"]
        assert not self.headers.get("Authorization")
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        method = body["method"]
        self.server.events.append(method)
        session = self.headers.get("Mcp-Session-Id")
        send_session = False
        if method == "initialize":
            assert not session
            session = f"fixture-{len(self.server.events)}"
            self.server.sessions.add(session)
            send_session = True
            result = {
                "protocolVersion": "2025-06-18",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "QA HTTP", "version": "1.0"},
            }
        else:
            assert session in self.server.sessions
            assert self.headers["Mcp-Protocol-Version"] == "2025-06-18"
            if method == "notifications/initialized":
                self.empty(202)
                return
            if method == "tools/list":
                result = {
                    "tools": [
                        {
                            "name": "lookup",
                            "inputSchema": {"type": "object"},
                            "annotations": {"readOnlyHint": True},
                        }
                    ]
                }
            else:
                assert method == "tools/call" and body["params"]["name"] == "lookup"
                args = body["params"]["arguments"]
                if args.get("wait"):
                    # Hold the connection until cancellation closes the session.
                    # 等待取消操作关闭会话后再结束连接。
                    started = time.monotonic()
                    while session in self.server.sessions and time.monotonic() - started < 8:
                        time.sleep(0.05)
                    return
                assert args == {"order": 102}
                result = {
                    "content": [{"type": "text", "text": "order-102"}],
                    "token": "fixture-http-secret",
                }
        reply = json.dumps({"jsonrpc": "2.0", "id": body["id"], "result": result}).encode()
        self.send_response(200)
        if send_session:
            self.send_header("Mcp-Session-Id", session)
        if method == "tools/list":
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.end_headers()
            self.wfile.write(
                b':heartbeat\r\n\r\ndata: {"jsonrpc":"2.0","method":"notifications/message"}\r\n\r\ndata: '
                + reply[:16]
            )
            self.wfile.flush()
            self.wfile.write(reply[16:] + b"\r\n\r\n")
        else:
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(reply)))
            self.end_headers()
            self.wfile.write(reply)

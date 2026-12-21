"""Local MCP fixture for the isolated desktop suite.
隔离桌面测试专用的本地 MCP 服务。
"""

import json
import sys

for line in sys.stdin:
    request = json.loads(line)
    if "id" not in request:
        continue
    method = request["method"]
    if method == "initialize":
        result = {
            "protocolVersion": "2025-06-18",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "Worktree inspector", "version": "1"},
        }
    elif method == "tools/list":
        result = {
            "tools": [
                {
                    "name": "lookup",
                    "inputSchema": {"type": "object"},
                    "description": "Read order",
                    "annotations": {"readOnlyHint": True},
                },
                {"name": "update", "inputSchema": {"type": "object"}, "description": "Write order"},
            ]
        }
    elif method == "tools/call":
        assert request["params"]["name"] == "lookup"
        assert request["params"]["arguments"] == {"order": 101}
        result = {"content": [{"type": "text", "text": "order-101"}], "password": "fixture-private"}
    else:
        raise AssertionError(method)
    print(json.dumps({"jsonrpc": "2.0", "id": request["id"], "result": result}), flush=True)

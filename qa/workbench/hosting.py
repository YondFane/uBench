#!/usr/bin/python3
"""Offline GitHub and GitLab CLI fixtures for desktop navigation.
供桌面导航测试使用的离线 GitHub 和 GitLab 命令行工具。
"""

import json
import sys
from pathlib import Path


def read(program, args):
    if program == "gh":
        if args[:2] == ["repo", "view"]:
            return {"parent": None}
        if args[:2] == ["run", "list"]:
            return [
                {
                    "databaseId": 821,
                    "workflowName": "Desktop checks",
                    "status": "completed",
                    "conclusion": "success",
                    "headBranch": "release",
                    "headSha": "c0ffeec0ffee",
                }
            ]
        if args[:2] == ["run", "view"]:
            return {
                "jobs": [
                    {
                        "databaseId": 1001,
                        "name": "Test Desktop",
                        "status": "completed",
                        "conclusion": "success",
                    }
                ]
            }
        if args[:2] == ["issue", "list"]:
            return [{"number": 100, "title": "Test order service", "state": "OPEN"}]
    if program == "glab":
        assert args[:5] == ["api", "--hostname", "gitlab.com", "--method", "GET"]
        assert args[5].startswith("projects/team%2Fsub%2Forder/")
        path = args[5].split("?")[0].split("/", 2)[2]
        item = {
            "iid": 55,
            "title": "Order summary",
            "state": "opened",
            "source_branch": "fix/order",
            "target_branch": "release",
            "description": "Update **order** info",
            "labels": ["review"],
            "head_pipeline": {"status": "success"},
            "author": {"username": "QA"},
        }
        if path in ("issues", "merge_requests"):
            return [item]
        if path == "merge_requests/55":
            return item
        if path.endswith("/notes"):
            return [{"id": 51, "body": "Ready for review."}]
        if path.endswith("/diffs"):
            return [
                {
                    "new_path": "src/order.ts",
                    "old_path": "src/order.ts",
                    "diff": "@@ -1,1 +1,1 @@\n-const rev=1;\n+const rev=2;\n",
                }
            ]
        if path == "pipelines":
            return [{"id": 456, "ref": "fix/order", "status": "running", "sha": "fffacfffac"}]
        if path == "pipelines/456/jobs":
            return [{"id": 655, "name": "Verify orders", "status": "running"}]
    raise ValueError("Unexpected operation")


print(json.dumps(read(Path(sys.argv[0]).name, sys.argv[1:])))

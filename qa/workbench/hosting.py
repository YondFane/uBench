#!/usr/bin/python3
"""Offline GitHub and GitLab CLI fixtures for desktop navigation.
供桌面导航测试使用的离线 GitHub 和 GitLab 命令行工具。
"""

import json
import subprocess
import sys
from pathlib import Path


def read(program, args):
    if program == "gh":
        folder = Path(__file__).resolve().parents[1]
        receipt = folder / "offline-post.json"
        retry = folder / "offline-retry.json"
        dispatch = folder.name.startswith("dispatch-")
        if args[:3] == ["api", "--method", "POST"]:
            assert args[3].startswith("repos/fixture/order/") and args[4:] == ["--input", "-"]
            assert Path.cwd() == folder / "order-service" and folder.name.startswith(
                ("publish-", "tag-", "dispatch-")
            )
            destination = retry if dispatch and receipt.exists() else receipt
            with destination.open("x") as output:
                json.dump(
                    [args[3].removeprefix("repos/fixture/order/"), json.load(sys.stdin)], output
                )
            return {"ok": True}
        if len(args) == 2 and args[0] == "api":
            path = args[1].removeprefix("repos/fixture/order/")
            head = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
            if path == "git/ref/heads/release":
                return {"object": {"sha": head}}
            if path == "git/matching-refs/tags/uBench-v0.1.0":
                if folder.name.startswith("dispatch-") or receipt.exists():
                    return [{"ref": "refs/tags/uBench-v0.1.0", "object": {"sha": head}}]
                return []
            if path == "git/matching-refs/tags/v0.1.0":
                return []
            if path == f"actions/runs?head_sha={head}&per_page=30":
                releases = []
                if dispatch and receipt.exists():
                    releases.append(
                        {
                            "id": 2,
                            "name": "QA release",
                            "status": "completed",
                            "path": ".github/workflows/uterm-release.yml",
                            "conclusion": "failure",
                            "event": "workflow_dispatch",
                            "head_sha": head,
                            "head_branch": "release",
                            "created_at": "2026-01-10T10:02:00Z",
                            "updated_at": "2026-01-10T10:04:00Z",
                            "html_url": "https://github.com/fixture/order/actions/runs/2",
                        }
                    )
                return {
                    "total_count": len(releases) + 1,
                    "workflow_runs": [
                        *releases,
                        {
                            "id": 1,
                            "name": "QA checks",
                            "status": "completed",
                            "path": ".github/workflows/uterm.yml",
                            "conclusion": "success",
                            "event": "push",
                            "head_sha": head,
                            "head_branch": "release",
                            "created_at": "2026-01-10T10:00:00Z",
                            "updated_at": "2026-01-10T10:01:00Z",
                            "html_url": "https://github.com/fixture/order/actions/runs/1",
                        }
                    ],
                }
            if path == "releases?per_page=20":
                if receipt.exists() and (not dispatch or retry.exists()):
                    return [
                        {
                            "tag_name": "v0.1.0"
                            if folder.name.startswith("publish-")
                            else "uBench-v0.1.0",
                            "draft": False,
                            "published_at": "2026-01-10T10:01:00Z",
                            "assets": [{"name": "local-only.zip", "size": 2048}],
                        }
                    ]
                return [
                    {
                        "tag_name": "v0.0.9",
                        "draft": False,
                        "published_at": "2025-12-20T10:00:00Z",
                        "html_url": "https://github.com/fixture/order/releases/tag/v0.0.9",
                    }
                ]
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

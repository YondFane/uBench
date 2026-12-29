"""Exercise an isolated Linux desktop build using generated local projects.
使用生成的本地项目测试隔离的 Linux 桌面构建。
"""

import argparse
import hashlib
import json
import os
import pwd
import shutil
import socket
import subprocess
import tempfile
import time
from contextlib import contextmanager
from functools import partial
from http.server import BaseHTTPRequestHandler, SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from local_model import local_codex

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / ".qa-workbench.local"
BINARY = WORK / "test-ui"
IDENTIFIER = "sh.ubench.qa.workbench"


def build():
    app = WORK / "app"
    files = subprocess.check_output(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
        cwd=ROOT,
    )
    for name in files.decode().split("\0"):
        if not name or not (ROOT / name).is_file():
            continue
        source = ROOT / name
        destination = app / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        if not destination.exists() or source.read_bytes() != destination.read_bytes():
            shutil.copyfile(source, destination)

    def inject(name, source, replacement):
        path = app / name
        text = path.read_text()
        if text.count(source) != 1:
            raise ValueError("Unexpected entry point in " + name)
        path.write_text(text.replace(source, replacement))

    inject(
        "src/main.tsx",
        "suppressBrowserContextMenu(window);",
        'import { launch } from "../qa/workbench/check.mjs";\n'
        "launch().then(() => {\nsuppressBrowserContextMenu(window);",
    )
    # Exercise title bar geometry in WebKit. Native window behavior still requires its own OS.
    # 在 WebKit 中验证标题栏位置，原生窗口行为仍需在对应操作系统上验证。
    for variable, platform in (("windowsTitlebar", "windows"), ("macos", "macos")):
        anchor = f"const {variable} = runtime"
        inject(
            "src/App.tsx",
            anchor,
            f'const {variable} = window.qaTitle ? window.qaTitle === "{platform}" : runtime',
        )
    with (app / "src/main.tsx").open("a") as main:
        main.write("\n});\n")
    inject(
        "src-tauri/src/main.rs",
        "mod agent_install;",
        'include!("../../qa/workbench/probe.rs");\nmod agent_install;',
    )
    inject(
        "src-tauri/src/main.rs",
        "            runtime_info,",
        "            qa_settings, qa_reader_windows, qa_event, qa_resize, qa_right_click, qa_finish, runtime_info,",
    )
    # Use the offline fixture for repository browsing even if gh is installed.
    # 即使已安装 gh，浏览托管仓库时也只使用离线测试程序。
    inject(
        "src-tauri/src/github.rs",
        'Command::new("gh")',
        'Command::new(std::path::PathBuf::from(std::env::var_os("UBENCH_QA_OUTPUT").unwrap()).join("bin/gh"))',
    )
    config = {
        "identifier": IDENTIFIER,
        "build": {"beforeBuildCommand": "../../node_modules/.bin/vite build"},
    }
    subprocess.run(
        [
            "node",
            ROOT / "node_modules/@tauri-apps/cli/tauri.js",
            "build",
            "--no-bundle",
            "--debug",
            "--ci",
            "--config",
            json.dumps(config),
            "--",
            "--locked",
        ],
        cwd=app,
        check=True,
    )
    target = Path(os.getenv("CARGO_TARGET_DIR", app / "src-tauri/target"))
    shutil.copy2(target / "debug/ubench", WORK / "test-ui-next")
    os.replace(WORK / "test-ui-next", BINARY)


def project(parent, name, changes, lines=2000, varied=False):
    path = parent / name
    path.mkdir()

    def git(*args):
        subprocess.run(["git", *args], cwd=path, check=True, stdout=subprocess.DEVNULL)

    git("init", "-b", "release")
    git("config", "user.name", "QA")
    git("config", "user.email", "workbench@example.invalid")
    (path / "package.json").write_text(json.dumps({"name": "order-service", "version": "0.1.0"}))
    (path / "server.js").write_text("const port = 1337;\n")
    (path / "order.test.mjs").write_text(
        'import test from "node:test";\n'
        'import assert from "node:assert/strict";\n'
        'test("read order", () => assert.equal(100 + 1, 101));\n'
    )
    (path / "src").mkdir()

    def source_line(i, revision):
        suffix = ""
        if varied:
            suffix = " // " + "订单 lookup " * ((i * 13 + revision) % 10)
        return f"export const value{i} = calculate({i}, {revision});{suffix}\n"

    ignored_fixture = parent.name.startswith(("threads_spaces-", "extensions-")) and changes
    if ignored_fixture:
        target = path / "target/classes"
        target.mkdir(parents=True)
        (target / "App.class").write_bytes(b"compiled")
    for revision in range(3 if changes else 2):
        (path / "src/order.ts").write_text("".join(source_line(i, revision) for i in range(lines)))
        if revision < 2:
            git("add", ".")
            git("commit", "-m", f"Order lookup {revision}")
    if changes:
        (path / "server.js").write_text("const port = 3000;\n")
        (path / "README.md").write_text("# Local order API\n")
    if ignored_fixture:
        (target / "App.class").unlink()
        (path / ".gitignore").write_text("target/\n")
    if parent.name.startswith("history_graph-") and name == "order-service":
        # Each integration commit has a different first parent 140 rows below it.
        # 每个集成提交都有一个位于其下方 140 行的不同第一父提交。
        commands = []
        for n in range(1, 281):
            mark = n if n <= 140 else n - 140
            label = ("Order lookup" if n <= 140 else "Merge orders") + f" {mark:03}"
            links = "from HEAD" if mark == 1 else f"from :{mark - 1}"
            if n > 140:
                links = f"from :{mark}" + (f"\nmerge :{n - 1}" if mark > 1 else "")
            commands.append(
                f"commit refs/heads/integration\nmark :{n}\n"
                f"committer QA <qa@example.invalid> {1735689600 + n} +0000\n"
                f"data {len(label)}\n{label}\n{links}\n\n"
            )
        subprocess.run(
            ["git", "fast-import", "--quiet"], cwd=path, check=True,
            input="".join(commands).encode(),
        )
        git("merge", "--ff-only", "integration")
    if parent.name.startswith("branch_menu-") and name == "order-service":
        remote = parent / "origin.git"
        git("clone", "--quiet", "--bare", ".", str(remote))
        git("--git-dir", str(remote), "branch", "incoming")
        git("remote", "add", "origin", str(remote))
        git("fetch", "--quiet", "origin")
        git(
            "switch", "--quiet", "-c", "feature/teacher-performance-evaluation-20261222",
            "--track", "origin/release",
        )
        git("branch", "review")
    if parent.name.startswith("large_changes-") and name == "order-service":
        generated = path / "src" / "generated"
        for i in range(10):
            generated /= f"module-{i}-" + "orders-" * 14
        generated.mkdir(parents=True)
        for i in range(1999):
            (generated / f"order-{i:04}.ts").write_text(f"export const order = {i};\n")
        (path / "summary.md").write_text("# Orders by region\n")
        (path / "订单.sql").write_text("SELECT * FROM orders;\n")
        status = subprocess.check_output(
            ["git", "status", "--porcelain=v1", "-z", "--untracked-files=all"], cwd=path
        )
        assert len(status) > 2 * 1024 * 1024 and status.count(b"\0") == 2004
    if parent.name.startswith(("picker-", "project_font-")) and name == "web":
        git("worktree", "add", "-b", "preview", str(parent / "web-preview"))
    if parent.name.startswith("extensions-") and name == "order-service":
        versions = {
            "src/OrderCard.tsx": (
                """import type { Order } from "./order";
import "./orders.css";

type Props = { order: Order };

export function OrderCard({ order }: Props) {
  const { customer, total } = order;
  const city = customer.address.city;
  const label = order.status;

  return (
    <article className="order">
      <h2>{customer.name}</h2>
      <p>{city}</p>
      <span>{label}</span>
      <strong>{total}</strong>
    </article>
  );
}
""",
                """import type { Order } from "./order";
import "./orders.css";

type Props = { order: Order };

export function OrderCard({ order }: Props) {
  const { customer, total } = order;
  const city = customer?.address?.city ?? "—";
  const label = order.status ?? "Pending";
  const name = customer?.name ?? "Guest";

  return (
    <article className="order">
      <h2>{name}</h2>
      <p>{city}</p>
      <span>{label}</span>
      <strong>{total.toFixed(2)}</strong>
    </article>
  );
}
""",
            ),
            "src/orders.css": (".order { padding: 12px; }\n", ".order { padding: 16px; }\n"),
            "src/order.ts": (
                "export type Order = { id: string };\n",
                "export type Order = { id: string; total: number };\n",
            ),
            "src/lookup.ts": ("export const limit = 25;\n", "export const limit = 50;\n"),
            "src/lookup.sql": (
                "SELECT id FROM orders;\n",
                "SELECT id, total FROM orders ORDER BY id LIMIT 50;\n",
            ),
        }
        for index in range(2):
            for file, values in versions.items():
                (path / file).write_text(values[index])
            if index == 0:
                git("add", "src")
                git("commit", "-m", "Display order details")
        (path / "Dockerfile").write_text("FROM scratch\n")
    if parent.name.startswith(("conflicts-", "cherry-")) and name == "order-service":
        git("switch", "-c", "incoming")
        (path / "server.js").write_text("const port = 8080;\n")
        git("commit", "-am", "Alternate port")
        git("switch", "release")
        (path / "server.js").write_text("const port = 8081;\n")
        git("commit", "-am", "Local port")
        if parent.name.startswith("conflicts-"):
            result = subprocess.run(
                ["git", "merge", "--no-edit", "incoming"], cwd=path, check=False
            )
            assert result.returncode == 1 and "<<<<<<<" in (path / "server.js").read_text()
    if parent.name.startswith("hosting-"):
        git("remote", "add", "origin", "https://github.com/fixture/order.git")
        git("remote", "add", "lab", "git@gitlab.com:team/sub/order.git")
    if parent.name.startswith("runner-"):
        (path / "main.py").write_text(
            "import time\nprint('python-qa-ready', flush=True)\ntime.sleep(45)\n"
        )
    if parent.name.startswith(("services-", "runner-")):
        (path / "package.json").write_text(
            json.dumps({"name": name, "version": "0.1.0", "scripts": {"dev": "node service.js"}})
        )
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
        (path / "probe.port").write_text(str(port))
        (path / "service.js").write_text(
            'require("node:http").createServer((req,res) => {\n'
            '  res.statusCode = req.url === "/health" ? 200 : 404; res.end();\n'
            f'}}).listen({port}, "127.0.0.1");\n'
            'const label = require("./package.json").name;\n'
            'require("node:fs").appendFileSync("../launched.txt",label+"\\n");\n'
            'const tick = () => console.log("INFO traceId=order-17 online-" + label);\n'
            "tick(); setInterval(tick, 600); setTimeout(() => process.exit(0), 50000);\n"
        )
    return str(path)


class CloneRemote(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/clone-hold.git/"):
            self.server.holding_clone = True
            time.sleep(8)
            return
        super().do_GET()


class Echo(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/qa-tunnel":
            self.send_response(204)
            self.end_headers()
            return
        self.server.calls += 1
        self.send_response(500 if self.server.calls == 1 else 200)
        self.send_header("Content-Type", "application/json")
        self.send_header("X-Trace-Id", "order-17")
        self.end_headers()
        if self.server.calls == 1:
            self.wfile.write(b'{"error":"order missing at src/order.ts:9","token":"private-value"}')
        else:
            self.wfile.write(b'{"note":"recovered-order","calls":%d}' % self.server.calls)


@contextmanager
def ssh_server(folder, settings):
    if settings["suite"] != "ssh":
        yield
        return
    if os.getuid() == 0:
        raise RuntimeError("Run the SSH scenario as an unprivileged user")
    me = pwd.getpwuid(os.getuid()).pw_name
    root = folder / "remote"
    root.mkdir()
    (root / "qa-document.txt").write_text("qa workspace over SFTP\n")
    with tempfile.TemporaryDirectory(dir=folder) as name:
        private = Path(name)
        with socket.socket() as control, socket.socket() as local, socket.socket() as remote:
            for item in (control, local, remote):
                item.bind(("127.0.0.1", 0))
            port = control.getsockname()[1]
            settings["ssh"] = {
                "username": me,
                "port": port,
                "identity_file": str(private / "client"),
                "root": str(root),
                "local": local.getsockname()[1],
                "remote": remote.getsockname()[1],
            }
        for key in ("server", "client"):
            subprocess.run(
                ["ssh-keygen", "-t", "ed25519", "-q", "-N", "", "-f", private / key], check=True
            )
        known = private / "known_hosts"
        known.write_text(f"[127.0.0.1]:{port} " + (private / "server.pub").read_text())
        binary = shutil.which("ssh")
        wrapper = folder / "bin" / "ssh"
        wrapper.write_text(
            "#!/usr/bin/python3\nimport os,sys\n"
            f"os.execv({binary!r},['ssh','-F','/dev/null','-o',"
            f"{('UserKnownHostsFile=' + str(known))!r},'-o','GlobalKnownHostsFile=/dev/null',*sys.argv[1:]])\n"
        )
        wrapper.chmod(0o700)
        config = private / "sshd_config"
        config.write_text(
            "ListenAddress 127.0.0.1\nAddressFamily inet\nGatewayPorts no\n"
            f'Port {port}\nHostKey "{private}/server"\nPidFile "{private}/sshd.pid"\n'
            f'AllowUsers {me}\nAuthorizedKeysFile "{private}/client.pub"\n'
            "AuthenticationMethods publickey\nPasswordAuthentication no\nUsePAM no\n"
            "KbdInteractiveAuthentication no\nAllowAgentForwarding no\nX11Forwarding no\n"
            "PermitTTY no\nPermitTunnel no\nAllowStreamLocalForwarding no\n"
            "Subsystem sftp internal-sftp\nForceCommand internal-sftp\n"
            f"PermitOpen 127.0.0.1:{settings['target']}\n"
            f"PermitListen 127.0.0.1:{settings['ssh']['remote']}\n"
        )
        with (
            (folder / "sshd.log").open("w") as log,
            subprocess.Popen(["/usr/sbin/sshd", "-D", "-e", "-f", config], stderr=log) as daemon,
        ):
            try:
                for _ in range(100):
                    if (private / "sshd.pid").exists():
                        break
                    if daemon.poll() is not None:
                        raise RuntimeError("sshd did not start")
                    time.sleep(0.025)
                yield
            finally:
                daemon.terminate()
                daemon.wait(timeout=8)


@contextmanager
def redis_db(folder, settings):
    if settings["suite"] != "redis":
        yield
        return
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = settings["redisPort"] = listener.getsockname()[1]
    args = [
        "redis-server",
        "--bind",
        "127.0.0.1",
        "--port",
        str(port),
        "--dir",
        str(folder),
        "--save",
        "",
        "--appendonly",
        "no",
        "--daemonize",
        "no",
    ]
    with subprocess.Popen(
        args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True
    ) as server:
        try:
            for line in server.stdout:
                if "ready to accept connections" in line.lower():
                    break
            else:
                raise RuntimeError("Redis did not start")

            def cli(*args):
                return subprocess.check_output(
                    ["redis-cli", "-h", "127.0.0.1", "-p", str(port), "--raw", *args], text=True
                ).strip()

            key = "order:qa-sensitive"
            assert cli("SET", key, "qa-cache-value") == "OK"
            yield
            assert cli("GET", key) == "qa-cache-value"
            assert 0 < int(cli("TTL", key)) <= 300
        finally:
            server.terminate()
            server.wait(timeout=10)


@contextmanager
def database(folder, settings):
    if settings["suite"] != "database":
        yield
        return
    source = Path(os.environ["UBENCH_QA_PG_DRIVER"])
    catalog = json.loads((ROOT / "components/database/catalog.json").read_text())
    artifact = catalog["drivers"]["postgresql"]
    if hashlib.sha256(source.read_bytes()).hexdigest() != artifact["sha256"]:
        raise ValueError("PostgreSQL driver differs from the catalog")
    destination = folder / "data" / IDENTIFIER / "database-components-v1"
    destination.mkdir(parents=True)
    shutil.copyfile(source, destination / artifact["filename"])
    # The cluster and driver belong to this disposable user directory.
    # 数据库集群和驱动仅存在于本次测试的临时账户目录。
    binaries = Path(subprocess.check_output(["pg_config", "--bindir"], text=True).strip())
    cluster = folder / "db"
    subprocess.run(
        [binaries / "initdb", "-D", cluster, "-A", "trust", "-U", "qa", "-E", "UTF8"], check=True
    )
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = settings["dbPort"] = listener.getsockname()[1]
    pg = [binaries / "pg_ctl", "-D", cluster, "-w"]
    subprocess.run(
        [
            *pg,
            "-l",
            folder / "postgres.log",
            "-o",
            f"-h 127.0.0.1 -p {port} -c unix_socket_directories=''",
            "start",
        ],
        check=True,
    )
    try:
        query = [
            binaries / "psql",
            "-h",
            "127.0.0.1",
            "-U",
            "qa",
            "-p",
            str(port),
            "-d",
            "postgres",
            "-XAtq",
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
        ]
        subprocess.run(
            [
                *query,
                (
                    "CREATE TABLE orders(id INT PRIMARY KEY, code TEXT NOT NULL);"
                    "INSERT INTO orders VALUES (1,'old')"
                ),
            ],
            check=True,
        )
        yield
        assert (
            subprocess.check_output(
                [*query, "SELECT code FROM orders WHERE id=1"], text=True
            ).strip()
            == "old"
        )
    finally:
        subprocess.run([*pg, "-m", "fast", "stop"], check=True)


def run(args):
    folder = Path(tempfile.mkdtemp(dir=WORK, prefix=args.suite + "-"))
    print("OUTPUT", folder, flush=True)
    for name in ["home", "config", "data", "cache", "run", "bin"]:
        (folder / name).mkdir(mode=0o700)
    for name in ["codex", "claude", "opencode", "gh", "glab"]:
        target = folder / "bin" / name
        source = "hosting.py" if name in ("gh", "glab") else "agent.py"
        shutil.copyfile(ROOT / "qa/workbench" / source, target)
        target.chmod(0o700)
    if args.suite == "threads_images":
        program = folder / "bin" / "QA Codex"
        shutil.copy2(folder / "bin/codex", program)
        config = folder / "data" / IDENTIFIER
        config.mkdir(exist_ok=True)
        (config / "agents.json").write_text(json.dumps([{
            "id": "codex", "name": "Codex", "program": str(program),
            "arguments": ["--profile", "QA local"],
        }]))
    if args.suite == "editor":
        code = folder / "bin" / "code"
        code.write_text(
            "#!/usr/bin/python3\nimport sys,pathlib\n"
            "pathlib.Path(__file__).resolve().parents[1].joinpath('ide.txt').write_text(sys.argv[1])\n"
        )
        code.chmod(0o700)
    handler = partial(CloneRemote, directory=folder / "git-http") if args.suite == "clone_projects" else Echo
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    server.calls = 0
    Thread(target=server.serve_forever, daemon=True).start()
    settings = {
        "language": args.language,
        "theme": args.theme,
        "suite": args.suite,
        "lines": args.lines,
        "varied": args.varied,
        "layout": args.layout,
        "profile": args.profile,
        "titlebar": args.titlebar,
        "target": server.server_port,
        "url": f"http://127.0.0.1:{server.server_port}/order/101",
        "projects": [
            project(
                folder,
                "order-service",
                args.suite
                not in (
                    "branch_menu",
                    "conflicts",
                    "cherry",
                ),
                args.lines,
                args.varied,
            ),
            project(folder, "web", False),
        ],
    }
    if args.suite == "clone_projects":
        remote = folder / "git-http" / "order-service.git"
        subprocess.run(["git", "clone", "--bare", settings["projects"][0], remote], check=True)
        subprocess.run(["git", "update-server-info"], cwd=remote, check=True)
        for key, name in (("logicalRoot", "logical root"), ("cloneRoot", "directory root")):
            parent = folder / name
            parent.mkdir()
            settings[key] = str(parent.resolve())
    if args.suite == "services":
        settings["ports"] = [
            int((Path(p) / "probe.port").read_text()) for p in settings["projects"]
        ]
    environment = {
        "HOME": str(folder / "home"),
        "XDG_CONFIG_HOME": str(folder / "config"),
        "XDG_DATA_HOME": str(folder / "data"),
        "XDG_CACHE_HOME": str(folder / "cache"),
        "XDG_RUNTIME_DIR": str(folder / "run"),
        "SHELL": "/bin/bash",
        "UBENCH_QA_OUTPUT": str(folder),
        "UBENCH_QA_SIZE": args.size,
        "LANG": "C.UTF-8",
        "NO_AT_BRIDGE": "1",
        "GIT_CEILING_DIRECTORIES": str(folder),
        "PATH": f"{folder}/bin:/usr/local/bin:/usr/bin:/bin",
        "LIBGL_ALWAYS_SOFTWARE": "1",
    }
    if args.render == "cairo":
        environment["WEBKIT_DISABLE_COMPOSITING_MODE"] = "1"
    print("RENDER", args.render)
    # A nested WebKit sandbox may be unavailable on disposable container runners.
    # 一次性容器环境可能无法创建嵌套的 WebKit 沙箱。
    if os.getenv("WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS") == "1":
        environment["WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS"] = "1"
    try:
        with (
            database(folder, settings),
            redis_db(folder, settings),
            ssh_server(folder, settings),
            local_codex(
                folder, environment, args.suite == "threads_codex",
            ),
        ):

            def launch_desktop():
                trace = folder / "trace.jsonl"
                offset = trace.stat().st_size if trace.exists() else 0
                environment["UBENCH_QA_INPUT"] = json.dumps(settings)
                subprocess.run(
                    [
                        "xvfb-run",
                        "-a",
                        "-s",
                        "-screen 0 " + args.size + "x24 -nolisten tcp",
                        "dbus-run-session",
                        "--",
                        BINARY,
                    ],
                    env=environment,
                    cwd=folder,
                    check=True,
                    timeout=180,
                )
                assert trace.exists() and trace.stat().st_size > offset
                assert json.loads(trace.read_text().splitlines()[-1]).get("result") == "passed"

            launch_desktop()
            if args.suite == "threads_queue":
                turns = [row.rsplit(" ", 1)[0] for row in (folder / "turns.log").read_text().splitlines()]
                assert len(turns) == 4 and turns[0] == "review" and turns[2:] == ["first", "last"]
                assert (folder / "interrupted").read_text() == "review"
            if args.suite == "threads_images":
                index, = folder.glob("data/**/threads/projects/*.json")
                assert "data:image" not in index.read_text()
                pages = list(index.with_suffix(".turns").glob("*.json"))
                assert len(pages) == 3 and all("base64," not in page.read_text() for page in pages)
                assert len((folder / "turns.log").read_text().splitlines()) == 3
            if args.suite == "threads_controls":
                turns = [row.split() for row in (folder / "turns.log").read_text().splitlines()]
                assert [name for name, _ in turns] == ["review", "interrupt", "continue", "recover", "writer"]
                assert len({pid for _, pid in turns[:4]}) == 1
                assert len((folder / "resume.log").read_text().splitlines()) == 4
                assert (folder / "interrupted").read_text() == "interrupt"
                index, = folder.glob("data/**/threads/projects/*.json")
                book = json.loads(index.read_text())
                thread, = book["threads"]
                assert book["version"] == 2 and len(thread["turns"]) == 6
                pages = []
                for entry in thread["turns"]:
                    assert entry["archived"] and not entry["answer"]
                    body = index.with_suffix(".turns") / (entry["id"] + ".json")
                    page = json.loads(body.read_text())
                    assert "prompts" not in page and "Documentation language?" not in body.read_text()
                    pages.append(page)
                assert pages[0]["additions"] == ["include tests"]
                notices = [step for step in pages[0]["steps"] if step["kind"] == "retry"]
                assert len(notices) == 4 and len({step["retryGroup"] for step in notices}) == 1
                assert all(f"{i}/5" in step["output"] for i, step in enumerate(notices, 2))
                assert "reconnecting" not in pages[0]
                assert pages[1]["status"] == "stopped"
                assert pages[4]["status"] == "failed" and not pages[5]["localContext"]
                assert [page["answer"] for page in pages] == [
                    "STEERED", "", "RESUMED", "RESTORED", "", "[WRITER_READY](./server.js#L1)"
                ]
    finally:
        server.shutdown()
        server.server_close()
        log = folder / "trace.jsonl"
        if log.exists():
            print(log.read_text())
    if not log.exists() or json.loads(log.read_text().splitlines()[-1]).get("result") != "passed":
        raise RuntimeError("Desktop scenario failed")
    project_root = Path(settings["projects"][0])
    if args.suite == "clone_projects":
        assert server.holding_clone
        head = ["git", "rev-parse", "HEAD"]
        expected = subprocess.check_output(head, cwd=project_root)
        for key, name in (("logicalRoot", "order-service"), ("cloneRoot", "custom name")):
            parent = Path(settings[key])
            assert list(parent.iterdir()) == [parent / name]
            assert subprocess.check_output(head, cwd=parent / name) == expected
        origin = subprocess.check_output(
            ["git", "remote", "get-url", "origin"], cwd=Path(settings["logicalRoot"]) / "order-service",
            text=True,
        )
        assert origin.strip() == f"http://127.0.0.1:{settings['target']}/order-service.git"
    if args.suite == "services":
        sequence = (folder / "launched.txt").read_text().splitlines()
        assert sorted(sequence[:2]) == ["order-service", "web"], sequence
        assert sequence[2:] == ["order-service", "web"] * 2, sequence
    if args.suite == "skills":
        root = folder / "home/.agents"
        assert (
            "Verified in a new session" in (root / "skills/qa-project-check/SKILL.md").read_text()
        )
        assert not (root / ".ubench-disabled-skills/qa-project-check").exists()
    if args.suite == "editor":
        assert Path((folder / "ide.txt").read_text()) == project_root / "server.js"
        assert (
            (project_root / "copy-server.js").read_text().endswith("const unsaved = 'new value';")
        )
        assert (
            project_root / "server.js"
        ).read_text() == "const port = 3000;\nconst unsaved = 'new value';"
    if args.suite == "ssh":
        assert (
            folder / "remote" / "qa-document.txt"
        ).read_text() == "verified qa workspace over SFTP\n"
    if args.suite == "conflicts":
        assert (project_root / "server.js").read_text() == "const port = 9080;\n"
        assert subprocess.check_output(["git", "status", "--porcelain"], cwd=project_root) == b""
        assert (
            len(
                subprocess.check_output(
                    ["git", "show", "-s", "--format=%P"], cwd=project_root
                ).split()
            )
            == 2
        )
    if args.suite == "cherry":
        assert (project_root / "server.js").read_text() == "const port = 8080;\n"
        assert subprocess.check_output(["git", "status", "--porcelain"], cwd=project_root) == b""
        assert (
            len(
                subprocess.check_output(
                    ["git", "show", "-s", "--format=%P"], cwd=project_root
                ).split()
            )
            == 1
        )
        assert (
            subprocess.check_output(["git", "show", "-s", "--format=%s"], cwd=project_root).strip()
            == b"Alternate port"
        )
    if args.suite == "terminal_links":
        assert server.calls == 0
    if args.suite == "imports":
        assert server.calls == 1
    if args.suite == "assistance":
        assert server.calls == 2


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("suite", nargs="?", default="navigation")
    parser.add_argument("--build", action="store_true")
    parser.add_argument("--profile", action="store_true")
    parser.add_argument("--varied", action="store_true")
    parser.add_argument("--titlebar", choices=["windows", "macos"])
    parser.add_argument("--size", default="1440x900")
    parser.add_argument("--render", choices=["software", "cairo"], default="software")
    parser.add_argument(
        "--layout", choices=["linked", "wrap", "split", "unified"], default="linked"
    )
    parser.add_argument("--lines", type=int, choices=[40, 2000, 4000, 8000], default=2000)
    parser.add_argument("--language", choices=["zh-Hans", "en"], default="zh-Hans")
    parser.add_argument("--theme", choices=["light", "dark"], default="dark")
    args = parser.parse_args()
    WORK.mkdir(exist_ok=True)
    if args.build:
        build()
    if args.suite != "build":
        run(args)

"""Build an isolated, instrumented desktop copy on a disposable native runner."""

import json
import math
import os
import pathlib
import platform
import shutil
import statistics
import subprocess
import sys
import tempfile
import time

root = pathlib.Path.cwd()
results = root / "qa-results"


def fixture(directory):
    def git(*args):
        subprocess.run(["git", "-c", "user.name=QA", "-c", "user.email=qa@example.invalid",
                        *args], cwd=directory, check=True)
    directory.mkdir()
    git("init", "-b", "main")
    for revision in range(3):
        for count in (80, 2000):
            (directory / f"test{count}.ts").write_text("".join(
                f"export const value{i} = calculate({i}, {revision});\n"
                for i in range(count)), encoding="utf8")
        if revision < 2:
            git("add", "--", "test80.ts", "test2000.ts")
            git("commit", "-m", f"sample {revision}")


def build(work, triple):
    source = work / "app"
    for name in subprocess.check_output(["git", "ls-files", "-z"]).decode().split("\0"):
        if name:
            (source / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(root / name, source / name)

    def edit(name, old, new):
        file = source / name
        text = file.read_text(encoding="utf8")
        if text.count(old) != 1:
            raise RuntimeError(f"Cannot instrument {name}")
        file.write_text(text.replace(old, new), encoding="utf8")

    edit("src/main.tsx", "suppressBrowserContextMenu(window);",
         'import "../qa/native/measure.js";\nsuppressBrowserContextMenu(window);')
    edit("src-tauri/src/main.rs", "mod agent_install;",
         'include!("../../qa/native/probe.rs");\nmod agent_install;')
    edit("src-tauri/src/main.rs", "            runtime_info,",
         "            qa_log, qa_drag, runtime_info,")
    if sys.platform == "darwin":
        subprocess.run(["clang", "-fobjc-arc", "-fblocks", "-c", "qa/native/input.m",
                        "-o", work / "input.o"], check=True)
        subprocess.run(["ar", "rcs", work / "libqainput.a", work / "input.o"], check=True)
        edit("src-tauri/build.rs", "tauri_build::build();",
             f'println!("cargo:rustc-link-search=native={work}");\n'
             '    println!("cargo:rustc-link-lib=static=qainput");\n    tauri_build::build();')
    subprocess.run([shutil.which("pnpm"), "install", "--frozen-lockfile"], cwd=source, check=True)
    config = {"identifier": "sh.uterm.qa.diff", "build": {"beforeBuildCommand": "pnpm exec vite build"}}
    subprocess.run(["node", "node_modules/@tauri-apps/cli/tauri.js", "build", "--target",
                    triple, "--ci", "--no-bundle", "--config", json.dumps(config), "--", "--locked"],
                   cwd=source, check=True)
    config = json.loads((source / "src-tauri/tauri.conf.json").read_text(encoding="utf8"))
    binary = config["mainBinaryName"] + (".exe" if os.name == "nt" else "")
    return pathlib.Path(os.environ["CARGO_TARGET_DIR"]) / triple / "release" / binary


def record(data):
    line = json.dumps(data, separators=(",", ":"))
    print("DIFFQA", line, flush=True)
    with (results / "observations.jsonl").open("a", encoding="utf8") as file:
        print(line, file=file)


def launch(exe, log, index):
    os.environ["DIFF_QA_LOG"] = str(log)
    start = time.monotonic()
    process = subprocess.Popen([exe])
    seen = 0
    interactive = False
    try:
        while time.monotonic() - start < (1200 if interactive else 60):
            if log.exists():
                for line in log.read_bytes()[seen:].split(b"\n")[:-1]:
                    seen += len(line) + 1
                    entry = json.loads(line)
                    if entry["type"] == "interactive":
                        entry.update(ms=round((time.monotonic() - start)*1000, 1), launch=index)
                        interactive = True
                    record(entry)
                    if entry["type"] == "error":
                        raise RuntimeError(entry["error"])
                    if (interactive and index < 5) or entry["type"] == "complete":
                        return
            if process.poll() is not None:
                raise RuntimeError(f"early exit {process.returncode}")
            time.sleep(0.1 if interactive else 0.01)
        raise TimeoutError("Native QA timed out")
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=15)


def report():
    samples = [json.loads(line) for line in (results / "observations.jsonl").read_text().splitlines()]
    times = [s["ms"] for s in samples if s["type"] == "interactive"]
    if len(times) != 5 or samples[-1]["type"] != "complete":
        raise ValueError("Incomplete run")
    groups = {}
    for sample in samples:
        if sample["type"] == "drag" and not sample["warmup"]:
            key = (sample["mode"], sample["lines"], sample["name"])
            groups.setdefault(key, []).append(sample)
    if len(groups) != 18:
        raise ValueError("Missing drag groups")
    markdown = [f"Startup median {statistics.median(times)} ms. Samples {times}", "",
                "| View | Lines | Divider | Gap median (ms) | P95 | Max | >=250 ms | Release P95 (ms) | Max |",
                "|---|---|---|---|---|---|---|---|---|"]
    failures = []
    rows = [sample for sample in samples if sample["type"] == "wrapped-rows"]
    if len(rows) != 1 or not rows[0]["valid"]:
        failures.append("wrapped scrolling, font change, connectors or selection")
    controls = {key[2]: statistics.median(g for s in group for g in s["gaps"])
                for key, group in groups.items() if key[1] == 80}
    for key, group in groups.items():
        mode, count, name = key
        if len(group) != 10 or not all(s["valid"] and s["trusted"] and s["gaps"] for s in group):
            raise ValueError(f"Invalid sample in {key}")
        gaps = sorted(g for s in group for g in s["gaps"])
        if len(gaps) < 100 or sum(s["sign"] == 1 for s in group) != 5:
            failures.append(f"insufficient frame data or unbalanced directions {key}")
        median = round(statistics.median(gaps), 1)
        p95 = gaps[math.ceil(len(gaps)*.95)-1]
        release = sorted(s["release"] for s in group)
        wait = release[math.ceil(len(release)*.95)-1]
        markdown.append(f"| {mode} | {count} | {name} | {median} | {p95} | {max(gaps)} | "
                        f"{sum(g >= 250 for g in gaps)} | {wait} | {max(release)} |")
        if count == 2000 and name in ("sidebar", "inspector"):
            if median > (20 if os.name == "nt" else 50) or p95 > 100:
                failures.append(f"frame gaps {key}")
        elif count == 2000 and median > controls[name] * 1.2:
            failures.append(f"median more than 20% above control {key}")
        if mode == "wrap" and (wait > 500 or max(release) > 1000):
            failures.append(f"wrap latency {key}")
    markdown.extend(f"- Failed check for {error}" for error in failures)
    summary = "\n".join(markdown) + "\n"
    print(summary)
    (results / "summary.md").write_text(summary, encoding="utf8")
    if "GITHUB_STEP_SUMMARY" in os.environ:
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf8") as file:
            file.write(summary)
    if failures:
        raise RuntimeError("Performance targets missed")


if __name__ == "__main__":
    if os.environ.get("GITHUB_ACTIONS") != "true" or sys.platform not in ("win32", "darwin"):
        sys.exit("Requires a disposable Windows or macOS GitHub runner")
    results.mkdir()
    record(dict(type="environment", os=platform.platform(), arch=platform.machine(),
                commit=os.environ["GITHUB_SHA"], cache="same profile, first launch then four restarts"))
    with tempfile.TemporaryDirectory(prefix="diff-", ignore_cleanup_errors=True) as folder:
        work = pathlib.Path(folder)
        fixture(work / "sample")
        os.environ["CARGO_TARGET_DIR"] = str(root / "src-tauri/target")
        os.environ["VITE_QA_SAMPLE"] = str(work / "sample")
        exe = build(work, sys.argv[1])
        for index in range(1, 6):
            launch(exe, work / f"run{index}.log", index)
            time.sleep(1)
        report()

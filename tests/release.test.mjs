import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  collect,
  manifest,
  releaseBase,
  releaseConfig,
  releaseVersion,
  releaseNotes,
  targets,
  supportedTargets,
  feedFilename,
  verifyDownloadedRelease,
  verifyArtifactSignature,
  validateReleaseNotes,
} from "../scripts/release.mjs";

process.env.GITHUB_REPOSITORY = "test-owner/uterm";
process.env.DESKTOP_RELEASE_NOTES =
  "# uBench 1.2.3\n\n## 中文\n\n修复会话重连。\n\n## English\n\nFix session reconnection.";

function windowsGitBash(gitPaths, exists = existsSync) {
  for (const gitPath of gitPaths) {
    for (let directory = win32.dirname(gitPath); ; directory = win32.dirname(directory)) {
      const candidate = win32.join(directory, "bin", "bash.exe");
      if (exists(candidate)) return candidate;
      if (directory === win32.dirname(directory)) break;
    }
  }
  throw new Error("Git Bash was not found beside the installed Git executables");
}

test("Windows Git Bash discovery supports cmd and mingw64 installations", () => {
  const expected = String.raw`C:\Program Files\Git\bin\bash.exe`;
  for (const suffix of [
    String.raw`cmd\git.exe`,
    String.raw`bin\git.exe`,
    String.raw`mingw64\bin\git.exe`,
  ]) {
    assert.equal(
      windowsGitBash(
        [win32.join(String.raw`C:\Program Files\Git`, suffix)],
        (path) => path === expected,
      ),
      expected,
    );
  }
  assert.throws(
    () => windowsGitBash([String.raw`C:\missing\git.exe`], () => false),
    /Git Bash was not found/,
  );
});

test("release workflow accepts only version tags on the release branch", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/uterm-release.yml", import.meta.url),
    "utf8",
  ).replace(/\r\n/g, "\n");
  const block = workflow.split("      - name: Require a version tag from release\n")[1];
  assert.ok(block, "source validation step is required");
  const script = block
    .split("        run: |\n")[1]
    .split("\n      - uses:")[0]
    .split("\n")
    .map((line) => line.slice(10))
    .join("\n");
  const bash =
    process.platform === "win32"
      ? windowsGitBash(
          execFileSync("where.exe", ["git"], { encoding: "utf8" }).trim().split(/\r?\n/),
        )
      : "bash";
  const root = mkdtempSync(join(tmpdir(), "uterm-release-source-"));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  const run = (tag) =>
    execFileSync(bash, ["-e", "-c", script], {
      cwd: root,
      stdio: "pipe",
      env: { ...process.env, RELEASE_TAG: tag, GITHUB_OUTPUT: join(root, "output") },
    });
  try {
    git("init", "-b", "release");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    git("commit", "--allow-empty", "-m", "initial");
    git("tag", "-a", "uBench-v1.0.0", "-m", "version");
    git("tag", "uTerm-v1.0.0");
    git("commit", "--allow-empty", "-m", "later release work");
    git("remote", "add", "origin", root);
    run("uBench-v1.0.0");
    assert.throws(() => run("uTerm-v1.0.0"), /Invalid release tag/);
    git("switch", "-c", "main-x");
    git("commit", "--allow-empty", "-m", "unreleased work");
    git("tag", "uBench-v1.0.1");
    assert.throws(() => run("uBench-v1.0.1"), /Release tag must point/);
    assert.throws(() => run("uBench-v1.0.2"));
    assert.throws(() => run("release"), /Invalid release tag/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("release channels reject native tags, prereleases, and invalid Windows versions", () => {
  assert.equal(releaseVersion("uBench-v1.2.3"), "1.2.3");
  assert.equal(releaseVersion("uTerm-v1.0.27"), "1.0.27");
  for (const tag of [
    "v1.2.3",
    "uBench-v01.2.3",
    "uBench-v1.2.3-beta.1",
    "uBench-v1.2.65536",
    "uBench-v1.2.3/other",
  ])
    assert.throws(() => releaseVersion(tag));
  assert.throws(() => releaseConfig("uBench-v1.2.3", "path/to/key", "darwin"));
  const key = Buffer.from(
    `untrusted comment: test\n${Buffer.alloc(42).toString("base64")}`,
  ).toString("base64");
  assert.equal(releaseConfig("uBench-v1.2.3", key, "darwin").identifier, "sh.uterm.desktop");
  assert.deepEqual(releaseConfig("uBench-v1.2.3", key, "darwin").plugins.updater.endpoints, [
    "https://github.com/YondFane/uBench/releases/download/uBench-updates/latest-darwin-{{arch}}.json",
    "https://github.com/YondFane/uBench/releases/download/uTerm-updates/latest-darwin-{{arch}}.json",
  ]);
  for (const repository of ["", "owner", "owner/repo/other", "../repo", "owner/repo?query"])
    assert.throws(() => releaseBase(repository));
  assert.equal(releaseConfig("uBench-v1.2.3", key, "darwin").bundle.macOS.signingIdentity, "-");
  const unsigned = releaseConfig("uBench-v1.2.3", key, "win32");
  assert.deepEqual(unsigned.plugins["deep-link"].desktop.schemes, ["ubench", "uterm"]);
  assert.equal(unsigned.bundle.windows.nsis.installerHooks, "windows/release-hooks.nsh");
  assert.equal(unsigned.bundle.windows.certificateThumbprint, undefined);
  assert.equal(unsigned.bundle.createUpdaterArtifacts, true);
  assert.equal(unsigned.plugins.updater.pubkey, key);
  assert.deepEqual(unsigned.plugins.updater.endpoints, [
    "https://github.com/YondFane/uBench/releases/download/uBench-updates/latest.json",
    "https://github.com/YondFane/uBench/releases/download/uTerm-updates/latest.json",
  ]);
  assert.throws(() => releaseConfig("uBench-v1.2.3", "", "win32"));
  assert.throws(() => releaseConfig("uBench-v1.2.3", key, "win32", "invalid"));
  const thumbprint = "A".repeat(40);
  assert.equal(
    releaseConfig("uBench-v1.2.3", key, "win32", thumbprint).bundle.windows.certificateThumbprint,
    thumbprint,
  );
});
test("release notes load the selected version and reject a missing translation", (context) => {
  // Isolate note validation from the repository's release content.
  // 将说明校验与仓库的发布内容隔离。
  const directory = mkdtempSync(join(tmpdir(), "uterm-notes-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const root = pathToFileURL(directory + "/");
  const notes = process.env.DESKTOP_RELEASE_NOTES;
  writeFileSync(join(directory, "uBench-v1.2.3.md"), notes);
  assert.equal(releaseNotes("uBench-v1.2.3", root), notes);
  assert.match(releaseNotes("uTerm-v1.0.26"), /^# uTerm 1\.0\.26\n/);
  assert.match(releaseNotes("uTerm-v1.0.27"), /^# uBench 1\.0\.27\n/);
  assert.throws(() => releaseNotes("uBench-v1.2.4", root), /Missing release notes/);
  writeFileSync(join(directory, "uBench-v1.2.3.md"), "# uBench 1.2.3\n\n## 中文\n\n修复会话重连。");
  assert.throws(() => releaseNotes("uBench-v1.2.3", root), /## English/);
  assert.throws(() => releaseNotes("../uBench-v1.2.3", root), /Expected a stable/);
  assert.throws(() => validateReleaseNotes("uBench-v1.2.4", notes), /start with/);
  assert.throws(
    () =>
      validateReleaseNotes(
        "uBench-v1.2.3",
        "# uBench 1.2.3\n\n## 中文\n\nuBench 1.2.3 发布。\n\n## English\n\nuBench 1.2.3 release.",
      ),
    /describe/,
  );
});

test("release signature validation matches the client's minisign verifier", () => {
  const key =
    "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDQzMDRCMDg1NDI5RDlENkEKUldScW5aMUNoYkFFUTB5SlFDN2s1S3ptNy9BeHo2bGVYVFJreGV1b1N1cHNHdlc3MzFaZHZPSkUK";
  const signature =
    "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVScW5aMUNoYkFFUS9qRWRuOFNicStaMGFoeTZ3NHR5enVnWjhpdWg0V1N0UHhpOXBMeVRyQ2NDWWNzeWNRVHNLVkwxa3lVUUxqWXhPVTdRTWNVVytoWEVwRFJCdlk5R3dBPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzkyMTYzODQyCWZpbGU6cGF5bG9hZAl2ZXJzaW9uOjEuMi4zCnFrTmltSWpocFhkVnZZaE5HMXRuWjNDYTF6dHQrRG5aOE9WRW55eExYYU5EcUFTc2xYZ1c0SUVRbThyYjZ3U3VkaFg5M0xIYnhkMnJrcWh6SmJseEJBPT0K";
  const bytes = Buffer.from("uTerm download verification fixture");
  verifyArtifactSignature("uBench-v1.2.3", bytes, signature, key);
  assert.throws(
    () => verifyArtifactSignature("uBench-v1.2.3", Buffer.from("corrupt"), signature, key),
    /verification failed/,
  );
  assert.throws(
    () => verifyArtifactSignature("uBench-v1.2.4", bytes, signature, key),
    /version differs/,
  );
  assert.throws(() => verifyArtifactSignature("uBench-v1.2.3", bytes, signature, "invalid"));
  const altered = Buffer.from(
    Buffer.from(signature, "base64").toString().replace("version:1.2.3", "version:1.2.4"),
  ).toString("base64");
  assert.throws(
    () => verifyArtifactSignature("uBench-v1.2.4", bytes, altered, key),
    /verification failed/,
  );
});
test("a feed requires every target, matching signatures, unchanged bytes, and a newer version", () => {
  const root = mkdtempSync(join(tmpdir(), "uterm-release-"));
  try {
    const output = join(root, "output");
    mkdirSync(output);
    assert.throws(() => manifest("uBench-v1.2.3", output));
    for (const target of targets) {
      const bundle = join(root, target);
      mkdirSync(bundle);
      const path = join(bundle, "app-setup.exe");
      writeFileSync(path, `bundle for ${target}`);
      assert.throws(() => collect("uBench-v1.2.3", target, bundle, output));
      writeFileSync(`${path}.sig`, Buffer.from("untrusted comment: signature").toString("base64"));
      assert.throws(() => collect("uBench-v1.2.3", "linux-x86_64", bundle, output), /Unsupported/);

      collect("uBench-v1.2.3", target, bundle, output);
    }
    const feed = manifest("uBench-v1.2.3", output, { version: "1.2.2" });
    assert.deepEqual(Object.keys(feed.platforms), ["windows-x86_64"]);
    assert.equal(
      feed.installers["windows-x86_64"].size,
      Buffer.byteLength("bundle for windows-x86_64"),
    );
    assert.match(feed.installers["windows-x86_64"].sha256, /^[a-f0-9]{64}$/);
    assert.equal(
      feed.platforms["windows-x86_64"].url,
      "https://github.com/test-owner/uterm/releases/download/uBench-v1.2.3/uBench-1.2.3-windows-x86_64-setup.exe",
    );
    for (const version of ["1.2.3", "1.2.4", "2.0.0"])
      assert.throws(() => manifest("uBench-v1.2.3", output, { version }));
    const entry = JSON.parse(readFileSync(join(output, "windows-x86_64.json")));
    writeFileSync(join(output, entry.filename), "corrupt");
    assert.throws(() => manifest("uBench-v1.2.3", output), /changed/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("macOS artifacts and feeds remain separate from Windows and other architectures", () => {
  const root = mkdtempSync(join(tmpdir(), "uterm-mac-release-"));
  try {
    const output = join(root, "output");
    mkdirSync(output);
    for (const target of supportedTargets.filter((target) => target.startsWith("darwin"))) {
      const bundle = join(root, target);
      mkdirSync(bundle);
      writeFileSync(join(bundle, "uTerm.app.tar.gz"), `archive-${target}`);
      writeFileSync(
        join(bundle, "uTerm.app.tar.gz.sig"),
        Buffer.from("untrusted comment: test").toString("base64"),
      );
      assert.throws(() => collect("uBench-v1.2.3", target, bundle, output), /DMG/);
      writeFileSync(join(bundle, "uTerm.dmg"), `installer-${target}`);
      collect("uBench-v1.2.3", target, bundle, output);
      const feed = manifest("uBench-v1.2.3", output, { version: "1.2.2" }, [target]);
      assert.deepEqual(Object.keys(feed.platforms), [target]);
      assert.match(
        feed.platforms[target].url,
        /uBench-v1\.2\.3\/uBench-1\.2\.3-darwin-.*\.app\.tar\.gz$/,
      );
      assert.equal(feedFilename(target), `latest-${target}.json`);
      assert.equal(feed.installers[target].size, Buffer.byteLength(`installer-${target}`));
      assert.ok(feed.installers[target].url.endsWith(".dmg"));
      writeFileSync(join(output, "latest.json"), "existing Windows feed");
      execFileSync(process.execPath, [
        fileURLToPath(new URL("../scripts/release.mjs", import.meta.url)),
        "manifest",
        "uBench-v1.2.3",
        output,
        "-",
        target,
      ]);
      const written = JSON.parse(readFileSync(join(output, feedFilename(target)), "utf8"));
      assert.deepEqual(written.platforms, feed.platforms);
      assert.equal(readFileSync(join(output, "latest.json"), "utf8"), "existing Windows feed");
      const downloads = join(root, "downloads");
      const archive = `uBench-1.2.3-${target}.app.tar.gz`;
      cpSync(output, downloads, { recursive: true });
      verifyDownloadedRelease("uBench-v1.2.3", output, downloads, [target]);
      writeFileSync(join(downloads, feedFilename(target)), "wrong signed update feed");
      assert.throws(
        () => verifyDownloadedRelease("uBench-v1.2.3", output, downloads, [target]),
        /latest-darwin/,
      );
      cpSync(output, downloads, { recursive: true });
      rmSync(join(downloads, `${archive}.sig`));
      assert.throws(
        () => verifyDownloadedRelease("uBench-v1.2.3", output, downloads, [target]),
        /app.tar.gz.sig/,
      );
      assert.throws(
        () => manifest("uBench-v1.2.3", output, { version: "1.2.3" }, [target]),
        /newer/,
      );
      assert.equal(
        readFileSync(join(output, `uBench-1.2.3-${target}.dmg`), "utf8"),
        `installer-${target}`,
      );
      writeFileSync(join(output, `uBench-1.2.3-${target}.dmg`), "modified installer");
      assert.throws(
        () => manifest("uBench-v1.2.3", output, { version: "1.2.2" }, [target]),
        /Installer changed/,
      );
    }
    assert.equal(feedFilename("windows-x86_64"), "latest.json");
    assert.throws(() => manifest("uBench-v1.2.3", output));
    assert.throws(() => feedFilename("linux-x86_64"));
    assert.throws(() => manifest("uBench-v1.2.3", output, undefined, []));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

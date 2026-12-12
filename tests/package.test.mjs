import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { packagingPlan } from "../scripts/package.mjs";
import desktop from "../src-tauri/tauri.conf.json" with { type: "json" };
import windows from "../src-tauri/tauri.windows.conf.json" with { type: "json" };

test("desktop bundles use uBench and local builds do not claim release protocols", () => {
  const bundle = { ...desktop, ...windows };
  assert.equal(bundle.productName, "uBench");
  assert.equal(bundle.mainBinaryName, "ubench");
  assert.equal(desktop.mainBinaryName, "ubench");
  assert.deepEqual(desktop.plugins["deep-link"].desktop.schemes, []);
  assert.deepEqual(Object.values(desktop.bundle.resources), [
    "licenses/uBench-LICENSE.txt",
    "licenses/uBench-NOTICE.txt",
  ]);
  const releaseHooks = readFileSync(
    new URL("../src-tauri/windows/release-hooks.nsh", import.meta.url),
    "utf8",
  );
  assert.match(releaseHooks, /InstallDirRegKey HKCU/);
  assert.match(releaseHooks, /IsShortcutTarget/);
  assert.match(releaseHooks, /UBenchMoveShortcut "\$SMPROGRAMS"/);
  assert.match(releaseHooks, /UBenchMoveShortcut "\$DESKTOP"/);
  assert.match(
    releaseHooks,
    /ReadRegStr \$0 HKCU "\$\{UNINSTKEY\}" "UninstallString"[\s\S]*?DeleteRegKey HKCU/,
  );
  assert.doesNotMatch(releaseHooks, /DeleteRegKey.*(sh\.uterm\.desktop|BUNDLEID)/);
});

test("macOS upgrades use a new icon resource with the current desktop artwork", () => {
  const icons = desktop.bundle.icon;
  const macIcons = icons.filter((path) => path.endsWith(".icns"));
  assert.deepEqual(macIcons, ["icons/ubench.icns"]);
  const root = new URL("../src-tauri/", import.meta.url);
  const icns = readFileSync(new URL(macIcons[0], root));
  const desktopPng = icons.find((path) => path.endsWith(".png"));
  assert.ok(desktopPng);
  const png = readFileSync(new URL(desktopPng, root));
  assert.equal(icns.toString("ascii", 0, 4), "icns");
  assert.equal(icns.readUInt32BE(4), icns.length);
  assert.ok(icns.includes(png), "The macOS icon must include the desktop PNG");
});

test("Windows upgrades request an icon refresh for the executable and the existing taskbar pin", () => {
  const hooks = new URL(
    windows.bundle.windows.nsis.installerHooks,
    new URL("../src-tauri/", import.meta.url),
  );
  const postInstall = readFileSync(hooks, "utf8").match(
    /!macro NSIS_HOOK_POSTINSTALL\b([\s\S]*?)!macroend/,
  )?.[1];
  assert.ok(postInstall);
  const paths = [...postInstall.matchAll(/!insertmacro UBenchRefreshIcon "(.+)"/g)].map(
    (match) => match[1],
  );
  assert.deepEqual(paths, [
    "$INSTDIR\\${MAINBINARYNAME}.exe",
    "$APPDATA\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar\\${PRODUCTNAME}.lnk",
  ]);
});

test("packaging selects native installers and locks Cargo resolution", () => {
  assert.deepEqual(packagingPlan([], "darwin").args, [
    "build",
    "--ci",
    "--bundles",
    "app,dmg",
    "--",
    "--locked",
  ]);
  assert.deepEqual(packagingPlan([], "win32").args, [
    "build",
    "--ci",
    "--bundles",
    "nsis,msi",
    "--",
    "--locked",
  ]);
});
test("packaging keeps explicit options as separate arguments", () => {
  assert.deepEqual(
    packagingPlan(
      [
        "--debug",
        "--no-sign",
        "--bundles",
        "app",
        "--target",
        "universal-apple-darwin",
        "--dry-run",
      ],
      "darwin",
    ),
    {
      args: [
        "build",
        "--ci",
        "--bundles",
        "app",
        "--debug",
        "--target",
        "universal-apple-darwin",
        "--no-sign",
        "--",
        "--locked",
      ],
      dryRun: true,
    },
  );
});
test("packaging rejects cross-OS targets, invalid formats and incomplete options", () => {
  for (const args of [
    ["--target", "x86_64-pc-windows-msvc"],
    ["--bundles", "msi"],
    ["--bundles", ""],
    ["--target"],
    ["--bundles", "--debug"],
    ["--unknown"],
  ]) {
    assert.throws(() => packagingPlan(args, "darwin"));
  }
  assert.throws(() => packagingPlan(["--target", "aarch64-apple-darwin"], "win32"));
  assert.throws(() => packagingPlan([], "linux"));
});

test("local release packaging enables updater artifacts on supported OS architectures", () => {
  const options = ["--release", "uBench-v1.2.3", "--repository", "test-owner/uterm", "--dry-run"];
  for (const [os, arch, triple, target, bundles] of [
    ["win32", "x64", "x86_64-pc-windows-msvc", "windows-x86_64", "nsis"],
    ["darwin", "arm64", "aarch64-apple-darwin", "darwin-aarch64", "app,dmg"],
    ["darwin", "x64", "x86_64-apple-darwin", "darwin-x86_64", "app,dmg"],
  ]) {
    const plan = packagingPlan(options, os, arch);
    assert.equal(plan.release.updateTarget, target);
    assert.equal(plan.release.repository, "test-owner/uterm");
    assert.deepEqual(plan.args, [
      "build",
      "--ci",
      "--bundles",
      bundles,
      "--target",
      triple,
      "--",
      "--locked",
    ]);
    assert.equal(plan.dryRun, true);
  }
  for (const incompatible of [
    ["--debug"],
    ["--no-sign"],
    ["--bundles", "app"],
    ["--target", "universal-apple-darwin"],
  ])
    assert.throws(() => packagingPlan([...options, ...incompatible], "darwin", "arm64"));
  assert.throws(() => packagingPlan(options, "win32", "arm64"));
  assert.throws(() =>
    packagingPlan(["--release", "v1.2.3", "--repository", "test-owner/uterm"], "win32", "x64"),
  );
  assert.throws(() => packagingPlan(["--repository", "test-owner/uterm"], "win32", "x64"));
});

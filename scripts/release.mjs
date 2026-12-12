import {
  copyFileSync,
  openSync,
  readSync,
  closeSync,
  statSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function releaseBase(repository = process.env.GITHUB_REPOSITORY) {
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(repository ?? ""))
    throw new Error("GITHUB_REPOSITORY must name the owner/repository hosting releases.");
  return `https://github.com/${repository}/releases/download`;
}
export const sourceRepository = "YondFane/uBench";
export const legacySourceRepository = "YondFane/uTerm";
export const channelTag = "uBench-updates";
export const legacyChannelTag = "uTerm-updates";
export const targets = ["windows-x86_64"];
export const supportedTargets = ["windows-x86_64", "darwin-aarch64", "darwin-x86_64"];
export function feedFilename(target) {
  if (!supportedTargets.includes(target)) throw new Error(`Unsupported release target: ${target}`);
  return target === "windows-x86_64" ? "latest.json" : `latest-${target}.json`;
}
export function releaseVersion(tag) {
  const match = /^(?:uBench|uTerm)-v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(tag);
  if (!match || match[1].split(".").some((part) => Number(part) > 65535))
    throw new Error("Expected a stable uBench-vMAJOR.MINOR.PATCH tag (components <= 65535).");
  return match[1];
}
export function releaseAssetStem(tag, target) {
  const version = releaseVersion(tag);
  return `${tag.startsWith("uBench-v") ? "uBench" : "uTerm"}-${version}-${target}`;
}
export function validateReleaseNotes(tag, notes) {
  const version = releaseVersion(tag);
  const headings = [`# uBench ${version}\n`];
  if (tag.startsWith("uTerm-v")) headings.push(`# uTerm ${version}\n`);
  if (!headings.some((heading) => notes?.trim().startsWith(heading)))
    throw new Error(`Release notes must start with # uBench ${version}.`);
  const sections =
    /^# (?:uBench|uTerm) [^\n]+\n+## 中文\n+([\s\S]+?)\n+## English\n+([\s\S]+)$/u.exec(
      notes.trim(),
    );
  if (!sections || sections.slice(1).some((section) => !section.trim()))
    throw new Error(`Release notes for ${tag} must include ## 中文 and ## English content.`);
  if (
    sections
      .slice(1)
      .some((section) =>
        /^(?:(?:uBench|uTerm) [\d.]+ (?:发布。|release\.)|TODO|TBD)$/i.test(section.trim()),
      )
  )
    throw new Error(`Release notes for ${tag} must describe the released changes.`);
  return notes.trim();
}
export function releaseNotes(tag, directory = new URL("../release-notes/", import.meta.url)) {
  releaseVersion(tag);
  const file = new URL(`${tag}.md`, directory);
  if (!existsSync(file)) throw new Error(`Missing release notes for ${tag}.`);
  return validateReleaseNotes(tag, readFileSync(file, "utf8").replace(/\r\n/g, "\n"));
}
export function releaseConfig(tag, publicKey, platform, thumbprint) {
  const decoded = Buffer.from(publicKey ?? "", "base64")
    .toString("utf8")
    .trim()
    .split(/\r?\n/);
  if (
    !decoded[0]?.startsWith("untrusted comment:") ||
    Buffer.from(decoded[1] ?? "", "base64").length !== 42
  )
    throw new Error("DESKTOP_UPDATER_PUBLIC_KEY must contain a Tauri public key, not a path.");
  if (platform === "win32" && thumbprint && !/^[A-Fa-f0-9]{40}$/.test(thumbprint ?? ""))
    throw new Error("Invalid Windows code-signing certificate thumbprint.");
  const feed = platform === "darwin" ? "latest-darwin-{{arch}}.json" : "latest.json";
  return {
    version: releaseVersion(tag),
    identifier: "sh.uterm.desktop",
    bundle: {
      createUpdaterArtifacts: true,
      ...(platform === "darwin" ? { macOS: { signingIdentity: "-" } } : {}),
      ...(platform === "win32"
        ? {
            windows: {
              nsis: { installerHooks: "windows/release-hooks.nsh" },
              ...(thumbprint
                ? {
                    certificateThumbprint: thumbprint,
                    digestAlgorithm: "sha256",
                    timestampUrl: "http://timestamp.digicert.com",
                  }
                : {}),
            },
          }
        : {}),
    },
    plugins: {
      "deep-link": { desktop: { schemes: ["ubench", "uterm"] } },
      updater: {
        pubkey: publicKey.trim(),
        endpoints: [channelTag, legacyChannelTag].map(
          (channel) => `${releaseBase(sourceRepository)}/${channel}/${feed}`,
        ),
        windows: { installMode: "passive" },
      },
    },
  };
}
function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)],
  );
}
function sha256(path) {
  const hash = createHash("sha256");
  const chunk = Buffer.allocUnsafe(256 * 1024);
  const file = openSync(path, "r");
  try {
    for (;;) {
      const count = readSync(file, chunk, 0, chunk.length, null);
      if (!count) return hash.digest("hex");
      hash.update(chunk.subarray(0, count));
    }
  } finally {
    closeSync(file);
  }
}
export function collect(tag, target, bundle, output) {
  const version = releaseVersion(tag);
  const stem = releaseAssetStem(tag, target);
  if (!supportedTargets.includes(target)) throw new Error(`Unsupported release target: ${target}`);
  const extension = target.startsWith("darwin") ? ".app.tar.gz" : "-setup.exe";
  const matches = files(bundle).filter((path) => path.endsWith(extension));
  if (matches.length !== 1)
    throw new Error(`Expected one ${extension} updater bundle, found ${matches.length}.`);
  const source = matches[0];
  const signature = readFileSync(`${source}.sig`, "utf8").trim();
  if (!Buffer.from(signature, "base64").toString("utf8").startsWith("untrusted comment:"))
    throw new Error("Missing or malformed updater signature.");
  mkdirSync(output, { recursive: true });
  const filename = `${stem}${extension}`;
  copyFileSync(source, join(output, filename));
  copyFileSync(`${source}.sig`, join(output, `${filename}.sig`));
  const checksum = sha256(source);
  let installer = { filename, sha256: checksum, size: statSync(source).size };
  if (target.startsWith("darwin")) {
    const dmgs = files(bundle).filter((path) => path.endsWith(".dmg"));
    if (dmgs.length !== 1) throw new Error("Expected one DMG installer.");
    copyFileSync(dmgs[0], join(output, `${stem}.dmg`));
    installer = {
      filename: `${stem}.dmg`,
      sha256: sha256(dmgs[0]),
      size: statSync(dmgs[0]).size,
    };
  }
  writeFileSync(
    join(output, `${target}.json`),
    JSON.stringify({ version, target, filename, signature, sha256: checksum, installer }, null, 2),
  );
}
export function requireNewerVersion(tag, previousVersion) {
  const old = releaseVersion(`uBench-v${previousVersion}`).split(".").map(Number);
  const next = releaseVersion(tag).split(".").map(Number);
  const index = next.findIndex((value, i) => value !== old[i]);
  if (index === -1 || next[index] < old[index])
    throw new Error("The stable feed must advance to a newer version.");
}

export function manifest(tag, directory, previous, selectedTargets = targets, options = {}) {
  if (
    !selectedTargets.length ||
    selectedTargets.some((target) => !supportedTargets.includes(target))
  )
    throw new Error("Select supported release targets.");
  const version = releaseVersion(tag);
  if (previous) requireNewerVersion(tag, previous.version);
  const platforms = {};
  const installers = {};
  for (const target of selectedTargets) {
    const entry = JSON.parse(readFileSync(join(directory, `${target}.json`), "utf8"));
    if (
      entry.version !== version ||
      entry.target !== target ||
      basename(entry.filename) !== entry.filename
    )
      throw new Error(`Invalid release descriptor: ${target}`);
    const path = join(directory, entry.filename);
    if (
      entry.sha256 !== sha256(path) ||
      entry.signature !== readFileSync(`${path}.sig`, "utf8").trim()
    )
      throw new Error(`Release artifact changed: ${target}`);
    platforms[target] = {
      url: `${releaseBase(options.repository)}/${tag}/${entry.filename}`,
      signature: entry.signature,
      sha256: entry.sha256,
      size: statSync(path).size,
    };
    const installer = entry.installer;
    if (
      !installer ||
      basename(installer.filename) !== installer.filename ||
      !Number.isSafeInteger(installer.size) ||
      installer.size <= 0 ||
      statSync(join(directory, installer.filename)).size !== installer.size ||
      sha256(join(directory, installer.filename)) !== installer.sha256
    )
      throw new Error(`Installer changed: ${target}`);
    installers[target] = {
      ...installer,
      url: `${releaseBase(options.repository)}/${tag}/${installer.filename}`,
    };
  }
  return {
    version,
    notes: validateReleaseNotes(
      tag,
      options.notes || process.env.DESKTOP_RELEASE_NOTES || releaseNotes(tag),
    ),
    pub_date: options.pubDate || new Date().toISOString(),
    platforms,
    installers,
  };
}
export function verifyArtifactSignature(tag, bytes, signature, publicKey) {
  const keyLines = Buffer.from(publicKey, "base64").toString("utf8").trim().split(/\r?\n/);
  const lines = Buffer.from(signature, "base64").toString("utf8").trim().split(/\r?\n/);
  const key = Buffer.from(keyLines[1] || "", "base64");
  const signed = Buffer.from(lines[1] || "", "base64");
  const algorithm = signed.subarray(0, 2).toString();
  if (
    key.length !== 42 ||
    signed.length !== 74 ||
    !["ED", "Ed"].includes(algorithm) ||
    !key.subarray(2, 10).equals(signed.subarray(2, 10)) ||
    !lines[2]?.startsWith("trusted comment: ")
  )
    throw new Error("Invalid updater key or signature.");
  const verifier = createPublicKey({
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), key.subarray(10)]),
    format: "der",
    type: "spki",
  });
  const comment = lines[2].slice("trusted comment: ".length);
  const payload = algorithm === "ED" ? createHash("blake2b512").update(bytes).digest() : bytes;
  if (
    !verifySignature(null, payload, verifier, signed.subarray(10)) ||
    !verifySignature(
      null,
      Buffer.concat([signed.subarray(10), Buffer.from(comment)]),
      verifier,
      Buffer.from(lines[3] || "", "base64"),
    )
  )
    throw new Error("Updater signature verification failed.");
  const signedVersion = comment
    .split("\t")
    .find((field) => field.startsWith("version:"))
    ?.slice(8)
    .replace(/^v/, "");
  if (signedVersion && signedVersion !== releaseVersion(tag))
    throw new Error("Signed update version differs.");
}
function bundleAssetNames(entry) {
  return [
    entry.filename,
    `${entry.filename}.sig`,
    ...(entry.installer.filename !== entry.filename ? [entry.installer.filename] : []),
  ];
}

export function verifyDownloadedRelease(tag, directory, downloads, selectedTargets = targets) {
  manifest(tag, directory, undefined, selectedTargets);
  for (const target of selectedTargets) {
    const entry = JSON.parse(readFileSync(join(directory, `${target}.json`), "utf8"));
    for (const name of [...bundleAssetNames(entry), feedFilename(target)]) {
      const downloaded = join(downloads, name);
      if (!existsSync(downloaded) || sha256(downloaded) !== sha256(join(directory, name))) {
        throw new Error(`Authenticated download is missing or differs: ${name}`);
      }
    }
  }
}
async function main() {
  const [command, tag, first, second, third] = process.argv.slice(2);
  if (command === "configure") {
    writeFileSync(
      first,
      JSON.stringify(
        releaseConfig(
          tag,
          process.env.DESKTOP_UPDATER_PUBLIC_KEY,
          process.platform,
          process.env.WINDOWS_CERTIFICATE_THUMBPRINT,
        ),
        null,
        2,
      ),
    );
  } else if (command === "collect") collect(tag, first, second, third);
  else if (command === "manifest") {
    const previous =
      second && second !== "-" ? JSON.parse(readFileSync(second, "utf8")) : undefined;
    const selectedTargets = third ? [third] : targets;
    writeFileSync(
      join(first, feedFilename(selectedTargets[0])),
      JSON.stringify(manifest(tag, first, previous, selectedTargets), null, 2),
    );
  } else if (command === "verify") {
    const selectedTargets = second ? [second] : targets;
    manifest(tag, first, undefined, selectedTargets);
    for (const target of selectedTargets) {
      const entry = JSON.parse(readFileSync(join(first, `${target}.json`), "utf8"));
      for (const name of bundleAssetNames(entry)) {
        const response = await fetch(`${releaseBase()}/${tag}/${name}`, {
          signal: AbortSignal.timeout(120_000),
        });
        if (!response.ok) throw new Error(`Public download failed: ${name} (${response.status})`);
        const hash = createHash("sha256");
        for await (const chunk of response.body) hash.update(chunk);
        if (hash.digest("hex") !== sha256(join(first, name)))
          throw new Error(`Public download differs: ${name}`);
      }
    }
  } else if (command === "verify-downloaded")
    verifyDownloadedRelease(tag, first, second, supportedTargets);
  else
    throw new Error(
      "Usage: release.mjs configure TAG CONFIG | collect TAG TARGET BUNDLE OUTPUT | manifest TAG OUTPUT [PREVIOUS|-] [TARGET] | verify TAG OUTPUT [TARGET] | verify-downloaded TAG OUTPUT DOWNLOADS",
    );
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  collect,
  manifest,
  releaseBase,
  releaseNotes,
  releaseVersion,
  releaseAssetStem,
  requireNewerVersion,
  validateReleaseNotes,
  feedFilename,
  supportedTargets,
  sourceRepository,
  legacySourceRepository,
  channelTag,
  legacyChannelTag,
  verifyArtifactSignature,
} from "./release.mjs";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
function fingerprint(asset) {
  return Buffer.isBuffer(asset) ? { size: asset.length, sha256: digest(asset) } : asset;
}
async function readDownload(response, verifyOnly) {
  if (!verifyOnly) return Buffer.from(await response.arrayBuffer());
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    hash.update(chunk);
  }
  return { size, sha256: hash.digest("hex") };
}
const marker = (tag, commit) => `<!-- uterm-build: ${tag} ${commit} -->`;

export function assetNames(tag, target) {
  if (!supportedTargets.includes(target)) throw new Error(`Unsupported release target: ${target}`);
  const stem = releaseAssetStem(tag, target);
  return target.startsWith("darwin")
    ? [`${stem}.app.tar.gz`, `${stem}.app.tar.gz.sig`, `${stem}.dmg`]
    : [`${stem}-setup.exe`, `${stem}-setup.exe.sig`];
}

export class GitHubRepository {
  constructor(repository, token, request = fetch) {
    releaseBase(repository);
    if (!token) throw new Error(`Missing publishing token for ${repository}.`);
    this.repository = repository;
    this.token = token;
    this.request = request;
  }
  async api(path = "", { method = "GET", body, binary = false, verifyOnly = false } = {}) {
    const response = await this.request(`https://api.github.com/repos/${this.repository}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: binary ? "application/octet-stream" : "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(binary ? 120_000 : 30_000),
    });
    if (!response.ok)
      throw new Error(`GitHub ${method} ${this.repository}${path}: HTTP ${response.status}`);
    if (response.status === 204) return null;
    return binary ? readDownload(response, verifyOnly) : response.json();
  }
  async findRelease(tag) {
    for (let page = 1; ; page++) {
      const releases = await this.api(`/releases?per_page=100&page=${page}`);
      const found = releases.find((value) => value.tag_name === tag);
      if (found || releases.length < 100) return found || null;
    }
  }
  async upload(release, name, bytes, replace = false) {
    const current = await this.api(`/releases/${release.id}`);
    const existing = current.assets.find((asset) => asset.name === name);
    if (existing) {
      if (existing.digest === `sha256:${digest(bytes)}` && existing.size === bytes.length) return;
      if (!replace) throw new Error(`Refusing to replace a versioned release asset: ${name}`);
      await this.api(`/releases/assets/${existing.id}`, { method: "DELETE" });
    }
    const response = await this.request(
      `https://uploads.github.com/repos/${this.repository}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/octet-stream",
        },
        body: bytes,
        signal: AbortSignal.timeout(120_000),
      },
    );
    if (!response.ok)
      throw new Error(`Upload failed: ${this.repository}/${name} (HTTP ${response.status})`);
    const asset = await response.json();
    if (
      asset.state !== "uploaded" ||
      asset.digest !== `sha256:${digest(bytes)}` ||
      asset.size !== bytes.length
    )
      throw new Error(`Uploaded asset differs: ${name}`);
  }
  async download(
    release,
    name,
    authenticated,
    downloadRepository = this.repository,
    revision,
    verifyOnly = false,
  ) {
    if (authenticated) {
      const current = await this.api(`/releases/${release.id}`);
      const asset = current.assets.find(
        (value) => value.name === name && value.state === "uploaded",
      );
      if (!asset) throw new Error(`Missing release asset: ${name}`);
      const bytes = await this.api(`/releases/assets/${asset.id}`, { binary: true, verifyOnly });
      const { size, sha256 } = fingerprint(bytes);
      if (asset.digest !== `sha256:${sha256}` || asset.size !== size)
        throw new Error(`Authenticated download differs: ${name}`);
      return bytes;
    }
    // Verify public downloads without the publishing credential.
    // 匿名核对公开下载时不携带发布凭证。
    const url = new URL(`${releaseBase(downloadRepository)}/${release.tag_name}/${name}`);
    if (revision) url.searchParams.set("revision", revision);
    const response = await this.request(url.href, {
      cache: "no-cache",
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok)
      throw new Error(
        `Anonymous download failed: ${downloadRepository}/${name} (HTTP ${response.status})`,
      );
    return readDownload(response, verifyOnly);
  }
}

async function buildDraft(tag, context) {
  const draft = await context.source.findRelease(tag);
  if (!draft?.draft || !draft.body?.includes(marker(tag, context.commit)))
    throw new Error("Expected the source draft for this immutable build commit.");
  return draft;
}

export async function prepareRelease(tag, context) {
  releaseVersion(tag);
  validateReleaseNotes(tag, context.notes);
  if (!/^[a-f0-9]{40}$/.test(context.commit))
    throw new Error("Expected an immutable source commit.");
  const existing = await context.source.findRelease(tag);
  const sourceDraft = existing
    ? await buildDraft(tag, context)
    : await context.source.api("/releases", {
        method: "POST",
        body: {
          tag_name: tag,
          target_commitish: context.commit,
          name: `uBench ${releaseVersion(tag)}`,
          body: `${context.notes}\n\n${marker(tag, context.commit)}`,
          draft: true,
          make_latest: "false",
        },
      });
  if (existing)
    await context.source.api(`/releases/${sourceDraft.id}`, {
      method: "PATCH",
      body: { name: sourceDraft.name },
    });
  return sourceDraft;
}

export async function stageRelease(tag, target, directory, context) {
  const draft = await buildDraft(tag, context);
  for (const name of assetNames(tag, target))
    await context.source.upload(draft, name, readFileSync(join(directory, name)));
}

function releaseBody(tag, repository, notes, privateSource) {
  const root = `${releaseBase(repository)}/${tag}`;
  const [windows] = assetNames(tag, "windows-x86_64");
  const [, , arm] = assetNames(tag, "darwin-aarch64");
  const [, , intel] = assetNames(tag, "darwin-x86_64");
  const access = privateSource
    ? "\n\n请使用有仓库访问权限的 GitHub 账号下载安装包。\n\nSign in to GitHub with repository access to download the installer."
    : "";
  return `${notes}\n\n## 下载 / Downloads\n\n- [Windows x64](${root}/${windows})\n- [macOS Apple Silicon](${root}/${arm})\n- [macOS Intel](${root}/${intel})${access}\n\nmacOS 版本使用临时签名，未经 Apple 公证。首次启动可能需要在“隐私与安全”中批准。\n\nThe macOS build uses temporary signing and is not notarized by Apple. The first launch may require approval in Privacy & Security.\n`;
}

async function verifyAssets(
  repository,
  release,
  assets,
  authenticated,
  downloadRepository = repository.repository,
) {
  const mutableFeed = !authenticated && [channelTag, legacyChannelTag].includes(release.tag_name);
  for (const [name, bytes] of assets) {
    // Use the expected digest on retries to refresh an overwritten feed's cached redirect.
    // 重试时使用预期校验值刷新已替换更新清单的缓存重定向。
    const expected = fingerprint(bytes);
    const revision = mutableFeed ? expected.sha256 : undefined;
    for (let attempt = 0; ; attempt++) {
      let downloaded;
      try {
        downloaded = await repository.download(
          release,
          name,
          authenticated,
          downloadRepository,
          attempt > 0 ? revision : undefined,
          true,
        );
      } catch (error) {
        if (attempt >= 2) throw error;
      }
      if (downloaded) {
        const actual = fingerprint(downloaded);
        if (actual.size === expected.size && actual.sha256 === expected.sha256) break;
      }
      // Public downloads can briefly return the previous contents after an asset replacement.
      // 替换附件后，公开下载可能短暂返回旧内容。
      if (attempt >= (authenticated ? 2 : 6))
        throw new Error(
          `Release download differs: ${downloadRepository}/${release.tag_name}/${name}`,
        );
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }
}

export async function publishRelease(tag, directory, context) {
  const notes = validateReleaseNotes(tag, context.notes);
  const repository = context.source;
  const { private: privateSource } = await repository.api();
  let release = await buildDraft(tag, context);
  mkdirSync(directory, { recursive: true });
  const assets = new Map();
  for (const target of supportedTargets) {
    const bundle = join(directory, target);
    mkdirSync(bundle, { recursive: true });
    for (const name of assetNames(tag, target)) {
      const bytes = await repository.download(release, name, true);
      const path = join(bundle, name);
      writeFileSync(path, bytes);
      assets.set(name, { path, ...fingerprint(bytes) });
    }
    const names = assetNames(tag, target);
    verifyArtifactSignature(
      tag,
      readFileSync(assets.get(names[0]).path),
      readFileSync(assets.get(names[1]).path, "utf8").trim(),
      context.publicKey,
    );
    collect(tag, target, bundle, directory);
  }
  assets.set(
    "SHA256SUMS",
    Buffer.from([...assets].map(([name, asset]) => `${asset.sha256}  ${name}\n`).join("")),
  );
  const pubDate = context.pubDate || new Date().toISOString();
  const channels = await Promise.all(
    [channelTag, legacyChannelTag].map(async (tag) => {
      const current = await repository.findRelease(tag);
      if (current && (!current.prerelease || current.draft))
        throw new Error(`The update channel must be a published prerelease: ${tag}`);
      return { tag, current };
    }),
  );
  const verifyLegacyAddress = !privateSource && repository.repository === sourceRepository;
  const legacy = channels.find((channel) => channel.tag === legacyChannelTag).current;
  const previousLegacyFeeds = new Map();
  const feeds = new Map();
  for (const target of supportedTargets) {
    const name = feedFilename(target);
    for (const channel of channels) {
      if (!channel.current?.assets.some((asset) => asset.name === name)) continue;
      const bytes = await repository.download(channel.current, name, true);
      requireNewerVersion(tag, JSON.parse(bytes.toString("utf8")).version);
      if (channel.tag === legacyChannelTag) previousLegacyFeeds.set(name, bytes);
    }
    const feed = manifest(tag, directory, undefined, [target], {
      repository: repository.repository,
      notes,
      pubDate,
    });
    feeds.set(name, Buffer.from(JSON.stringify(feed, null, 2)));
  }
  if (verifyLegacyAddress && legacy)
    await verifyAssets(repository, legacy, previousLegacyFeeds, false, legacySourceRepository);
  const body = releaseBody(tag, repository.repository, notes, privateSource);
  const allAssets = new Map([...assets, ...feeds]);
  for (const [name, asset] of allAssets) {
    const bytes = Buffer.isBuffer(asset) ? asset : readFileSync(asset.path);
    if (!Buffer.isBuffer(asset) && digest(bytes) !== asset.sha256)
      throw new Error(`Release artifact changed: ${name}`);
    await repository.upload(release, name, bytes);
  }
  await verifyAssets(repository, release, allAssets, true);
  release = await repository.api(`/releases/${release.id}`, {
    method: "PATCH",
    body: { body, draft: false, make_latest: "false" },
  });
  await verifyAssets(repository, release, allAssets, privateSource);
  // Advance the stable feeds only after verifying the versioned release downloads.
  // 版本附件通过下载验收后才推进稳定更新清单。
  const current = await repository.api();
  if (current.private !== privateSource)
    throw new Error("Source repository visibility changed during publication.");
  for (const { tag, current } of channels) {
    const channel =
      current ??
      (await repository.api("/releases", {
        method: "POST",
        body: {
          tag_name: tag,
          target_commitish: context.commit,
          name: tag === channelTag ? "uBench update channel" : "uBench legacy update channel",
          body: "## 中文\n\nuBench 稳定更新清单。请从对应版本的 Release 下载安装包。\n\n## English\n\nStable uBench update manifests. Download installers from the matching versioned release.",
          prerelease: true,
          make_latest: "false",
        },
      }));
    for (const [name, bytes] of feeds) await repository.upload(channel, name, bytes, true);
    await verifyAssets(repository, channel, feeds, privateSource);
    if (verifyLegacyAddress && tag === legacyChannelTag)
      await verifyAssets(repository, channel, feeds, false, legacySourceRepository);
  }
  await repository.api(`/releases/${release.id}`, {
    method: "PATCH",
    body: { make_latest: "true" },
  });
  const latest = await repository.api("/releases/latest");
  if (latest.tag_name !== tag)
    throw new Error(`Latest does not point to ${tag}: ${repository.repository}`);
  console.log(`Verified ${repository.repository}: ${tag}`);
}

async function main() {
  const [command, tag, first, second] = process.argv.slice(2);
  const context = {
    source: new GitHubRepository(sourceRepository, process.env.GH_TOKEN),
    commit: process.env.RELEASE_COMMIT,
    notes: releaseNotes(tag),
  };
  if (command === "stage") return stageRelease(tag, first, second, context);
  context.publicKey = process.env.DESKTOP_UPDATER_PUBLIC_KEY;
  if (command === "prepare") {
    const draft = await prepareRelease(tag, context);
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(process.env.GITHUB_OUTPUT, `draft_id=${draft.id}\n`);
  } else if (command === "publish") await publishRelease(tag, first, context);
  else
    throw new Error(
      "Usage: publish-release.mjs prepare TAG | stage TAG TARGET DIRECTORY | publish TAG DIRECTORY",
    );
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });

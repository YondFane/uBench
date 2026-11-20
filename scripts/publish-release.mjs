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
  validateReleaseNotes,
  feedFilename,
  supportedTargets,
  sourceRepository,
  publicRepository,
  verifyArtifactSignature,
} from "./release.mjs";

const channelTag = "uTerm-updates";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const marker = (tag, commit) => `<!-- uterm-build: ${tag} ${commit} -->`;
const mirrorMarker = (tag) => `<!-- uterm-release: ${tag} -->`;

export function assetNames(tag, target) {
  if (!supportedTargets.includes(target)) throw new Error(`Unsupported release target: ${target}`);
  const stem = `uTerm-${releaseVersion(tag)}-${target}`;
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
  async api(path = "", { method = "GET", body, missing = false, binary = false } = {}) {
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
    if (missing && response.status === 404) return null;
    if (!response.ok)
      throw new Error(`GitHub ${method} ${this.repository}${path}: HTTP ${response.status}`);
    if (response.status === 204) return null;
    return binary ? Buffer.from(await response.arrayBuffer()) : response.json();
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
  async download(release, name, authenticated) {
    if (authenticated) {
      const current = await this.api(`/releases/${release.id}`);
      const asset = current.assets.find(
        (value) => value.name === name && value.state === "uploaded",
      );
      if (!asset) throw new Error(`Missing release asset: ${name}`);
      const bytes = await this.api(`/releases/assets/${asset.id}`, { binary: true });
      if (asset.digest !== `sha256:${digest(bytes)}` || asset.size !== bytes.length)
        throw new Error(`Authenticated download differs: ${name}`);
      return bytes;
    }
    // Public acceptance must not inherit either repository's publishing credential.
    // 公开下载验收不得携带任一仓库的发布凭证。
    const response = await this.request(
      `${releaseBase(this.repository)}/${release.tag_name}/${name}`,
      {
        signal: AbortSignal.timeout(120_000),
      },
    );
    if (!response.ok)
      throw new Error(
        `Anonymous download failed: ${this.repository}/${name} (HTTP ${response.status})`,
      );
    return Buffer.from(await response.arrayBuffer());
  }
}

async function repositoryState(context) {
  const source = await context.source.api();
  const mirror = await context.mirror.api();
  if (mirror.private || mirror.visibility !== "public")
    throw new Error("The release repository must be public.");
  const head = await context.mirror.api(`/commits/${encodeURIComponent(mirror.default_branch)}`);
  return { source, mirrorCommit: head.sha };
}

async function mirrorDraft(tag, context) {
  const draft = await context.mirror.findRelease(tag);
  const ref = await context.mirror.api(`/git/ref/tags/${tag}`, { missing: true });
  if (
    !draft?.draft ||
    !draft.body?.includes(mirrorMarker(tag)) ||
    ref?.object?.sha !== draft.target_commitish
  )
    throw new Error("The public version or tag already exists without a matching managed draft.");
  const commit = await context.mirror.api(`/commits/${draft.target_commitish}`);
  if (commit.sha !== draft.target_commitish)
    throw new Error("Public tag must reference its own repository commit.");
  return draft;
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
  const state = await repositoryState(context);
  const publicExisting = await context.mirror.findRelease(tag);
  if (publicExisting) await mirrorDraft(tag, context);
  else if (await context.mirror.api(`/git/ref/tags/${tag}`, { missing: true }))
    throw new Error("The public version or tag already exists. Choose an unused version.");
  const existing = await context.source.findRelease(tag);
  const sourceDraft = existing
    ? await buildDraft(tag, context)
    : await context.source.api("/releases", {
        method: "POST",
        body: {
          tag_name: tag,
          target_commitish: context.commit,
          name: `uTerm ${releaseVersion(tag)}`,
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
  if (!publicExisting) {
    // Creating both drafts proves Contents write access without relying on repository role metadata.
    // 创建两边的草稿以验证 Contents 写权限，不依赖仓库角色元数据。
    await context.mirror.api("/git/refs", {
      method: "POST",
      body: { ref: `refs/tags/${tag}`, sha: state.mirrorCommit },
    });
    await context.mirror.api("/releases", {
      method: "POST",
      body: {
        tag_name: tag,
        target_commitish: state.mirrorCommit,
        name: `uTerm ${releaseVersion(tag)}`,
        body: `${context.notes}\n\n${mirrorMarker(tag)}`,
        draft: true,
        make_latest: "false",
      },
    });
  } else {
    await context.mirror.api(`/releases/${publicExisting.id}`, {
      method: "PATCH",
      body: { name: publicExisting.name },
    });
  }
  return sourceDraft;
}

export async function stageRelease(tag, target, directory, context) {
  const draft = await buildDraft(tag, context);
  for (const name of assetNames(tag, target))
    await context.source.upload(draft, name, readFileSync(join(directory, name)));
}

function releaseBody(tag, repository, notes, privateSource) {
  const root = `${releaseBase(repository)}/${tag}/uTerm-${releaseVersion(tag)}`;
  const access = privateSource
    ? `\n\n此仓库的下载需要有访问权限的 GitHub 账号。公开安装包和在线更新可从 [uterm-release](https://github.com/${publicRepository}/releases/latest) 获取。\n\nDownloads from this repository require a GitHub account with access. Public installers and online updates are available from [uterm-release](https://github.com/${publicRepository}/releases/latest).`
    : "";
  return `${notes}\n\n## 下载 / Downloads\n\n- [Windows x64](${root}-windows-x86_64-setup.exe)\n- [macOS Apple Silicon](${root}-darwin-aarch64.dmg)\n- [macOS Intel](${root}-darwin-x86_64.dmg)${access}\n\nmacOS 版本使用临时签名，未经 Apple 公证。首次启动可能需要在“隐私与安全”中批准。\n\nThe macOS build uses temporary signing and is not notarized by Apple. The first launch may require approval in Privacy & Security.\n`;
}

async function verifyAssets(repository, release, assets, authenticated) {
  for (const [name, bytes] of assets) {
    for (let attempt = 0; ; attempt++) {
      try {
        const downloaded = await repository.download(release, name, authenticated);
        if (!downloaded.equals(bytes))
          throw new Error(`Release download differs: ${repository.repository}/${name}`);
        break;
      } catch (error) {
        if (attempt === 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
      }
    }
  }
}

export async function publishRelease(tag, directory, context) {
  const notes = validateReleaseNotes(tag, context.notes);
  const state = await repositoryState(context);
  const draft = await buildDraft(tag, context);
  const publicDraft = await mirrorDraft(tag, context);
  mkdirSync(directory, { recursive: true });
  const assets = new Map();
  for (const target of supportedTargets) {
    const bundle = join(directory, target);
    mkdirSync(bundle, { recursive: true });
    for (const name of assetNames(tag, target)) {
      const bytes = await context.source.download(draft, name, true);
      assets.set(name, bytes);
      writeFileSync(join(bundle, name), bytes);
    }
    const names = assetNames(tag, target);
    verifyArtifactSignature(
      tag,
      assets.get(names[0]),
      assets.get(names[1]).toString("utf8").trim(),
      context.publicKey,
    );
    collect(tag, target, bundle, directory);
  }
  assets.set(
    "SHA256SUMS",
    Buffer.from([...assets].map(([name, bytes]) => `${digest(bytes)}  ${name}\n`).join("")),
  );
  const pubDate = context.pubDate || new Date().toISOString();
  const plans = [];
  for (const [repository, privateSource, commit] of [
    [context.source, state.source.private, context.commit],
    [context.mirror, false, publicDraft.target_commitish],
  ]) {
    const channel = await repository.findRelease(channelTag);
    if (channel && (!channel.prerelease || channel.draft))
      throw new Error("The update channel must be a published prerelease.");
    const feeds = new Map();
    for (const target of supportedTargets) {
      const name = feedFilename(target);
      const previous = channel?.assets.some((asset) => asset.name === name)
        ? JSON.parse((await repository.download(channel, name, true)).toString("utf8"))
        : undefined;
      const feed = manifest(tag, directory, previous, [target], {
        repository: repository.repository,
        notes,
        pubDate,
      });
      feeds.set(name, Buffer.from(JSON.stringify(feed, null, 2)));
    }
    plans.push({ repository, privateSource, commit, channel, feeds });
  }
  for (const plan of plans) {
    const { repository, privateSource, feeds } = plan;
    const body = releaseBody(tag, repository.repository, notes, privateSource);
    let release = repository === context.source ? draft : publicDraft;
    const allAssets = new Map([...assets, ...feeds]);
    for (const [name, bytes] of allAssets) await repository.upload(release, name, bytes);
    await verifyAssets(repository, release, allAssets, true);
    release = await repository.api(`/releases/${release.id}`, {
      method: "PATCH",
      body: { body, draft: false, make_latest: "false" },
    });
    await verifyAssets(repository, release, allAssets, privateSource);
    plan.release = release;
  }
  // Both versioned releases must pass download checks before either stable feed advances.
  // 两边的版本附件全部通过下载验收后，才推进任一稳定更新清单。
  const current = await repositoryState(context);
  if (current.source.private !== state.source.private)
    throw new Error("Source repository visibility changed during publication.");
  for (const plan of plans) {
    const { repository, feeds, privateSource } = plan;
    let channel = plan.channel;
    if (!channel)
      channel = await repository.api("/releases", {
        method: "POST",
        body: {
          tag_name: channelTag,
          target_commitish: plan.commit,
          name: "uTerm update channel",
          body: "## 中文\n\nuTerm 稳定更新清单。请从对应版本的 Release 下载安装包。\n\n## English\n\nStable uTerm update manifests. Download installers from the matching versioned release.",
          prerelease: true,
          make_latest: "false",
        },
      });
    for (const [name, bytes] of feeds) await repository.upload(channel, name, bytes, true);
    await verifyAssets(repository, channel, feeds, privateSource);
  }
  for (const { repository, release } of plans) {
    await repository.api(`/releases/${release.id}`, {
      method: "PATCH",
      body: { make_latest: "true" },
    });
    const latest = await repository.api("/releases/latest");
    if (latest.tag_name !== tag)
      throw new Error(`Latest does not point to ${tag}: ${repository.repository}`);
    console.log(`Verified ${repository.repository}: ${tag}`);
  }
}

async function main() {
  const [command, tag, first, second] = process.argv.slice(2);
  const context = {
    source: new GitHubRepository(sourceRepository, process.env.GH_TOKEN),
    commit: process.env.RELEASE_COMMIT,
    notes: releaseNotes(tag),
  };
  if (command === "stage") return stageRelease(tag, first, second, context);
  context.mirror = new GitHubRepository(publicRepository, process.env.UTERM_RELEASE_TOKEN);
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

import assert from "node:assert/strict";
import { generateKeyPairSync, sign, createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  assetNames,
  GitHubRepository,
  prepareRelease,
  stageRelease,
  publishRelease,
} from "../scripts/publish-release.mjs";
import {
  collect,
  feedFilename,
  supportedTargets,
  sourceRepository,
  publicRepository,
} from "../scripts/release.mjs";

class Repository {
  constructor(repository, privateSource, events) {
    this.repository = repository;
    this.private = privateSource;
    this.events = events;
    this.releases = [];
    this.tags = new Map();
    this.commit = (privateSource ? "a" : "b").repeat(40);
  }
  async findRelease(tag) {
    return this.releases.find((value) => value.tag_name === tag);
  }
  async api(path = "", options = {}) {
    const { method = "GET", body } = options;
    this.events.push([this.repository, method, path]);
    if (!path)
      return {
        private: this.private,
        visibility: this.private ? "private" : "public",
        default_branch: "main",
        permissions: { push: false },
      };
    if (path.startsWith("/commits/")) return { sha: this.commit };
    if (path.startsWith("/git/ref/tags/"))
      return this.tags.has(path.split("/").at(-1))
        ? { object: { sha: this.tags.get(path.split("/").at(-1)) } }
        : null;
    if (path === "/git/refs") {
      this.tags.set(body.ref.split("/").at(-1), body.sha);
      return {};
    }
    if (path === "/releases" && method === "POST") {
      const release = {
        id: this.releases.length + 1,
        assets: [],
        draft: false,
        prerelease: false,
        ...body,
      };
      this.releases.push(release);
      return release;
    }
    if (path === "/releases/latest") return this.releases.find((value) => value.latest);
    const release = this.releases.find((value) => value.id === Number(path.split("/").at(-1)));
    assert.ok(release, `Unexpected API ${method} ${path}`);
    if (body) {
      Object.assign(release, body);
      if (body.make_latest === "true") release.latest = true;
    }
    return release;
  }
  async upload(release, name, bytes, replace = false) {
    this.events.push([this.repository, "upload", release.tag_name, name, replace]);
    const existing = release.assets.find((value) => value.name === name);
    if (existing) {
      if (existing.bytes.equals(bytes)) return;
      assert.ok(replace, "Immutable asset replaced");
      existing.bytes = Buffer.from(bytes);
    } else release.assets.push({ name, bytes: Buffer.from(bytes) });
  }
  async download(release, name, authenticated) {
    this.events.push([this.repository, "download", release.tag_name, name, authenticated]);
    if (this.failPublicDownload && !authenticated) throw new Error("Public verification failed");
    if (!authenticated && this.staleDownloads > 0) {
      this.staleDownloads--;
      return Buffer.from("stale cached download");
    }
    const asset = release.assets.find((value) => value.name === name);
    assert.ok(asset, `Missing ${name}`);
    return asset.bytes;
  }
}

async function fixture(t, privateSource = true) {
  const root = mkdtempSync(join(tmpdir(), "uterm-dual-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tag = "uTerm-v1.2.3";
  const events = [];
  const source = new Repository(sourceRepository, privateSource, events);
  const mirror = new Repository(publicRepository, false, events);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const keyId = Buffer.alloc(8, 1);
  const rawKey = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const context = {
    source,
    mirror,
    commit: "a".repeat(40),
    pubDate: "2026-11-20T00:00:00.000Z",
    notes: "# uTerm 1.2.3\n\n## 中文\n\n支持公开更新。\n\n## English\n\nSupport public updates.",
    publicKey: Buffer.from(
      `untrusted comment: key\n${Buffer.concat([Buffer.from("Ed"), keyId, rawKey]).toString("base64")}\n`,
    ).toString("base64"),
  };
  await prepareRelease(tag, context);
  const output = join(root, "build");
  for (const target of supportedTargets) {
    const bundle = join(root, target);
    mkdirSync(bundle);
    const names = assetNames(tag, target);
    const bytes = Buffer.from(`signed bundle ${target}`);
    const signature = sign(null, createHash("blake2b512").update(bytes).digest(), privateKey);
    const comment = "timestamp:1\tversion:1.2.3";
    const globalSignature = sign(
      null,
      Buffer.concat([signature, Buffer.from(comment)]),
      privateKey,
    );
    const signed = Buffer.concat([Buffer.from("ED"), keyId, signature]).toString("base64");
    const signatureText = Buffer.from(
      `untrusted comment: signature\n${signed}\ntrusted comment: ${comment}\n${globalSignature.toString("base64")}\n`,
    ).toString("base64");
    writeFileSync(join(bundle, names[0]), bytes);
    writeFileSync(join(bundle, names[1]), signatureText);
    if (target.startsWith("darwin")) writeFileSync(join(bundle, names[2]), `installer ${target}`);
    collect(tag, target, bundle, output);
    await stageRelease(tag, target, output, context);
  }
  return { tag, root, output, events, context };
}

test("one signed build publishes matching assets and repository-specific feeds before Latest", async (t) => {
  const { tag, root, events, context } = await fixture(t);
  await publishRelease(tag, join(root, "publish"), context);
  const sourceRelease = await context.source.findRelease(tag);
  const publicRelease = await context.mirror.findRelease(tag);
  assert.equal(context.mirror.tags.get(tag), context.mirror.commit);
  assert.notEqual(context.mirror.tags.get(tag), context.commit);
  for (const target of supportedTargets) {
    for (const name of assetNames(tag, target)) {
      assert.deepEqual(
        sourceRelease.assets.find((value) => value.name === name).bytes,
        publicRelease.assets.find((value) => value.name === name).bytes,
      );
    }
    const name = feedFilename(target);
    const sourceFeed = JSON.parse(sourceRelease.assets.find((value) => value.name === name).bytes);
    const publicFeed = JSON.parse(publicRelease.assets.find((value) => value.name === name).bytes);
    assert.equal(sourceFeed.version, publicFeed.version);
    assert.equal(sourceFeed.notes, publicFeed.notes);
    assert.equal(sourceFeed.pub_date, publicFeed.pub_date);
    assert.equal(sourceFeed.platforms[target].signature, publicFeed.platforms[target].signature);
    assert.equal(sourceFeed.platforms[target].sha256, publicFeed.platforms[target].sha256);
    assert.equal(sourceFeed.installers[target].sha256, publicFeed.installers[target].sha256);
    assert.ok(
      sourceFeed.platforms[target].url.startsWith(`https://github.com/${sourceRepository}/`),
    );
    assert.ok(
      publicFeed.platforms[target].url.startsWith(`https://github.com/${publicRepository}/`),
    );
    assert.ok(
      publicFeed.installers[target].url.startsWith(`https://github.com/${publicRepository}/`),
    );
  }
  const feedStart = events.findIndex(
    (event) => event[1] === "upload" && event[2] === "uTerm-updates",
  );
  const publicDownloads = events
    .map((event, index) => [event, index])
    .filter(
      ([event]) =>
        event[0] === publicRepository &&
        event[1] === "download" &&
        event[2] === tag &&
        event[4] === false,
    );
  assert.equal(publicDownloads.length, 12);
  assert.ok(publicDownloads.every(([, index]) => index < feedStart));
  const latestStart = events.findIndex((event) => event[2] === "/releases/latest");
  const lastFeedCheck = events.findLastIndex(
    (event) => event[1] === "download" && event[2] === "uTerm-updates",
  );
  assert.ok(latestStart > lastFeedCheck);
  assert.ok(sourceRelease.latest && publicRelease.latest);
  assert.equal(
    events.filter(
      (event) => event[0] === sourceRepository && event[1] === "download" && event[4] === false,
    ).length,
    0,
  );
  assert.match(sourceRelease.body, /require a GitHub account/);
  assert.ok(publicRelease.body.startsWith(context.notes));
});

test("failed anonymous acceptance cannot advance either stable feed or Latest", async (t) => {
  const { tag, root, context, events } = await fixture(t);
  context.mirror.failPublicDownload = true;
  await assert.rejects(
    publishRelease(tag, join(root, "publish"), context),
    /Public verification failed/,
  );
  assert.equal(
    events.filter((event) => event[1] === "upload" && event[2] === "uTerm-updates").length,
    0,
  );
  assert.equal(
    context.source.releases.some((value) => value.latest),
    false,
  );
  assert.equal(
    context.mirror.releases.some((value) => value.latest),
    false,
  );
});

test("transient stale downloads are rechecked before either feed advances", async (t) => {
  const { tag, root, context } = await fixture(t);
  context.mirror.staleDownloads = 2;
  await publishRelease(tag, join(root, "publish"), context);
  assert.equal(context.mirror.staleDownloads, 0);
  assert.ok((await context.mirror.findRelease(tag)).latest);
});

test("preflight validates token writes even when repository role metadata is read-only", async (t) => {
  const { tag, context } = await fixture(t);
  context.source.releases = [];
  context.mirror.releases = [];
  context.mirror.tags.clear();
  const api = context.mirror.api.bind(context.mirror);
  context.mirror.api = (path = "", options = {}) => {
    if (options.method === "POST") throw new Error("GitHub public write: HTTP 403");
    return api(path, options);
  };
  await assert.rejects(prepareRelease(tag, context), /HTTP 403/);
  assert.equal(context.mirror.releases.length, 0);
  assert.equal(context.source.releases[0].assets.length, 0);
  assert.ok(context.source.releases[0].draft);
});

test("corrupt signed artifacts and an occupied public tag stop publication", async (t) => {
  const { tag, root, context } = await fixture(t);
  const draft = await context.source.findRelease(tag);
  draft.assets[0].bytes = Buffer.from("corrupt");
  await assert.rejects(
    publishRelease(tag, join(root, "publish"), context),
    /signature verification failed/,
  );
  assert.equal(context.mirror.releases.filter((value) => !value.draft).length, 0);
  context.mirror.tags.set(tag, "c".repeat(40));
  await assert.rejects(prepareRelease(tag, context), /already exists/);
  context.mirror.tags.clear();
  context.mirror.private = true;
  await assert.rejects(prepareRelease(tag, context), /must be public/);
});

test("a public source release is verified anonymously as well", async (t) => {
  const { tag, root, events, context } = await fixture(t, false);
  await publishRelease(tag, join(root, "publish"), context);
  assert.ok(
    events.some(
      (event) => event[0] === sourceRepository && event[1] === "download" && event[4] === false,
    ),
  );
});

test("anonymous GitHub downloads carry no credential and lookup errors are not absence", async () => {
  const requests = [];
  const repository = new GitHubRepository(publicRepository, "test-token", async (url, options) => {
    requests.push({ url, options });
    return new Response("payload");
  });
  assert.equal(
    (await repository.download({ tag_name: "uTerm-v1.2.3" }, "test.exe", false)).toString(),
    "payload",
  );
  assert.equal(requests[0].options.headers, undefined);
  assert.throws(() => new GitHubRepository(publicRepository, ""), /Missing publishing token/);
  const forbidden = new GitHubRepository(
    publicRepository,
    "test-token",
    async () => new Response("", { status: 403 }),
  );
  await assert.rejects(forbidden.api("/git/ref/tags/uTerm-v1.2.3", { missing: true }), /HTTP 403/);
  const missing = new GitHubRepository(
    publicRepository,
    "test-token",
    async () => new Response("", { status: 404 }),
  );
  assert.equal(await missing.api("/git/ref/tags/uTerm-v1.2.3", { missing: true }), null);
});

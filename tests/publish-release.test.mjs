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
  channelTag,
  collect,
  feedFilename,
  legacyChannelTag,
  legacySourceRepository,
  supportedTargets,
  sourceRepository,
} from "../scripts/release.mjs";

class Repository {
  constructor(repository, privateSource, events) {
    this.repository = repository;
    this.private = privateSource;
    this.events = events;
    this.releases = [];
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
  async download(release, name, authenticated, repository = this.repository) {
    this.events.push([repository, "download", release.tag_name, name, authenticated]);
    if (this.failLegacyRedirect && repository === legacySourceRepository)
      throw new Error("Legacy URL is unavailable");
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

async function fixture(t, privateSource = false) {
  const root = mkdtempSync(join(tmpdir(), "uterm-publish-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tag = "uBench-v1.2.3";
  const events = [];
  const source = new Repository(sourceRepository, privateSource, events);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const keyId = Buffer.alloc(8, 1);
  const rawKey = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const context = {
    source,
    commit: "a".repeat(40),
    pubDate: "2026-11-20T00:00:00.000Z",
    notes: "# uBench 1.2.3\n\n## 中文\n\n支持公开更新。\n\n## English\n\nSupport public updates.",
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

test("signed assets and stable feeds are verified before marking the release Latest", async (t) => {
  const { tag, root, events, context } = await fixture(t);
  await publishRelease(tag, join(root, "publish"), context);
  const published = await context.source.findRelease(tag);
  const channel = await context.source.findRelease(channelTag);
  const legacy = await context.source.findRelease(legacyChannelTag);
  assert.equal(published.target_commitish, context.commit);
  assert.equal(published.name, "uBench 1.2.3");
  assert.equal(published.draft, false);
  assert.ok(published.latest);
  assert.equal(channel.prerelease, true);
  assert.equal(legacy.prerelease, true);
  assert.ok(published.body.startsWith(context.notes));
  for (const target of supportedTargets) {
    const name = feedFilename(target);
    const versioned = published.assets.find((value) => value.name === name).bytes;
    assert.deepEqual(channel.assets.find((value) => value.name === name).bytes, versioned);
    assert.deepEqual(legacy.assets.find((value) => value.name === name).bytes, versioned);
    const feed = JSON.parse(versioned);
    const [bundle, signature] = assetNames(tag, target);
    assert.equal(feed.version, "1.2.3");
    assert.equal(feed.notes, context.notes);
    const prefix = `https://github.com/${sourceRepository}/releases/download/${tag}/`;
    assert.equal(feed.platforms[target].url, prefix + bundle);
    assert.equal(
      feed.platforms[target].signature,
      published.assets.find((value) => value.name === signature).bytes.toString(),
    );
    assert.equal(feed.installers[target].url, prefix + feed.installers[target].filename);
  }
  const feedStart = events.findIndex(
    (event) => event[1] === "upload" && [channelTag, legacyChannelTag].includes(event[2]),
  );
  const publicDownloads = events
    .map((event, index) => [event, index])
    .filter(([event]) => event[1] === "download" && event[2] === tag && event[4] === false);
  assert.equal(publicDownloads.length, 12);
  assert.ok(publicDownloads.every(([, index]) => index < feedStart));
  const latestCheck = events.findIndex((event) => event[2] === "/releases/latest");
  const lastFeedCheck = events.findLastIndex(
    (event) => event[1] === "download" && event[2] === legacyChannelTag,
  );
  assert.equal(events[lastFeedCheck][0], legacySourceRepository);
  assert.equal(events[lastFeedCheck][4], false);
  assert.ok(latestCheck > lastFeedCheck);
});

test("the old feed must redirect successfully before the first uBench release advances it", async (t) => {
  const { tag, root, context } = await fixture(t);
  const legacy = await context.source.api("/releases", {
    method: "POST",
    body: { tag_name: legacyChannelTag, prerelease: true },
  });
  const previous = Buffer.from(JSON.stringify({ version: "1.2.2" }));
  await context.source.upload(legacy, "latest.json", previous);
  context.source.failLegacyRedirect = true;
  await assert.rejects(
    publishRelease(tag, join(root, "publish"), context),
    /Legacy URL is unavailable/,
  );
  assert.ok((await context.source.findRelease(tag)).draft);
  assert.equal(await context.source.findRelease(channelTag), undefined);
  assert.deepEqual(legacy.assets[0].bytes, previous);
});

test("the primary channel cannot start at a version older than the legacy feed", async (t) => {
  const { tag, root, context } = await fixture(t);
  const legacy = await context.source.api("/releases", {
    method: "POST",
    body: { tag_name: legacyChannelTag, prerelease: true },
  });
  await context.source.upload(
    legacy,
    "latest.json",
    Buffer.from(JSON.stringify({ version: "1.2.4" })),
  );
  await assert.rejects(
    publishRelease(tag, join(root, "publish"), context),
    /must advance to a newer version/,
  );
  assert.ok((await context.source.findRelease(tag)).draft);
  assert.equal(await context.source.findRelease(channelTag), undefined);
});

test("failed anonymous acceptance cannot advance the stable feed or Latest", async (t) => {
  const { tag, root, context, events } = await fixture(t);
  context.source.failPublicDownload = true;
  await assert.rejects(
    publishRelease(tag, join(root, "publish"), context),
    /Public verification failed/,
  );
  assert.equal(
    events.filter(
      (event) => event[1] === "upload" && [channelTag, legacyChannelTag].includes(event[2]),
    ).length,
    0,
  );
  assert.equal(
    context.source.releases.some((value) => value.latest),
    false,
  );
});

test("transient stale downloads are rechecked before the feed advances", async (t) => {
  const { tag, root, context } = await fixture(t);
  context.source.staleDownloads = 3;
  await publishRelease(tag, join(root, "publish"), context);
  assert.equal(context.source.staleDownloads, 0);
  assert.ok((await context.source.findRelease(tag)).latest);
});

test("replaced legacy feeds retry a stale redirect with the expected digest", async (t) => {
  const { tag, root, context } = await fixture(t);
  const { source } = context;
  const legacy = await source.api("/releases", {
    method: "POST",
    body: { tag_name: legacyChannelTag, prerelease: true },
  });
  const previous = Buffer.from(JSON.stringify({ version: "1.2.2" }));
  await source.upload(legacy, "latest.json", previous);
  const download = source.download.bind(source);
  const revisions = [];
  source.download = async (release, name, authenticated, repository, revision) => {
    const bytes = await download(release, name, authenticated, repository);
    if (authenticated || release !== legacy || name !== "latest.json" || bytes.equals(previous))
      return bytes;
    revisions.push(revision);
    return revision === createHash("sha256").update(bytes).digest("hex") ? bytes : previous;
  };
  await publishRelease(tag, join(root, "publish"), context);
  const expected = createHash("sha256")
    .update(legacy.assets.find((asset) => asset.name === "latest.json").bytes)
    .digest("hex");
  assert.deepEqual(revisions, [undefined, expected, undefined, expected]);
  assert.ok((await source.findRelease(tag)).latest);
});

test("preflight validates token writes even when repository role metadata is read-only", async (t) => {
  const { tag, context } = await fixture(t);
  const api = context.source.api.bind(context.source);
  context.source.api = (path = "", options = {}) => {
    if (options.method === "PATCH" || options.method === "POST") {
      throw new Error("GitHub release write: HTTP 403");
    }
    return api(path, options);
  };
  await assert.rejects(prepareRelease(tag, context), /HTTP 403/);
  context.source.releases = [];
  await assert.rejects(prepareRelease(tag, context), /HTTP 403/);
  assert.equal(context.source.releases.length, 0);
});

test("corrupt signed artifacts and an already published version stop publication", async (t) => {
  const { tag, root, context } = await fixture(t);
  const draft = await context.source.findRelease(tag);
  draft.assets[0].bytes = Buffer.from("corrupt");
  await assert.rejects(
    publishRelease(tag, join(root, "publish"), context),
    /signature verification failed/,
  );
  assert.equal(context.source.releases.filter((value) => !value.draft).length, 0);
  draft.draft = false;
  await assert.rejects(prepareRelease(tag, context), /Expected the source draft/);
});

test("private releases verify downloads through the authenticated API", async (t) => {
  const { tag, root, events, context } = await fixture(t, true);
  await publishRelease(tag, join(root, "publish"), context);
  const downloads = events.filter((event) => event[1] === "download");
  assert.ok(downloads.length > 0 && downloads.every((event) => event[4] === true));
  assert.match((await context.source.findRelease(tag)).body, /Sign in to GitHub/);
});

test("anonymous GitHub downloads carry no credential and lookup errors are not absence", async () => {
  const requests = [];
  const repository = new GitHubRepository(sourceRepository, "test-token", async (url, options) => {
    requests.push({ url, options });
    return new Response("payload");
  });
  assert.equal(
    (await repository.download({ tag_name: "uBench-v1.2.3" }, "test.exe", false)).toString(),
    "payload",
  );
  assert.equal(requests[0].options.headers, undefined);
  assert.equal(requests[0].options.cache, "no-cache");
  await repository.download(
    { tag_name: legacyChannelTag },
    "latest.json",
    false,
    legacySourceRepository,
  );
  assert.equal(
    requests[1].url,
    "https://github.com/YondFane/uTerm/releases/download/uTerm-updates/latest.json",
  );
  assert.equal(requests[1].options.headers, undefined);
  assert.equal(requests[1].options.cache, "no-cache");
  await repository.download(
    { tag_name: legacyChannelTag },
    "latest.json",
    false,
    legacySourceRepository,
    "expected-digest",
  );
  assert.equal(
    requests[2].url,
    "https://github.com/YondFane/uTerm/releases/download/uTerm-updates/latest.json?revision=expected-digest",
  );
  assert.equal(requests[2].options.headers, undefined);
  assert.throws(() => new GitHubRepository(sourceRepository, ""), /Missing publishing token/);
  const forbidden = new GitHubRepository(
    sourceRepository,
    "test-token",
    async () => new Response("", { status: 403 }),
  );
  await assert.rejects(forbidden.findRelease("uBench-v1.2.3"), /HTTP 403/);
  const missing = new GitHubRepository(
    sourceRepository,
    "test-token",
    async () => new Response("", { status: 404 }),
  );
  await assert.rejects(missing.findRelease("uBench-v1.2.3"), /HTTP 404/);
});

test("verification hashes streamed assets without buffering the response and rejects mismatched authenticated bytes", async () => {
  const sha256 = createHash("sha256").update("part onepart two").digest("hex");
  let corrupt = false;
  const repo = new GitHubRepository(sourceRepository, "test-token", async (url) => {
    if (url.endsWith("/releases/1"))
      return Response.json({
        assets: [
          { id: 2, name: "bundle", state: "uploaded", digest: "sha256:" + sha256, size: 16 },
        ],
      });
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from("part one"));
        controller.enqueue(Buffer.from(corrupt ? "part bad" : "part two"));
        controller.close();
      },
    });
    return {
      ok: true,
      body,
      arrayBuffer() {
        throw new Error("should stream");
      },
    };
  });
  const verify = () => repo.download({ id: 1 }, "bundle", true, undefined, undefined, true);
  assert.deepEqual(await verify(), { size: 16, sha256 });
  corrupt = true;
  await assert.rejects(verify(), /Authenticated download differs/);
});

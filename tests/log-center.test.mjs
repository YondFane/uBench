import test from "node:test";
import assert from "node:assert/strict";
import {
  LogBuffer,
  blankFilter,
  filterLines,
  logUrl,
  sourceLocation,
  logSources,
  otherWorkspaceRuns,
  exportLines,
} from "../src/lib/log-center.ts";
import {
  newGroup,
  newService,
  linkService,
  ownedTask,
  replaceGroup,
  readServiceBook,
} from "../src/lib/service-groups.ts";
const source = (id) => ({
  key: id + "/g",
  id,
  generation: "g",
  title: id,
  root: "/srv/" + id,
  running: true,
  created: 100,
});
const one = source("api"),
  two = source("worker");
const batch = (s, sequence, data, time = 1000, extra = {}) => ({
  id: s.id,
  generation: s.generation,
  sequence,
  gap: false,
  exited: false,
  error: null,
  chunks: [[time, Buffer.from(data).toString("base64")]],
  ...extra,
});

test("an absent source resumes its generation without duplicating exported lines", async () => {
  const logs = new LogBuffer();
  const next = { ...one, key: one.id + "/next", generation: "next" };
  const bytes = Buffer.from("record\npartial文\n");
  const first = batch(one, 123, bytes.subarray(0, -2));
  await logs.receive([one], [first]);
  assert.deepEqual(logs.cursors([]), []);
  assert.equal(logs.cursors([one])[0].after, 123);
  await logs.receive([one], [first, batch(one, 124, bytes.subarray(-2))]);
  assert.deepEqual(
    logs.snapshot().map((line) => line.text),
    ["record", "partial文"],
  );
  assert.equal(exportLines(logs.snapshot()).match(/record/g).length, 1);
  assert.equal(logs.cursors([next])[0].after, null);
  await logs.receive([next], [batch(next, 1, "record\n")]);
  assert.equal(logs.snapshot().length, 3);
  logs.cursors([]);
  logs.clear();
  assert.equal(logs.cursors([one])[0].after, 124);
  await logs.receive([one], [first]);
  assert.deepEqual(logs.snapshot(), []);
});

test("evicting old stream decoders keeps cursors for retained lines", async () => {
  const logs = new LogBuffer();
  await logs.receive([one], [batch(one, 23, "original\n")]);
  for (let i = 0; i < 135; i++) {
    const s = source("child" + i);
    logs.cursors([s]);
    await logs.receive([s], [batch(s, 1, "row\n")]);
  }
  assert.equal(logs.cursors([one])[0].after, 23);
});

test("log center retains split UTF-8, removes ANSI and reassembles partial lines across independent cursors", async () => {
  const logs = new LogBuffer();
  const message = Buffer.from("\x1b[32mINFO 开始服务\x1b[0m\r\npart");
  const sources = [one, two];
  assert.deepEqual(
    logs.cursors(sources).map((c) => c.after),
    [null, null],
  );
  await logs.receive(sources, [
    batch(one, 2, message.subarray(0, 11)),
    batch(two, 1, "WARN second\n", 1100),
  ]);
  await logs.receive(sources, [batch(one, 3, message.subarray(11), 1200)]);
  const current = logs.snapshot();
  assert.deepEqual(
    current.map((l) => l.text),
    ["INFO 开始服务", "WARN second", "part"],
  );
  assert.deepEqual(
    logs.cursors(sources).map((c) => c.after),
    [3, 1],
  );
  assert.equal(await logs.receive(sources, [batch(one, 3, message)]), false);
  await logs.receive(sources, [batch(one, 4, "ial\n99%\r100%", 1300, { exited: true })]);
  assert.deepEqual(
    logs.snapshot().map((l) => l.text),
    ["INFO 开始服务", "WARN second", "partial", "100%"],
  );
  assert.equal(logs.cursors(sources).length, 1);
  logs.clear();
  assert.equal(logs.snapshot().length, 0);
  assert.equal(logs.cursors(sources)[0].after, 1);
});

test("replay gaps drop incomplete text, rotation remains bounded and stale task generations cannot inject rows", async () => {
  const logs = new LogBuffer();
  await logs.receive([one], [batch(one, 1, "unfinished")]);
  await logs.receive(
    [one],
    [
      batch(one, 8, "fresh\n", 1001, { gap: true }),
      batch(one, 12, "stale\n", 1002, { generation: "other" }),
    ],
  );
  assert.equal(logs.snapshot()[0].gap, true);
  assert.deepEqual(
    logs
      .snapshot()
      .slice(1)
      .map((l) => l.text),
    ["fresh"],
  );
  await logs.receive([one], [batch(one, 9, "x\n".repeat(5800), 2000)]);
  assert.equal(logs.snapshot().length, 5000);
  assert.equal(logs.dropped, 802);
  await logs.receive([one], [batch(one, 10, "x".repeat(20000) + "\n", 3000)]);
  assert.ok(logs.snapshot().at(-1).text.endsWith("…"));
  const many = Array.from({ length: 33 }, (_, i) => source(String(i)));
  const ids = new Set();
  for (let n = 0; n < 3; n++) {
    const cursor = logs.cursors(many);
    assert.equal(cursor.length, 16);
    cursor.forEach((c) => ids.add(c.id));
  }
  assert.equal(ids.size, 33);
});

test("filters combine time, service, thread, trace ID and level with multiline exceptions", async () => {
  const logs = new LogBuffer();
  await logs.receive(
    [one, two],
    [
      batch(
        one,
        1,
        "2025-06-06T09:30:00.172Z ERROR [http-nio-8080-exec-1] traceId=abc123 Order failed\n    at demo.Order.find(Order.java:23)\n",
        Date.parse("2025-06-06T09:30:00.400Z"),
      ),
      batch(
        two,
        1,
        '{"level":"warning","thread":"worker-1","trace_id":"abc123","message":"Order"}\n',
        Date.parse("2025-06-06T09:30:00.100Z"),
      ),
    ],
  );
  const lines = logs.snapshot();
  assert.equal(lines[0].level, "WARN");
  assert.equal(lines[0].thread, "worker-1");
  assert.equal(lines[1].time, Date.parse("2025-06-06T09:30:00.172Z"));
  assert.equal(lines[1].time, lines[2].time);
  assert.equal(filterLines(lines, { ...blankFilter, trace: "ABC123" }).length, 3);
  const matches = filterLines(lines, {
    ...blankFilter,
    trace: "abc",
    thread: "nio",
    level: "ERROR",
    service: one.key,
    search: "order",
  });
  assert.equal(matches.length, 2);
  assert.match(exportLines(matches), /\[api\] 2025/);
  assert.ok(!exportLines(matches).includes("worker"));
});

test("log scope ignores other workspaces and non-run tasks and uses the exact group execution identity", () => {
  const workspace = {
    selectedWorkspace: "one",
    projects: [
      { workspaceId: "one", name: "Shop", directory: "/api" },
      { workspaceId: "two", name: "Elsewhere", directory: "/worker" },
    ],
  };
  const task = {
    spec: { id: "x" },
    generation: "a",
    task: { root: "/api/ui", action: "frontend:run|dev", name: "dev", created: 1 },
    running: true,
  };
  const tasks = [
    task,
    { ...task, task: { ...task.task, root: "/worker/ui" } },
    { ...task, task: { ...task.task, action: "frontend:install" } },
  ];
  const book = {
    groups: [
      {
        id: "test",
        services: [
          {
            id: "f",
            port: 4938,
            name: "Web",
            language: "frontend",
            directory: "/api",
            folder: "ui",
            script: "dev",
          },
        ],
      },
    ],
    bindings: { f: { id: "x", generation: "a" } },
  };
  const list = logSources(tasks, workspace, book);
  assert.equal(list.length, 1);
  assert.equal(list[0].title, "Web");
  assert.equal(list[0].group, "test");
  assert.equal(list[0].port, 4938);
  book.bindings.f.generation = "b";
  assert.equal(logSources(tasks, workspace, book)[0].group, undefined);
  assert.equal(logSources(tasks, workspace, book)[0].port, undefined);
});

test("stack links resolve Java, Python and frontend source strictly inside the service project", () => {
  assert.deepEqual(sourceLocation(" at com.test.Api$Foo.read(Api.java:89)", "/srv/a"), {
    relative: "com/test/Api.java",
    line: 89,
  });
  assert.deepEqual(sourceLocation('  File "/srv/a/a b/server.py", line 23, in read', "/srv/a"), {
    relative: "a b/server.py",
    line: 23,
  });
  assert.deepEqual(sourceLocation(" at read (file:///srv/a/src/main.ts:30:4)", "/srv/a"), {
    relative: "src/main.ts",
    line: 30,
  });
  assert.deepEqual(sourceLocation(" at run (C:\\code\\api\\src\\x.js:42:8)", "C:\\code\\api"), {
    relative: "src/x.js",
    line: 42,
  });
  assert.equal(sourceLocation(" at /srv/ab/secret.js:2:1", "/srv/a"), undefined);
  assert.equal(sourceLocation(" at ../secret.js:2:1", "/srv/a"), undefined);
  assert.equal(logUrl("open http://127.0.0.1:3000/api?q=1。"), "http://127.0.0.1:3000/api?q=1");
  assert.equal(logUrl("https://user:pass@example.org/"), undefined);
  assert.equal(logUrl("file:///etc/passwd"), undefined);
});

test("local time filters include the full last minute, combine with text and reject reversed ranges", async () => {
  const at = "2026-11-12T16:21";
  const logs = new LogBuffer();
  await logs.receive(
    [one],
    [
      batch(one, 1, "before\n", Date.parse(at) - 1),
      batch(one, 2, "first event\n", Date.parse(at)),
      batch(one, 3, "last event\n", Date.parse(at) + 59999),
      batch(one, 4, "after\n", Date.parse(at) + 60000),
    ],
  );
  const filter = { ...blankFilter, from: at, until: at };
  const texts = (extra = {}) =>
    filterLines(logs.snapshot(), { ...filter, ...extra }).map((line) => line.text);
  assert.deepEqual(texts(), ["first event", "last event"]);
  assert.deepEqual(texts({ search: "last" }), ["last event"]);
  assert.deepEqual(texts({ until: "2026-11-12T16:20" }), []);
  assert.deepEqual(texts({ from: "" }), ["before", "first event", "last event"]);
});

test("an exit with no new bytes closes the last partial line and releases the cursor", async () => {
  const logs = new LogBuffer();
  await logs.receive([one], [batch(one, 8, "final partial line")]);
  await logs.receive([one], [batch(one, 8, "", 1200, { exited: true })]);
  assert.deepEqual(logs.cursors([one]), []);
  assert.deepEqual(
    logs.snapshot().map((l) => l.text),
    ["final partial line"],
  );
  logs.cursors([]);
  assert.equal(logs.snapshot().length, 1);
});

test("bursts respect the line limit including previews and clear discards pending work", async (t) => {
  const logs = new LogBuffer();
  const sources = [one, two];
  let time = 0;
  t.mock.method(performance, "now", () => (time += 10));
  const burst = logs.receive(sources, [batch(one, 1, "row\n".repeat(16000))]);
  logs.clear();
  assert.equal(await burst, false);
  assert.deepEqual(logs.snapshot(), []);
  await logs.receive(sources, [batch(one, 2, "row\n".repeat(15000)), batch(two, 1, "last", 1200)]);
  assert.equal(logs.snapshot().length, 5000);
  assert.equal(logs.snapshot().at(-1).text, "last");
  await logs.receive(sources, [batch(two, 2, " line\n", 1500)]);
  assert.equal(logs.snapshot().length, 5000);
  assert.equal(logs.snapshot().at(-1).text, "last line");
  assert.equal(logs.dropped, 10001);
});

test("exact group runs retain their workspace through nested projects, restart and replay", async () => {
  const projects = [
    { workspaceId: "A", name: "Store", directory: "/repo" },
    { workspaceId: "B", name: "Other", directory: "/repo/front" },
  ];
  const service = {
    ...newService({ directory: "/repo", label: "Shop web" }, "frontend"),
    folder: "front",
    manager: "npm",
    script: "dev",
  };
  const group = { ...newGroup(), name: "Shop", services: [service] };
  const previous = {
    spec: { id: "job" },
    generation: "first",
    running: false,
    task: { root: "/repo/front", action: "frontend:run|dev", name: "dev", created: 10 },
  };
  const current = { ...previous, generation: "second", running: true };
  const standalone = { ...current, generation: "independent" };
  const empty = readServiceBook(null);
  let book = linkService(replaceGroup(empty, group), service, previous);
  const sources = (selectedWorkspace, count, tasks) => {
    const ws = { selectedWorkspace, projects: projects.slice(0, count) };
    const read = (id) => (id === "A" ? book : empty);
    return logSources(tasks, ws, read(selectedWorkspace), otherWorkspaceRuns(ws, read));
  };
  assert.equal(sources("A", 1, [previous])[0].group, group.id);
  assert.equal(sources("A", 2, [previous])[0].group, group.id);
  assert.deepEqual(sources("B", 2, [previous]), []);
  book = readServiceBook(JSON.stringify(linkService(book, service, current)));
  const tasks = [previous, current, standalone];
  const store = sources("A", 2, tasks);
  assert.deepEqual(
    store.map((s) => s.generation),
    ["second", "first"],
  );
  assert.ok(store.every((s) => s.group === group.id && s.title === "Shop web"));
  assert.equal(ownedTask(service, tasks, book.bindings), current);
  assert.equal(ownedTask(service, [previous], book.bindings), undefined);
  const other = sources("B", 2, tasks);
  assert.deepEqual(
    other.map((s) => s.generation),
    ["independent"],
  );
  assert.equal(other[0].group, undefined);
  const logs = new LogBuffer();
  await logs.receive(
    store,
    store.map((s, i) => batch(s, 1, "INFO record " + i + "\n")),
  );
  const filtered = filterLines(logs.snapshot(), { ...blankFilter, group: group.id });
  assert.equal(filtered.length, 2);
  assert.match(exportLines(filtered), /\[Shop web\]/);
  assert.equal(sources("A", 1, tasks).length, 3);
  assert.deepEqual(replaceGroup(book, group, true), empty);
});

test("replay ownership is bounded, validated and never used for stopping a previous generation", () => {
  const service = newService({ directory: "/api", label: "Shop API" }, "python");
  const group = { ...newGroup(), services: [service] };
  let book = replaceGroup(readServiceBook(null), group);
  for (let i = 0; i < 45; i++)
    book = linkService(book, service, { spec: { id: "job" }, generation: "v" + i });
  assert.equal(book.previousRuns.length, 32);
  assert.equal(book.previousRuns[0].generation, "v43");
  assert.equal(book.previousRuns.at(-1).generation, "v12");
  assert.deepEqual(readServiceBook(JSON.stringify(book)), book);
  for (const invalid of [
    [...book.previousRuns, book.previousRuns[0]],
    [{ id: "job", generation: "v", service: "unknown" }],
    [null],
  ]) {
    assert.throws(
      () => readServiceBook(JSON.stringify({ ...book, previousRuns: invalid })),
      /SERVICE_STORE/,
    );
  }
});

test("stack frames with severity words preserve the original thread and trace in filters and export", async () => {
  const logs = new LogBuffer();
  const lines = [
    "ERROR [main] traceId=order13 Failed to issue receipt",
    "    at com.shop.error.Report.run(Report.java:42)",
    "    at com.shop.debug.trace.Main.main(Main.java:16)",
  ];
  await logs.receive([one], [batch(one, 1, lines.join("\n") + "\n")]);
  await logs.receive([one], [batch(one, 2, "INFO [worker-1] traceId=next other record\n", 2000)]);
  for (const filter of [{ trace: "order13" }, { thread: "main" }, { level: "ERROR" }]) {
    const matches = filterLines(logs.snapshot(), { ...blankFilter, ...filter });
    assert.deepEqual(
      matches.map((line) => line.text),
      lines,
    );
    assert.ok(
      matches.every(
        (line) => line.thread === "main" && line.trace === "order13" && line.level === "ERROR",
      ),
    );
    const data = exportLines(matches);
    for (const line of lines) assert.ok(data.includes(line));
    assert.doesNotMatch(data, /other record/);
  }
  assert.equal(logs.snapshot().at(-1).trace, "next");
});

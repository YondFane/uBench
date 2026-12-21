import { test } from "node:test";
import assert from "node:assert/strict";
import {
  newService,
  newGroup,
  validateGroup,
  serviceRoots,
  readServiceBook,
  replaceGroup,
  runServiceGroup,
  cloneGroup,
  ownedTask,
  serviceRoot,
} from "../src/lib/service-groups.ts";
const roots = [
  { label: "API", directory: "/srv/api" },
  { label: "Web", directory: "/srv/site" },
];
function fixture() {
  const api = { ...newService(roots[0], "python"), port: 8000, path: "/health", timeout: 2 };
  const web = {
    ...newService(roots[1], "frontend"),
    folder: "ui",
    manager: "npm",
    script: "dev",
    dependsOn: [api.id],
  };
  const group = { ...newGroup(), services: [web, api] };
  const events = [];
  const snapshot = [];
  const bindings = {};
  let time = 0;
  const controller = new AbortController();
  const plan = {
    group,
    roots,
    bindings,
    variables: { [api.id]: "MODE=dev" },
    action: "start",
    signal: controller.signal,
  };
  const host = {
    now: () => time,
    wait: async (ms) => {
      time += ms;
    },
    tasks: async () => snapshot,
    prepare: async (s, environment) => {
      events.push("check " + s.name);
      if (s === api) assert.equal(environment.MODE, "dev");
      return async () => {
        events.push("start " + s.name);
        const t = {
          spec: { id: "task-" + s.id },
          generation: "generation-" + time,
          running: true,
          code: null,
          task: {
            root: serviceRoot(s),
            action: s === web ? "frontend:run|dev" : "python:run|http://127.0.0.1:8000",
          },
        };
        snapshot.push(t);
        return t;
      };
    },
    stop: async (t, force) => {
      events.push(
        (force ? "force " : "stop ") + (t.task.action.startsWith("python") ? "API" : "Web"),
      );
      t.running = false;
    },
    probe: async (s, available) => {
      if (!available) events.push("probe " + s.name);
      return { ready: available || time >= 800, status: null };
    },
    link: (s, t) => {
      bindings[s.id] = { id: t.spec.id, generation: t.generation };
    },
    phase: () => {},
  };
  return { api, web, group, events, snapshot, bindings, controller, plan, host };
}
test("service roots use the current workspace, include worktrees and normalize Windows paths", () => {
  const projects = [
    {
      name: "A",
      directory: "/one",
      workspaceId: "work",
      worktrees: [
        { name: "b", path: "/branch" },
        { name: "gone", path: "/gone", missing: true },
      ],
    },
    { name: "B", directory: "/other" },
  ];
  assert.deepEqual(
    serviceRoots({ projects, selectedWorkspace: "work" }).map((s) => s.directory),
    ["/one", "/branch"],
  );
  assert.deepEqual(
    serviceRoots({ projects }).map((s) => s.directory),
    ["/other"],
  );
  const { web } = fixture();
  assert.equal(
    serviceRoot({ ...web, directory: "C:\\Code\\Web", folder: "apps/site" }),
    "c:\\code\\web\\apps\\site",
  );
});
test("service group validation prevents cycles, duplicate ports, missing projects and invalid working directories", () => {
  const { group, api, web } = fixture();
  assert.deepEqual(validateGroup(group, roots), [api, web]);
  for (const patch of [
    { port: 8000 },
    { folder: "../outside" },
    { name: api.name },
    { path: "//remote" },
    { dependsOn: ["missing"] },
    { dependsOn: [web.id] },
    { script: "-x" },
  ])
    assert.throws(() => validateGroup({ ...group, services: [api, { ...web, ...patch }] }, roots));
  assert.throws(() =>
    validateGroup({ ...group, services: [web, { ...api, dependsOn: [web.id] }] }, roots),
  );
  assert.throws(() => validateGroup(group, roots.slice(1)));
  const clone = cloneGroup(group);
  assert.notEqual(group.services[0].id, clone.services[0].id);
  assert.equal(clone.services[0].dependsOn[0], clone.services[1].id);
});
test("service presets never serialize runtime variables, reject corrupt data and prune bindings", async () => {
  const { group, host, plan, bindings } = fixture();
  await runServiceGroup(plan, host);
  const valid = replaceGroup({ groups: [], bindings }, group);
  const raw = JSON.stringify(valid);
  assert.ok(!raw.includes("MODE"));
  assert.deepEqual(readServiceBook(raw), valid);
  assert.deepEqual(replaceGroup(valid, group, true), { groups: [], bindings: {} });
  assert.throws(() => readServiceBook('{"groups":[null]}'));
  assert.throws(() => readServiceBook('{"groups":[],"bindings":{"unknown":null}}'));
});
test("services wait for readiness, reuse their own tasks and stop in reverse order", async () => {
  const { host, plan, events, api, bindings, snapshot } = fixture();
  await runServiceGroup(plan, host);
  assert.deepEqual(events, [
    "check API",
    "check Web",
    "start API",
    "probe API",
    "probe API",
    "probe API",
    "start Web",
  ]);
  assert.equal(ownedTask(api, snapshot, bindings), snapshot[0]);
  await runServiceGroup(plan, host);
  assert.equal(events.filter((s) => s.startsWith("start ")).length, 2);
  await runServiceGroup({ ...plan, action: "restart" }, host);
  assert.deepEqual(events.slice(-5), [
    "stop Web",
    "stop API",
    "start API",
    "probe API",
    "start Web",
  ]);
  await runServiceGroup({ ...plan, action: "stop" }, host);
  assert.deepEqual(events.slice(-2), ["stop Web", "stop API"]);
  assert.ok(snapshot.every((t) => !t.running));
});
test("replaced tasks and independent launches are never stopped by group operations", async () => {
  const { host, plan, events, snapshot } = fixture();
  await runServiceGroup(plan, host);
  snapshot[0].generation = "external";
  await assert.rejects(runServiceGroup({ ...plan, action: "restart" }, host));
  assert.equal(
    events.some((v) => v.startsWith("stop ")),
    false,
  );
  await runServiceGroup({ ...plan, action: "force" }, host);
  assert.equal(events.at(-1), "force Web");
  assert.equal(snapshot[0].running, true);
});
test("port conflicts, invalid environment and invalid late configs fail before the first launch", async () => {
  const { host, plan, events, web } = fixture();
  await assert.rejects(
    runServiceGroup(plan, { ...host, probe: async () => ({ ready: false }) }),
    /8000/,
  );
  await assert.rejects(
    runServiceGroup({ ...plan, variables: { ...plan.variables, [web.id]: "INVALID" } }, host),
  );
  await assert.rejects(
    runServiceGroup(plan, {
      ...host,
      prepare: async (s, env) => {
        if (s === web) throw Error("FRONTEND_SCRIPT_INVALID");
        return host.prepare(s, env);
      },
    }),
  );
  assert.equal(
    events.some((v) => v.startsWith("start ")),
    false,
  );
});
test("readiness timeout and cancellation retain the started process but skip dependants", async () => {
  const { host, plan, events, snapshot, controller } = fixture();
  await assert.rejects(
    runServiceGroup(plan, {
      ...host,
      probe: async (_, available) => ({ ready: available, status: 503 }),
    }),
    /503/,
  );
  assert.deepEqual(
    events.filter((v) => v.startsWith("start ")),
    ["start API"],
  );
  assert.ok(snapshot[0].running);
  await assert.rejects(
    runServiceGroup(plan, {
      ...host,
      probe: async () => {
        controller.abort();
        return { ready: true };
      },
    }),
  );
  assert.equal(snapshot.length, 1);
  await runServiceGroup({ ...plan, action: "stop", signal: new AbortController().signal }, host);
  assert.ok(!snapshot[0].running);
});

test("restart validates the last target before stopping either running generation", async () => {
  const { group, host, plan, events, web, snapshot, bindings } = fixture();
  await runServiceGroup(plan, host);
  const original = structuredClone({ snapshot, bindings });
  events.length = 0;
  const restart = { ...plan, action: "restart" };
  await assert.rejects(
    runServiceGroup(restart, {
      ...host,
      prepare: async (s, env) => {
        if (s === web) throw Error("FRONTEND_SCRIPT_INVALID");
        return host.prepare(s, env);
      },
    }),
    /Web/,
  );
  assert.deepEqual(events, ["check API"]);
  assert.deepEqual({ snapshot, bindings }, original);
  assert.equal(snapshot.length, group.services.length);
  await runServiceGroup(restart, host);
  assert.deepEqual(events.slice(1, 5), ["check API", "check Web", "stop Web", "stop API"]);
});

test("readiness budgets shrink across retries and late successes never start a dependant", async () => {
  for (const [duration, pass] of [
    [349, true],
    [351, false],
  ]) {
    const { api, host, plan, events, snapshot } = fixture();
    api.timeout = 1;
    const budgets = [];
    host.probe = async (_s, available, budget) => {
      if (available) return { ready: true, status: null };
      budgets.push(budget);
      const first = budgets.length === 1;
      await host.wait(first ? 200 : duration);
      return { ready: !first, status: first ? 503 : 200 };
    };
    const outcome = runServiceGroup(plan, host);
    if (pass) await outcome;
    else await assert.rejects(outcome, /API.*503/);
    assert.deepEqual(budgets, [1000, 350]);
    assert.equal(events.includes("start Web"), pass);
    assert.equal(snapshot[0].running, true);
  }
});

test("a first response after the deadline cannot report success or start a dependant", async () => {
  const { api, host, plan, events, snapshot } = fixture();
  api.timeout = 1;
  host.probe = async (_s, available) => {
    if (!available) await host.wait(1320);
    return { ready: true, status: available ? null : 200 };
  };
  await assert.rejects(runServiceGroup(plan, host), /API.*\/health/);
  assert.equal(snapshot.length, 1);
  assert.equal(snapshot[0].running, true);
  assert.ok(!events.includes("start Web"));
});

test("a slow unsuccessful probe consumes the remaining time without another retry", async () => {
  const { api, host, plan, events } = fixture();
  api.timeout = 1;
  let probes = 0;
  host.probe = async (_s, available) => {
    if (available) return { ready: true };
    probes++;
    await host.wait(800);
    return { ready: probes > 1, status: 503 };
  };
  await assert.rejects(runServiceGroup(plan, host), /API.*503/);
  assert.equal(probes, 1);
  assert.equal(host.now(), 1000);
  assert.ok(!events.includes("start Web"));
});

test("a dependency lost during a port check, downstream wait or final snapshot prevents success", async () => {
  for (const stage of ["port", "wait", "final"]) {
    const { web, host, plan, snapshot, events } = fixture();
    if (stage === "port") {
      web.port = 8025;
      const probe = host.probe;
      host.probe = async (s, available, ...args) => {
        if (s === web && available && snapshot.length) snapshot[0].running = false;
        return probe(s, available, ...args);
      };
    } else if (stage === "wait") {
      const wait = host.wait;
      host.wait = async (ms) => {
        await wait(ms);
        if (snapshot.length === 2) snapshot[0].running = false;
      };
    } else {
      host.phase = (s, phase) => {
        if (s === web && phase === "running") snapshot[0].generation = "replacement";
      };
    }
    await assert.rejects(runServiceGroup(plan, host), /API/);
    assert.equal(events.includes("start Web"), stage !== "port");
    assert.ok(!events.some((e) => e.startsWith("stop ")));
    if (stage !== "port") assert.equal(snapshot[1].running, true);
  }
});

test("parallel groups start independent members together and respect dependency barriers", async () => {
  const { group, web, api, host, plan, events } = fixture();
  const service = { ...newService(roots[1], "python"), name: "Worker" };
  group.services.push(service);
  group.strategy = "parallel";
  const clone = cloneGroup(group);
  assert.equal(clone.strategy, "parallel");
  assert.equal(
    readServiceBook(JSON.stringify({ groups: [clone], bindings: {} })).groups[0].strategy,
    "parallel",
  );
  assert.throws(() => validateGroup({ ...group, strategy: "unknown" }));
  const original = host.prepare;
  let release;
  const barrier = new Promise((resolve) => (release = resolve));
  let concurrent = 0;
  host.prepare = async (s, env) => {
    const invoke = await original(s, env);
    return async () => {
      if (s !== web) {
        if (++concurrent === 2) release();
        await barrier;
      }
      return invoke();
    };
  };
  host.phase = (s, phase) => {
    if (phase === "running") events.push("ready " + s.name);
  };
  await runServiceGroup(plan, host);
  for (const name of [api.name, service.name])
    assert.ok(events.indexOf("ready " + name) < events.indexOf("start Web"));
  assert.ok(events.indexOf("start Worker") < events.indexOf("probe API"));
});

test("a parallel failure waits for sibling launches, retains their bindings and skips dependants", async () => {
  const { group, api, web, host, bindings, plan, events } = fixture();
  const service = { ...newService(roots[1], "python"), name: "Worker" };
  group.services.push(service);
  group.strategy = "parallel";
  const original = host.prepare;
  host.prepare = async (s, env) => {
    const start = await original(s, env);
    if (s === api)
      return async () => {
        throw Error("Unavailable");
      };
    return async () => {
      await new Promise((resolve) => setImmediate(resolve));
      return start();
    };
  };
  const phases = new Map();
  host.phase = (s, phase) => phases.set(s, phase);
  await assert.rejects(runServiceGroup(plan, host), /API · Unavailable/);
  assert.ok(bindings[service.id]);
  assert.equal(bindings[web.id], undefined);
  assert.equal(phases.get(api), "failed");
  assert.equal(phases.get(service), "cancelled");
  assert.ok(!events.includes("start Web"));
  assert.ok(!events.some((e) => e.startsWith("stop ")));
});

test("parallel preflight checks all services before any start, and cancellation skips waiting batches", async () => {
  for (const cancel of [true, false]) {
    const { group, host, plan, controller, events } = fixture();
    group.strategy = "parallel";
    const prepare = host.prepare;
    host.prepare = async (s, env) => {
      if (!cancel && s.name === "Web") throw Error("Invalid");
      const launch = await prepare(s, env);
      return async () => {
        const task = await launch();
        controller.abort();
        return task;
      };
    };
    await assert.rejects(runServiceGroup(plan, host));
    assert.equal(events.includes("start API"), cancel);
    assert.ok(!events.includes("start Web"));
  }
});

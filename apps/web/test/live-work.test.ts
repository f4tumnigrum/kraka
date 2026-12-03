import { expect, test } from "bun:test";
import type { ThreadStart } from "@kraka/interface-core";
import {
  CAPABILITY_IDS,
  ExecutorCapabilitiesSchema,
  RequestResultSchema,
  SessionConfigurationSchema,
} from "@kraka/protocol";
import * as v from "valibot";
import { rejection } from "../../../tools/fixtures/shared/settled";
import { workClient } from "../src/platform/live/live-work";
import { usageWindow } from "../src/platform/live/usage-feed";
import { LinkDouble, sendable } from "./link-double";

type Change = Record<string, unknown>;

const result = (value: unknown) => v.parse(RequestResultSchema, value);

const plain = (value: unknown): unknown => value;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function capabilities(instanceId: string, family: string, without: readonly string[] = []) {
  return v.parse(ExecutorCapabilitiesSchema, {
    instanceId,
    family,
    version: 1,
    checkedAt: 1,
    matrix: Object.fromEntries(
      CAPABILITY_IDS.map((id) => [
        id,
        without.includes(id) ? { kind: "unsupported", reason: "no" } : { kind: "native" },
      ]),
    ),
    permission: { ceiling: "edits", selected: "ask" },
  });
}

const executors = [
  capabilities("exe-claude", "claude-code"),
  capabilities("exe-codex", "codex", ["forkAtRound"]),
];

function connectWith(link: LinkDouble, options: { readonly minor?: number } = {}): void {
  link.connect(options);
  const session = sendable(options);
  if (session.phase !== "sendable") throw Error("Expected a sendable session");
  link.setSession({
    ...session,
    configuration: v.parse(SessionConfigurationSchema, {
      ...session.configuration,
      executors,
    }),
  });
}

const layer = (state: string) => ({ state, verifiedAt: null });

function refreshed(instanceId: string): unknown {
  const signedIn = instanceId === "exe-claude" ? "yes" : "no";
  return result({
    kind: "executorRefreshed",
    instanceId,
    displayName: instanceId === "exe-claude" ? "Claude at work" : "Codex",
    enabled: true,
    configurationVersion: "1",
    snapshot: null,
    readiness: {
      configured: layer("yes"),
      installed: layer("yes"),
      authenticated: layer(signedIn),
      model: layer("yes"),
      operation: layer("yes"),
    },
    models: {
      checkedAt: 1,
      models: [
        {
          id: `${instanceId}-big`,
          slug: "big",
          displayName: "Big",
          isDefault: true,
          options: { effort: { kind: "enum", values: ["low", "high"] }, fast: { kind: "boolean" } },
          contextWindowTokens: 200_000,
        },
        {
          id: `${instanceId}-small`,
          slug: "small",
          displayName: "Small",
          isDefault: false,
          options: {},
          unavailableReason: "endpoint unreachable",
        },
      ],
    },
    binaryVersion: null,
    variables: [],
    compatibilityAdvisory: null,
    versionAdvisory: null,
  });
}

function project(id: string, root: Change | null, source: Change | null = null): unknown {
  return {
    id,
    environmentId: "studio",
    version: "1",
    ...(root === null ? {} : { root }),
    ...(source === null ? {} : { source }),
  };
}

const repoRoot = {
  directoryId: "dir-1",
  generation: "1",
  realPath: "/srv/atlas",
  repository: { host: "example.com", port: null, path: "team/atlas" },
  origin: null,
  relativeToCheckout: null,
};

function scriptCatalog(link: LinkDouble): void {
  link.answer("project.list", () =>
    result({
      kind: "projectList",
      projects: [
        project("prj-atlas", repoRoot),
        project("prj-notes", { ...repoRoot, realPath: "/srv/notes", repository: null }),
      ],
    }),
  );
  link.answer("executor.refresh", (payload) => refreshed(payload.instanceId) as never);
}

async function ready() {
  const link = new LinkDouble();
  scriptCatalog(link);
  const work = workClient(link);
  connectWith(link);
  await flush();
  await flush();
  return { link, work };
}

test("the connection follows the session, its problem and pairing", () => {
  const link = new LinkDouble();
  const work = workClient(link);
  expect(work.connection.get()).toMatchObject({ link: "connecting", problem: null, pairing: null });
  link.connect({ local: false });
  expect(work.connection.get()).toMatchObject({
    link: "connected",
    environmentId: "studio",
    local: false,
    version: null,
    problem: null,
  });
  expect(work.connection.get().permissions).toContain("thread.send");
  link.setSession({ generation: 3, phase: "opening" });
  expect(work.connection.get().link).toBe("reconnecting");
  link.setState({
    session: {
      generation: 4,
      phase: "failed",
      failure: { stage: "route", reason: "connectionRefused" } as never,
    },
    reconnecting: true,
  });
  expect(work.connection.get().link).toBe("reconnecting");
  link.setState({ reconnecting: false });
  expect(work.connection.get().link).toBe("offline");
  link.setState({ reconnecting: true });
  expect(work.connection.get().link).toBe("connecting");
  link.setState({ reconnecting: false });
  link.disconnect();
  expect(work.connection.get()).toMatchObject({
    link: "offline",
    problem: "local.client.offline",
    permissions: [],
  });
  link.setSession({ generation: 4, phase: "unpaired", reason: "keyMissing" });
  expect(work.connection.get()).toMatchObject({
    link: "offline",
    problem: "local.web.maybe_lost",
    pairing: { stage: "identify", code: null, permissions: [] },
  });
  link.setSession({ generation: 5, phase: "unpaired", reason: "notRegistered" });
  expect(work.connection.get().pairing).toEqual({ stage: "request", code: null, permissions: [] });
  link.setSession({ generation: 6, phase: "unpaired", reason: "pendingExchange" });
  expect(work.connection.get().pairing).toEqual({ stage: "approve", code: null, permissions: [] });
  link.setState({
    pairing: { confirmationCode: "123456", permissions: ["thread.view", "thread.send"] } as never,
  });
  expect(work.connection.get().pairing).toEqual({
    stage: "approve",
    code: "123456",
    permissions: ["thread.view", "thread.send"],
  });
});

test("the catalog joins configured executors, refreshed models and options, and projects", async () => {
  const { link, work } = await ready();
  const catalog = work.catalog.get();
  expect(catalog.projects).toEqual([
    { id: "prj-atlas", name: "atlas", root: "/srv/atlas", repository: true, scratch: false },
    { id: "prj-notes", name: "notes", root: "/srv/notes", repository: false, scratch: false },
  ]);
  expect(catalog.executors.map((held) => [held.id, held.family, held.name, held.signedIn])).toEqual(
    [
      ["exe-claude", "claude-code", "Claude at work", "yes"],
      ["exe-codex", "codex", "Codex", "no"],
    ],
  );
  const claude = catalog.executors[0];
  expect(claude?.ceiling).toBe("edits");
  expect(claude?.mode).toBe("ask");
  expect(claude?.models).toEqual([
    {
      id: "exe-claude-big",
      name: "Big",
      isDefault: true,
      contextWindowTokens: 200_000,
      options: [
        { key: "effort", kind: "enum", values: ["low", "high"] },
        { key: "fast", kind: "boolean", values: [] },
      ],
      unavailable: null,
    },
    {
      id: "exe-claude-small",
      name: "Small",
      isDefault: false,
      contextWindowTokens: null,
      options: [],
      unavailable: "endpoint unreachable",
    },
  ]);
  expect(catalog.executors[1]?.capabilities).not.toContain("forkAtRound");
  expect(claude?.capabilities).toContain("forkAtRound");
  expect(plain(link.callsOf("executor.refresh"))).toEqual([
    { projectId: "prj-atlas", instanceId: "exe-claude" },
    { projectId: "prj-atlas", instanceId: "exe-codex" },
  ]);
  link.setState({ local: false });
  await flush();
  expect(link.callsOf("executor.refresh")).toHaveLength(2);
  expect(link.callsOf("project.list")).toHaveLength(1);
  link.disconnect();
  expect(work.catalog.get()).toEqual({ projects: [], executors: [] });
});

function snapshot(instanceId: string, patch: Change = {}): unknown {
  return {
    source: { instanceId, credentialVersion: null, account: null, endpoint: "api" },
    version: 1,
    lastSuccessAt: 50,
    lastAttemptAt: 50,
    outcome: "success",
    state: { kind: "fresh" },
    windows: [],
    ...patch,
  };
}

const quotaWindow = (id: string, patch: Change = {}) => ({
  id,
  kind: "rolling",
  unit: "percent",
  durationMinutes: 300,
  used: 40,
  remaining: 60,
  resetAt: Date.now() + 3_600_000,
  observedAt: 50,
  stale: false,
  ...patch,
});

test("quotas map every state, labels, plans and credits, and subscribe only while observed", async () => {
  const { link, work } = await ready();
  const past = Date.now() - 1_000;
  link.answer("executor.readQuota", (payload) =>
    result({
      kind: "accountQuota",
      snapshot:
        payload.instanceId === "exe-claude"
          ? snapshot("exe-claude", {
              planType: "Max",
              credits: { hasCredits: true, unlimited: false, balance: "12.40" },
              windows: [
                quotaWindow("five_hour"),
                quotaWindow("weekly", {
                  durationMinutes: 10080,
                  label: "Fable",
                  remaining: null,
                  used: 76,
                }),
                quotaWindow("old", { resetAt: past }),
              ],
            })
          : snapshot("exe-codex", { state: { kind: "unavailable", reason: "unsupported" } }),
    }),
  );
  expect(plain(link.callsOf("executor.readQuota"))).toEqual([]);
  const stop = work.quotas.subscribe(() => undefined);
  await flush();
  expect(plain(link.callsOf("executor.readQuota"))).toEqual([
    { instanceId: "exe-claude", subscribe: true },
    { instanceId: "exe-codex", subscribe: true },
  ]);
  const [claude, codex] = work.quotas.get();
  expect(claude).toEqual({
    instanceId: "exe-claude",
    standing: "current",
    plan: "Max",
    credits: { unlimited: false, balance: "12.40" },
    observedAt: 50,
    windows: [
      {
        id: "five_hour",
        label: null,
        minutes: 300,
        remaining: 60,
        resetAt: claude?.windows[0]?.resetAt ?? 0,
        stale: false,
      },
      {
        id: "weekly",
        label: "Fable",
        minutes: 10080,
        remaining: 24,
        resetAt: claude?.windows[1]?.resetAt ?? 0,
        stale: false,
      },
      { id: "old", label: null, minutes: 300, remaining: 60, resetAt: past, stale: true },
    ],
  });
  expect(codex).toMatchObject({ standing: "unsupported", plan: null, credits: null, windows: [] });

  link.notice({
    kind: "executor.quotaChanged",
    source: { instanceId: "exe-codex", credentialVersion: null, account: null, endpoint: "api" },
    version: 2,
  } as never);
  await flush();
  expect(plain(link.callsOf("executor.readQuota").at(-1))).toEqual({ instanceId: "exe-codex" });

  stop();
  await flush();
  expect(plain(link.callsOf("executor.readQuota").slice(-2))).toEqual([
    { instanceId: "exe-claude", subscribe: false },
    { instanceId: "exe-codex", subscribe: false },
  ]);
  const calls = link.callsOf("executor.readQuota").length;
  link.notice({
    kind: "executor.quotaChanged",
    source: { instanceId: "exe-codex", credentialVersion: null, account: null, endpoint: "api" },
    version: 3,
  } as never);
  await flush();
  expect(link.callsOf("executor.readQuota")).toHaveLength(calls);
});

test("quota states map to standings and refresh replaces one account", async () => {
  const { link, work } = await ready();
  const states: readonly [unknown, string][] = [
    [{ kind: "neverObserved" }, "unread"],
    [{ kind: "stale", reason: "resetReached" }, "stale"],
    [{ kind: "unavailable", reason: "probeFailed" }, "failed"],
  ];
  for (const [state] of states) {
    link.answer("executor.refreshQuota", () =>
      result({ kind: "accountQuota", snapshot: snapshot("exe-claude", { state }) }),
    );
  }
  for (const [, standing] of states) {
    await work.refreshQuota("exe-claude");
    expect(plain(work.quotas.get().map((quota) => quota.standing))).toEqual([standing]);
  }
  link.reject("executor.refreshQuota", { kind: "notFound" });
  link.disconnect();
  expect(await rejection(work.refreshQuota("exe-claude"))).toMatchObject({
    key: "local.client.offline",
  });
  expect(work.quotas.get()).toEqual([]);
});

test("usage windows cover 24 local hours or 7, 30 and 90 local days ending now", () => {
  const now = new Date(2026, 11, 2, 15, 37, 12).getTime();
  const day = usageWindow("day", now);
  expect(day.grain).toBe("hour");
  expect(new Date(day.from).getMinutes()).toBe(0);
  expect(new Date(day.from)).toEqual(new Date(2026, 11, 1, 16, 0, 0));
  expect(day.to).toBe(now + 1);
  for (const [period, first] of [
    ["week", new Date(2026, 10, 26)],
    ["month", new Date(2026, 10, 3)],
    ["quarter", new Date(2026, 8, 4)],
  ] as const) {
    const window = usageWindow(period, now);
    expect(window.grain).toBe("day");
    expect(new Date(window.from)).toEqual(first);
    expect(window.to).toBe(now + 1);
  }
});

const counters = (input: number) => ({
  uncachedInput: input,
  cacheRead: 100,
  cacheWrite: 10,
  output: 5,
  reasoning: 2,
  total: input + 115,
});

test("usage history maps buckets, prices only dollars and refuses old daemons", async () => {
  const { link, work } = await ready();
  link.answer("usage.readHistory", () =>
    result({
      kind: "usageHistory",
      grain: "day",
      starts: [1_000, 2_000],
      buckets: [
        {
          start: 1_000,
          instanceId: "exe-claude",
          model: "big",
          counters: counters(50),
          amount: 1.5,
          currency: "USD",
          amountByKind: { input: 0.5, cacheRead: 0.1, cacheWrite: 0.4, output: 0.5 },
          cacheSavings: 0.2,
          records: 3,
          unpricedRecords: 0,
          unpricedTokens: 0,
        },
        {
          start: 2_000,
          instanceId: "exe-codex",
          model: null,
          counters: { ...counters(20), cacheWrite: null },
          amount: 2,
          currency: "EUR",
          amountByKind: null,
          cacheSavings: null,
          records: 1,
          unpricedRecords: 0,
          unpricedTokens: 0,
        },
        {
          start: 2_000,
          instanceId: "exe-claude",
          model: "local",
          counters: counters(7),
          amount: null,
          currency: null,
          amountByKind: null,
          cacheSavings: null,
          records: 1,
          unpricedRecords: 1,
          unpricedTokens: 122,
        },
      ],
      threads: [
        { instanceId: "exe-claude", count: 3 },
        { instanceId: "exe-codex", count: 1 },
      ],
      threadCount: 4,
      observedAt: 3_000,
    }),
  );
  link.reject("usage.readHistory", { kind: "usageWindowTooWide", grain: "day", maxBuckets: 92 });
  const history = await work.usageHistory("week");
  const [query] = link.callsOf("usage.readHistory");
  expect(query?.grain).toBe("day");
  expect(query?.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(history).toEqual({
    grain: "day",
    starts: [1_000, 2_000],
    buckets: [
      {
        start: 1_000,
        instanceId: "exe-claude",
        model: "big",
        tokens: { input: 50, cacheRead: 100, cacheWrite: 10, output: 5 },
        cost: 1.5,
        costByKind: { input: 0.5, cacheRead: 0.1, cacheWrite: 0.4, output: 0.5 },
        saved: 0.2,
        unpricedTokens: 0,
      },
      {
        start: 2_000,
        instanceId: "exe-codex",
        model: null,
        tokens: { input: 20, cacheRead: 100, cacheWrite: 0, output: 5 },
        cost: null,
        costByKind: null,
        saved: null,
        unpricedTokens: 125,
      },
      {
        start: 2_000,
        instanceId: "exe-claude",
        model: "local",
        tokens: { input: 7, cacheRead: 100, cacheWrite: 10, output: 5 },
        cost: null,
        costByKind: null,
        saved: null,
        unpricedTokens: 122,
      },
    ],
    threads: { "exe-claude": 3, "exe-codex": 1 },
    threadCount: 4,
  });

  expect(await rejection(work.usageHistory("quarter"))).toMatchObject({
    key: "err.usage.query_too_large",
  });

  const old = new LinkDouble();
  const legacy = workClient(old);
  old.connect({ minor: 9 });
  expect(await rejection(legacy.usageHistory("day"))).toMatchObject({
    key: "local.client.daemon_too_old",
  });

  const early = new LinkDouble();
  const waiting = workClient(early);
  early.answer("usage.readHistory", () =>
    result({
      kind: "usageHistory",
      grain: "hour",
      starts: [],
      buckets: [],
      threads: [],
      threadCount: 0,
      observedAt: 1,
    }),
  );
  const pending = waiting.usageHistory("day");
  early.connect();
  expect(await pending).toMatchObject({ grain: "hour", buckets: [], threadCount: 0 });
  early.disconnect();
  expect(await rejection(waiting.usageHistory("day"))).toMatchObject({
    key: "local.client.offline",
  });
});

const draft = {
  text: "Fix the cache",
  mentions: ["src/cache.ts"],
  attachments: [{ id: "a", name: "notes.txt", media: "text/plain", bytes: 2, data: "aGk=" }],
};

function start(patch: Partial<ThreadStart> = {}): ThreadStart {
  return {
    projectId: "prj-atlas",
    checkout: "new",
    base: "main",
    executor: {
      instanceId: "exe-claude",
      model: { id: "exe-claude-big", options: { effort: "high" } },
    },
    mode: "edits",
    input: draft,
    ...patch,
  };
}

test("starting a thread prepares a worktree, uploads attachments and sends the first input", async () => {
  const { link, work } = await ready();
  link.uploaded = (upload) =>
    ({ reference: { kind: "file", id: upload.attachmentId, version: "1" } }) as never;
  link.answer("worktree.prepare", (payload) =>
    result({
      kind: "worktreeBaseSelected",
      projectId: payload.projectId,
      worktreeId: "worktreeId" in payload ? payload.worktreeId : "x",
      branch: null,
      baseRef: "main",
      commit: "a".repeat(40),
    }),
  );
  link.answer("thread.start", () =>
    result({
      kind: "threadStarted",
      threadId: "thread-new",
      messageId: "m",
      roundId: "r",
      attemptId: "a",
      deliveryId: "d",
    }),
  );
  expect(await work.startThread(start())).toBe("thread-new");
  const [prepare] = link.callsOf("worktree.prepare");
  expect(prepare).toMatchObject({ projectId: "prj-atlas", branch: null, baseRef: "main" });
  const [sent] = link.callsOf("thread.start");
  expect(sent).toMatchObject({
    projectId: "prj-atlas",
    instanceId: "exe-claude",
    requestedMode: "edits",
    model: { id: "exe-claude-big", options: { effort: "high" } },
    content: {
      text: "Fix the cache",
      references: [{ kind: "mention", path: "src/cache.ts", availability: "available" }],
    },
  });
  expect(plain(sent?.worktreeId)).toBe(
    prepare && "worktreeId" in prepare ? prepare.worktreeId : "",
  );
  expect(plain(sent?.content.attachments)).toEqual([
    { kind: "text", id: link.uploads[0]?.attachmentId ?? "", version: "1" },
  ]);
  expect(Array.from(link.uploads[0]?.bytes ?? [])).toEqual([104, 105]);
  expect(plain(link.uploads[0]?.target)).toEqual({ kind: "project", projectId: "prj-atlas" });
  expect(link.sent).toEqual([]);

  await work.startThread(start({ projectId: "prj-notes", input: { ...draft, attachments: [] } }));
  expect(link.callsOf("worktree.prepare")).toHaveLength(1);
  expect(link.callsOf("thread.start")[1]?.worktreeId).toBeNull();
});

test("starting a thread refuses empty input, unknown projects and unusable executors", async () => {
  const { work } = await ready();
  const empty = { text: "", mentions: [], attachments: [] };
  expect(await rejection(work.startThread(start({ input: empty })))).toMatchObject({
    key: "err.proto.invalid_params",
    args: { path: "input" },
  });
  expect(await rejection(work.startThread(start({ projectId: "prj-gone" })))).toMatchObject({
    key: "err.project.not_active",
  });
  expect(
    await rejection(
      work.startThread(start({ executor: { instanceId: "exe-codex", model: null } })),
    ),
  ).toMatchObject({ key: "err.binding.executor_unavailable/not_logged_in" });
  const offline = workClient(new LinkDouble());
  expect(await rejection(offline.startThread(start()))).toMatchObject({
    key: "local.client.offline",
  });
});

test("an executor the host cannot start yet is named instead of a generic refusal", async () => {
  const { link, work } = await ready();
  link.reject("thread.start", { kind: "unsupported" });
  expect(
    await rejection(
      work.startThread(start({ projectId: "prj-notes", input: { ...draft, attachments: [] } })),
    ),
  ).toMatchObject({ key: "err.binding.executor_unavailable" });
});

test("the scratch project is opened", async () => {
  const { link, work } = await ready();
  link.answer("project.scratch", () =>
    result({
      kind: "projectRegistered",
      project: project("prj-scratch", null, { kind: "scratch" }),
    }),
  );
  expect(await work.openScratch()).toBe("prj-scratch");
  expect(work.catalog.get().projects.at(-1)).toEqual({
    id: "prj-scratch",
    name: "scratch",
    root: null,
    repository: false,
    scratch: true,
  });
});

test("from minor 12 the catalog reads executor.list, probes each enabled instance once and follows list notices", async () => {
  const link = new LinkDouble();
  scriptCatalog(link);
  const listing = (instanceId: string, family: string, enabled: boolean) => ({
    instanceId,
    family,
    displayName: `${instanceId} here`,
    enabled,
    configurationVersion: "3",
    permission: { ceiling: "open", selected: "edits" },
    snapshot: null,
    readiness: {
      configured: layer("yes"),
      installed: layer("yes"),
      authenticated: layer("yes"),
      model: layer("unknown"),
      operation: layer("unknown"),
    },
  });
  let listed = [listing("exe-claude", "claude-code", true), listing("exe-off", "codex", false)];
  link.answer("executor.list", () => result({ kind: "executorList", executors: listed }));
  const work = workClient(link);
  link.connect({ minor: 12, local: true });
  await flush();
  await flush();
  const catalog = work.catalog.get();
  expect(catalog.executors.map((held) => [held.id, held.enabled, held.signedIn])).toEqual([
    ["exe-claude", true, "yes"],
    ["exe-off", false, "yes"],
  ]);
  expect(catalog.executors[0]?.models.map((model) => model.id)).toEqual([
    "exe-claude-big",
    "exe-claude-small",
  ]);
  expect(catalog.executors[1]?.name).toBe("exe-off here");
  expect(plain(link.callsOf("executor.refresh"))).toEqual([
    { projectId: null, instanceId: "exe-claude" },
  ]);
  listed = [...listed, listing("exe-pi", "pi", true)];
  link.notice({ kind: "executor.listChanged" });
  await flush();
  await flush();
  expect(work.catalog.get().executors.map((held) => held.id)).toEqual([
    "exe-claude",
    "exe-off",
    "exe-pi",
  ]);
  expect(link.callsOf("executor.refresh").map((call) => String(call.instanceId))).toEqual([
    "exe-claude",
    "exe-pi",
  ]);
  expect(link.callsOf("project.list")).toHaveLength(1);
  link.notice({ kind: "project.listChanged" });
  await flush();
  expect(link.callsOf("project.list")).toHaveLength(2);
  expect(link.callsOf("executor.list")).toHaveLength(2);
});

test("a project-scoped device probes executors in its own project, and a refused list leaves the catalog empty", async () => {
  const link = new LinkDouble();
  scriptCatalog(link);
  link.answer("executor.list", () =>
    result({
      kind: "executorList",
      executors: [
        {
          instanceId: "exe-claude",
          family: "claude-code",
          displayName: "Claude",
          enabled: true,
          configurationVersion: "1",
          permission: { ceiling: "ask", selected: "ask" },
          snapshot: null,
          readiness: null,
        },
      ],
    }),
  );
  const work = workClient(link);
  link.connect({ minor: 12, local: false, project: "prj-notes" as never });
  await flush();
  await flush();
  expect(plain(link.callsOf("executor.refresh"))).toEqual([
    { projectId: "prj-notes", instanceId: "exe-claude" },
  ]);
  const refused = new LinkDouble();
  refused.reject("executor.list", {
    kind: "missingPermission",
    permission: "thread.view",
    target: { kind: "environment", environmentId: "studio" },
  } as never);
  refused.answer("project.list", result({ kind: "projectList", projects: [] }));
  const empty = workClient(refused);
  refused.connect({ minor: 12 });
  await flush();
  await flush();
  expect(empty.catalog.get()).toEqual({ projects: [], executors: [] });
  expect(work.catalog.get().executors).toHaveLength(1);
});

test("a project-scoped device re-reads a quota instead of refreshing it, and quotas follow the listed executors", async () => {
  const link = new LinkDouble();
  scriptCatalog(link);
  link.answer("executor.list", () =>
    result({
      kind: "executorList",
      executors: [
        {
          instanceId: "exe-claude",
          family: "claude-code",
          displayName: "Claude",
          enabled: true,
          configurationVersion: "1",
          permission: { ceiling: "ask", selected: "ask" },
          snapshot: null,
          readiness: null,
        },
      ],
    }),
  );
  link.answer("executor.readQuota", () =>
    result({ kind: "accountQuota", snapshot: snapshot("exe-claude") }),
  );
  const work = workClient(link);
  link.connect({ minor: 12, local: false, project: "prj-notes" as never });
  await flush();
  const stop = work.quotas.subscribe(() => undefined);
  await flush();
  await flush();
  expect(plain(link.callsOf("executor.readQuota"))).toEqual([
    { instanceId: "exe-claude", subscribe: true },
  ]);
  await work.refreshQuota("exe-claude");
  expect(link.callsOf("executor.refreshQuota")).toEqual([]);
  expect(plain(link.callsOf("executor.readQuota").at(-1))).toEqual({ instanceId: "exe-claude" });
  expect(work.quotas.get().map((quota) => quota.standing)).toEqual(["current"]);
  stop();
});

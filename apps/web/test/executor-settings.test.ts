import { expect, test } from "bun:test";
import { RequestResultSchema } from "@kraka/protocol";
import * as v from "valibot";
import { type Listing, listedExecutor } from "../src/platform/live/catalog-feed";
import type { CatalogFeed } from "../src/platform/live/catalog-feed";
import { executorSetup } from "../src/platform/live/executor-setup";
import { LinkDouble } from "./link-double";

const result = (value: unknown) => v.parse(RequestResultSchema, value);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const settings = {
  home: "/home/ada/.codex",
  launch: ["--profile", "work"],
  endpoint: null,
  takesEndpoint: false,
  variables: [
    { name: "OPENAI_BASE_URL", kind: "literal", value: "https://gateway.example/v1" },
    { name: "OPENAI_API_KEY", kind: "secret", value: null },
  ],
  defaultModel: { id: "model-b", options: { effort: "high" } },
  hiddenModels: ["model-c"],
  signInWays: ["browser", "deviceCode"],
  advisedVersion: "0.99.0",
  account: "ada@example.com",
};

function listing(withSettings: boolean): Listing {
  const listed = result({
    kind: "executorList",
    executors: [
      {
        instanceId: "codex",
        family: "codex",
        displayName: "Codex",
        enabled: true,
        configurationVersion: "4",
        permission: { ceiling: "edits", selected: "ask" },
        snapshot: null,
        readiness: null,
        setup: {
          origin: "configured",
          executable: "/usr/local/bin/codex",
          programVersion: "0.98.0",
          status: {
            installed: { state: "yes", reason: null },
            authenticated: { state: "yes", reason: null },
            models: { state: "yes", reason: null },
          },
          versionAdvice: { kind: "updateRecommended", minimum: "0.99.0" },
          nextStep: { kind: "none" },
          checking: false,
          ...(withSettings ? { settings } : {}),
        },
      },
    ],
  });
  if (listed.kind !== "executorList" || listed.executors[0] === undefined) throw Error("listing");
  return listed.executors[0];
}

const refreshed = result({
  kind: "executorRefreshed",
  instanceId: "codex",
  configurationVersion: "4",
  snapshot: null,
  readiness: {
    configured: { state: "yes", verifiedAt: 1 },
    installed: { state: "yes", verifiedAt: 1 },
    authenticated: { state: "yes", verifiedAt: 1 },
    model: { state: "yes", verifiedAt: 1 },
    operation: { state: "yes", verifiedAt: 1 },
  },
  models: {
    checkedAt: 1,
    models: ["model-a", "model-b", "model-c"].map((id) => ({
      id,
      slug: id,
      displayName: id,
      isDefault: id === "model-a",
      options: {},
    })),
  },
  binaryVersion: "0.98.0",
  variables: [],
  compatibilityAdvisory: null,
  versionAdvisory: null,
});

test("an executor's settings reach its detail, secrets without a value, and its default model is the one marked default", () => {
  if (refreshed.kind !== "executorRefreshed") throw Error("refreshed");
  const instance = listedExecutor(listing(true), refreshed, {
    manage: true,
    toggle: true,
    edit: true,
  });
  expect(instance.detail).toMatchObject({
    canEdit: true,
    account: "ada@example.com",
    home: "/home/ada/.codex",
    launch: ["--profile", "work"],
    endpoint: null,
    takesEndpoint: false,
    variables: [
      { name: "OPENAI_BASE_URL", value: "https://gateway.example/v1", secret: false },
      { name: "OPENAI_API_KEY", value: null, secret: true },
    ],
    defaultModel: { id: "model-b", options: { effort: "high" } },
    hiddenModels: ["model-c"],
    signInWays: ["browser", "deviceCode"],
    advisedVersion: "0.99.0",
  });
  expect(instance.models.filter((model) => model.isDefault).map((model) => model.id)).toEqual([
    "model-b",
  ]);
  expect(
    listedExecutor(listing(true), refreshed, { manage: false, toggle: true, edit: true }).detail
      .canEdit,
  ).toBe(false);
  expect(
    listedExecutor(listing(true), refreshed, { manage: true, toggle: true, edit: false }).detail
      .canEdit,
  ).toBe(false);
  const older = listedExecutor(listing(false), refreshed, {
    manage: true,
    toggle: true,
    edit: false,
  });
  expect(older.detail).toMatchObject({
    canEdit: false,
    account: null,
    home: null,
    variables: [],
    signInWays: [],
  });
  expect(older.models.filter((model) => model.isDefault).map((model) => model.id)).toEqual([
    "model-a",
  ]);
});

function feedOf(listed: Listing | undefined) {
  const calls = { relisted: 0 };
  const feed = {
    listed: (id: string) => (id === listed?.instanceId ? listed : undefined),
    reprobe: async () => undefined,
    relist: () => {
      calls.relisted += 1;
    },
  } as unknown as CatalogFeed;
  return { feed, calls };
}

test("a change sends only the fields given with the listed version, secrets kept or set, and is refused before minor 19", async () => {
  const link = new LinkDouble();
  const { feed, calls } = feedOf(listing(true));
  const setup = executorSetup(link, feed);
  link.connect({ minor: 18 });
  await expect(setup.change("codex", { name: "Work" })).rejects.toMatchObject({
    key: "err.proto.unavailable",
  });
  link.connect({ minor: 19 });
  link.answer(
    "executor.change",
    result({ kind: "executorConfigured", instanceId: "codex", version: "5" }),
  );
  link.reject("executor.change", {
    kind: "executorRefused",
    reason: "reservedVariable",
    name: "CODEX_HOME",
  });
  link.reject("executor.change", { kind: "executorRefused", reason: "roundRunning", name: null });
  link.reject("executor.change", { kind: "idConflict" });
  await setup.change("codex", {
    name: "Work",
    program: null,
    launch: ["--profile", "home"],
    variables: [
      { name: "OPENAI_BASE_URL", value: "https://other.example", secret: false },
      { name: "OPENAI_API_KEY", value: null, secret: true },
      { name: "EXTRA_TOKEN", value: "tok-1", secret: true },
    ],
    defaultModel: { id: "model-a", options: {} },
    ceiling: "open",
    mode: "edits",
    hiddenModels: [],
  });
  expect<unknown>(link.callsOf("executor.change")).toEqual([
    {
      instanceId: "codex",
      expectedVersion: "4",
      displayName: "Work",
      executable: null,
      args: ["--profile", "home"],
      variables: [
        { kind: "literal", name: "OPENAI_BASE_URL", value: "https://other.example" },
        { kind: "secret", name: "OPENAI_API_KEY", value: null },
        { kind: "secret", name: "EXTRA_TOKEN", value: "tok-1" },
      ],
      defaultModel: { id: "model-a", options: {} },
      ceiling: "open",
      mode: "edits",
      hiddenModels: [],
    },
  ]);
  expect(calls.relisted).toBe(1);
  await expect(
    setup.change("codex", { variables: [{ name: "CODEX_HOME", value: "/x", secret: false }] }),
  ).rejects.toMatchObject({ key: "err.exec.reserved_variable" });
  await expect(setup.change("codex", { launch: [] })).rejects.toMatchObject({
    key: "err.exec.round_running",
  });
  await expect(setup.change("codex", { name: "Late" })).rejects.toMatchObject({
    key: "err.log.intervened",
  });
  await expect(setup.change("codex", { program: "relative/codex" })).rejects.toMatchObject({
    key: "err.proto.invalid_params",
  });
  await expect(setup.change("gone", { name: "x" })).rejects.toMatchObject({
    key: "err.binding.executor_unavailable",
  });
  expect(link.callsOf("executor.change")).toHaveLength(4);
});

test("the addable list becomes families and agents, and each kind of addition registers as its own request", async () => {
  const link = new LinkDouble();
  const { feed, calls } = feedOf(undefined);
  const setup = executorSetup(link, feed);
  link.connect({ minor: 18 });
  expect(await setup.addable()).toEqual([]);
  await expect(setup.add({ kind: "agent", agentId: "gemini", name: null })).rejects.toMatchObject({
    key: "err.proto.unavailable",
  });
  link.connect({ minor: 19 });
  link.answer(
    "executor.addable",
    result({
      kind: "executorAddable",
      families: [
        {
          family: "codex",
          label: "Codex",
          installed: false,
          instances: 0,
          ownAccount: true,
          install: { command: "npm install -g @openai/codex" },
        },
      ],
      agents: [
        {
          agentId: "gemini",
          name: "Gemini CLI",
          description: null,
          installed: true,
          instances: 1,
          install: null,
        },
      ],
    }),
  );
  expect(await setup.addable()).toEqual([
    {
      id: "codex",
      kind: "family",
      family: "codex",
      name: "Codex",
      about: null,
      installed: false,
      instances: 0,
      ownAccount: true,
      step: { kind: "install", command: "npm install -g @openai/codex", url: null },
    },
    {
      id: "gemini",
      kind: "agent",
      family: "acp",
      name: "Gemini CLI",
      about: null,
      installed: true,
      instances: 1,
      ownAccount: false,
      step: null,
    },
  ]);
  const registered = (instanceId: string) =>
    result({
      kind: "executorRegistered",
      instanceId,
      version: "1",
      created: true,
      executable: "/usr/local/bin/x",
      configurationRoot: null,
    });
  link.answer("executor.register", registered("codex-2"));
  link.answer("executor.register", registered("acp"));
  link.answer("executor.register", registered("acp-2"));
  link.reject("executor.register", {
    kind: "executorRefused",
    reason: "programNotFound",
    name: "goose",
  });
  expect(
    await setup.add({
      kind: "family",
      family: "codex",
      name: "Codex (work)",
      program: null,
      ownAccount: true,
    }),
  ).toBe("codex-2");
  expect(await setup.add({ kind: "agent", agentId: "gemini", name: null })).toBe("acp");
  expect(
    await setup.add({
      kind: "command",
      name: "Mine",
      program: "/opt/agent",
      launch: ["--acp", "--flag value"],
    }),
  ).toBe("acp-2");
  expect<unknown>(link.callsOf("executor.register")).toEqual([
    {
      family: "codex",
      executable: null,
      configurationRoot: null,
      displayName: "Codex (work)",
      ceiling: null,
      ownAccount: true,
    },
    {
      family: "acp",
      executable: null,
      configurationRoot: null,
      displayName: null,
      ceiling: null,
      agentId: "gemini",
    },
    {
      family: "acp",
      executable: "/opt/agent",
      configurationRoot: null,
      displayName: "Mine",
      ceiling: null,
      args: ["--acp", "--flag value"],
    },
  ]);
  expect(calls.relisted).toBe(3);
  await expect(setup.add({ kind: "agent", agentId: "goose", name: null })).rejects.toMatchObject({
    key: "err.exec.program_not_found",
  });
});

test("signing in with a chosen way asks the daemon for that interaction", async () => {
  const link = new LinkDouble();
  const { feed } = feedOf(listing(true));
  const setup = executorSetup(link, feed);
  link.connect({ minor: 19 });
  link.answer(
    "executor.startLogin",
    result({
      kind: "instanceLogin",
      flowId: "flow",
      instanceId: "codex",
      phase: "deviceCode",
      interaction: { kind: "deviceCode", url: "https://auth.example/device", userCode: "AB-12" },
      reason: null,
      expiresAt: 900,
    }),
  );
  const flow = setup.signIn("codex", "deviceCode");
  await flush();
  await flush();
  expect<unknown>(link.callsOf("executor.startLogin")).toEqual([
    { instanceId: "codex", interaction: "deviceCode" },
  ]);
  expect(flow.state.get()).toMatchObject({ phase: "open", code: "AB-12" });
  flow.cancel();
});

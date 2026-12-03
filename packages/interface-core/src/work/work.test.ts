import { expect, test } from "bun:test";
import { plainDetail, readyReadiness } from "./executor-health";
import {
  type Catalog,
  type Connection,
  type ExecutorInstance,
  barrierOf,
  completePick,
  disconnected,
  missingOf,
  modelOf,
  samePick,
  startPick,
  startProjectOf,
  supports,
  withinCeiling,
  blockingExecutor,
  menuExecutors,
} from "./work";

function instance(id: string, fields: Partial<ExecutorInstance> = {}): ExecutorInstance {
  return {
    id,
    family: "codex",
    name: id,
    enabled: true,
    signedIn: "yes",
    ceiling: "open",
    mode: "edits",
    models: [
      {
        id: "small",
        name: "Small",
        isDefault: false,
        contextWindowTokens: null,
        options: [],
        unavailable: null,
      },
      {
        id: "large",
        name: "Large",
        isDefault: true,
        contextWindowTokens: null,
        options: [
          { key: "effort", kind: "enum", values: ["low", "high"] },
          { key: "fast", kind: "boolean", values: [] },
        ],
        unavailable: null,
      },
    ],
    capabilities: ["compactContext"],
    readiness: readyReadiness,
    detail: plainDetail,
    ...fields,
  };
}

const catalog: Catalog = {
  projects: [
    { id: "s", name: "scratch", root: null, repository: false, scratch: true },
    { id: "p1", name: "one", root: "/one", repository: true, scratch: false },
    { id: "p2", name: "two", root: "/two", repository: false, scratch: false },
  ],
  executors: [instance("a"), instance("b", { signedIn: "no" })],
};

test("a connection gates an action by link first and permission second", () => {
  expect(barrierOf(disconnected, "thread.send")).toBe("offline");
  const linked: Connection = { ...disconnected, link: "connected", permissions: ["thread.view"] };
  expect(barrierOf(linked, "thread.send")).toBe("forbidden");
  expect(barrierOf({ ...linked, permissions: ["thread.send"] }, "thread.send")).toBeNull();
});

test("a permission mode fits under a ceiling at or above it", () => {
  expect(withinCeiling("ask", "edits")).toBe(true);
  expect(withinCeiling("edits", "edits")).toBe(true);
  expect(withinCeiling("open", "edits")).toBe(false);
});

test("a pick without a model resolves to the default model", () => {
  expect(modelOf(catalog.executors[0], null)?.id).toBe("large");
  expect(completePick(catalog, { instanceId: "a", model: null })).toEqual({
    instanceId: "a",
    model: { id: "large", options: {} },
  });
});

test("completing a pick keeps valid options and drops the rest", () => {
  const completed = completePick(catalog, {
    instanceId: "a",
    model: { id: "large", options: { effort: "high", fast: true, stray: 1 } },
  });
  expect(completed.model?.options).toEqual({ effort: "high", fast: true });
  const invalid = completePick(catalog, {
    instanceId: "a",
    model: { id: "large", options: { effort: "extreme" } },
  });
  expect(invalid.model?.options).toEqual({});
});

test("an unavailable default model is skipped", () => {
  const broken = instance("c", {
    models: [
      {
        id: "x",
        name: "X",
        isDefault: true,
        contextWindowTokens: null,
        options: [],
        unavailable: "retired",
      },
      {
        id: "y",
        name: "Y",
        isDefault: false,
        contextWindowTokens: null,
        options: [],
        unavailable: null,
      },
    ],
  });
  expect(modelOf(broken, null)?.id).toBe("y");
});

test("picks compare by instance, model and options", () => {
  const first = { instanceId: "a", model: { id: "large", options: { effort: "low" } } };
  expect(
    samePick(first, { instanceId: "a", model: { id: "large", options: { effort: "low" } } }),
  ).toBe(true);
  expect(samePick(first, { instanceId: "a", model: { id: "large", options: {} } })).toBe(false);
  expect(samePick(first, { instanceId: "b", model: first.model })).toBe(false);
  expect(samePick(null, null)).toBe(true);
  expect(samePick(first, null)).toBe(false);
});

test("a start picks the recent executor, or the only usable one", () => {
  expect(startPick(catalog, { instanceId: "a", model: { id: "small", options: {} } })).toEqual({
    instanceId: "a",
    model: { id: "small", options: {} },
  });
  expect(startPick(catalog, { instanceId: "b", model: null })?.instanceId).toBe("a");
  const two: Catalog = { ...catalog, executors: [instance("a"), instance("c")] };
  expect(startPick(two, null)).toBeNull();
});

test("a pick reports what is missing before a thread can start", () => {
  expect(missingOf(catalog, null)).toBe("executor");
  expect(missingOf(catalog, { instanceId: "b", model: null })).toBe("unavailable");
  expect(missingOf(catalog, { instanceId: "gone", model: null })).toBe("unavailable");
  expect(missingOf(catalog, { instanceId: "a", model: null })).toBeNull();
  const none: Catalog = {
    ...catalog,
    executors: [
      instance("a", {
        models: [
          {
            id: "x",
            name: "X",
            isDefault: true,
            contextWindowTokens: null,
            options: [],
            unavailable: "retired",
          },
        ],
      }),
    ],
  };
  expect(missingOf(none, { instanceId: "a", model: null })).toBe("model");
});

test("a start project prefers the route, then the recent one, then the first that is not scratch", () => {
  expect(startProjectOf(catalog, "p2", "p1")).toBe("p2");
  expect(startProjectOf(catalog, "gone", "p2")).toBe("p2");
  expect(startProjectOf(catalog, null, null)).toBe("p1");
  expect(startProjectOf(catalog, "s", "p1")).toBe("s");
  expect(
    startProjectOf({ ...catalog, projects: catalog.projects.slice(0, 1) }, null, null),
  ).toBeNull();
  expect(startProjectOf({ projects: [], executors: [] }, "p1", null)).toBeNull();
});

test("capabilities gate commands", () => {
  expect(supports(catalog.executors[0], "compactContext")).toBe(true);
  expect(supports(catalog.executors[0], "clearSession")).toBe(false);
  expect(supports(undefined, "compactContext")).toBe(false);
});

test("the menu keeps executors with a problem under the ready ones and drops tools never had", () => {
  const waiting = instance("w", {
    readiness: { ...readyReadiness, state: "signedOut", wasReady: false },
  });
  const gone = instance("g", {
    readiness: { ...readyReadiness, state: "missing", wasReady: false },
  });
  const lost = instance("l", {
    readiness: { ...readyReadiness, state: "missing", wasReady: true },
  });
  const off = instance("o", { enabled: false });
  const split = menuExecutors({
    projects: [],
    executors: [waiting, instance("r"), gone, lost, off],
  });
  expect(split.ready.map((held) => held.id)).toEqual(["r"]);
  expect(split.waiting.map((held) => held.id)).toEqual(["w", "l"]);
  expect(blockingExecutor({ projects: [], executors: [waiting, lost] })?.id).toBe("w");
  expect(blockingExecutor({ projects: [], executors: [waiting, instance("r")] })).toBeNull();
  expect(startPick({ projects: [], executors: [waiting] }, null)).toBeNull();
});

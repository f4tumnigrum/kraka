import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  CommandIdSchema,
  CommandReceiptSchema,
  DirectoryBindingSchema,
  EnvironmentIdSchema,
  GitObjectIdSchema,
  ObjectVersionSchema,
  readSettingWritePayload,
  SettingSourceSchema,
  ProjectSchema,
  remoteSettings,
  SettingOverlaySchema,
  SettingReadSchema,
  SettingRowSchema,
  SettingWriteSchema,
  RemoteSettingTargetSchema,
  WorktreeSchema,
} from "@kraka/protocol";
import {
  applySettingWrite,
  readSetting,
  readWorktreeSettings,
  type SettingsSnapshot,
} from "./settings";
import { WorktreeAddressSchema, WorktreeGenerationSchema, WorktreeIdSchema } from "@kraka/protocol";
import { reserveWorktree } from "../worktree/worktrees";
import { resolveNewWork, type NewWorkRefs } from "../worktree/new-work";
import { worktreeName } from "../worktree/worktree-storage";

const environmentId = v.parse(EnvironmentIdSchema, "env");
const environment = v.parse(RemoteSettingTargetSchema, { kind: "environment", environmentId });
const project = v.parse(RemoteSettingTargetSchema, {
  kind: "project",
  environmentId,
  projectId: "p",
});
const checkout = v.parse(RemoteSettingTargetSchema, {
  kind: "checkout",
  environmentId,
  projectId: "p",
  worktreeId: "w",
});
const request = v.parse(SettingReadSchema, { field: "directoryMode", target: project, checkout });
const command = v.parse(CommandIdSchema, "write");
const version = v.parse(ObjectVersionSchema, "40");
const base: SettingsSnapshot = {
  environmentId,
  version,
  projects: [v.parse(ProjectSchema, { id: "p", environmentId, version })],
  worktrees: [v.parse(WorktreeSchema, { id: "w", projectId: "p", version })],
  rows: [],
  overlays: [],
};
const row = (target: unknown, value: string, version: string) =>
  v.parse(SettingRowSchema, {
    field: "directoryMode",
    target,
    version,
    explicit: { kind: "set", value },
  });
const overlay = (source: unknown, value: string, version: string) =>
  v.parse(SettingOverlaySchema, { field: "directoryMode", source, value, version });
const edit = (change: unknown, baseVersion = "0") =>
  v.parse(SettingWriteSchema, { ...request, change, baseVersion });

test("resolves the same checkout from versioned inputs regardless of their arrival order", () => {
  const layers = [
    row(environment, "local", "3"),
    row(project, "worktree", "4"),
    row(checkout, "local", "5"),
  ];
  const overlays = [
    overlay({ kind: "organizationDefault", environmentId, policyId: "defaults" }, "worktree", "1"),
    overlay({ ...checkout, kind: "repository", path: "config" }, "local", "2"),
    overlay({ kind: "lock", environmentId, policyId: "operator" }, "worktree", "6"),
  ];
  const views = [
    { rows: layers, overlays, kind: "lock", sourceVersion: "6" },
    { rows: layers, overlays: overlays.slice(0, 2), kind: "checkout", sourceVersion: "5" },
    {
      rows: layers.slice(0, 2),
      overlays: overlays.slice(0, 2),
      kind: "project",
      sourceVersion: "4",
    },
    {
      rows: layers.slice(0, 1),
      overlays: overlays.slice(0, 2),
      kind: "environment",
      sourceVersion: "3",
    },
    { rows: [], overlays: overlays.slice(0, 2), kind: "repository", sourceVersion: "2" },
    { rows: [], overlays: overlays.slice(0, 1), kind: "organizationDefault", sourceVersion: "1" },
    { rows: [], overlays: [], kind: "builtin", sourceVersion: null },
  ];
  for (const view of views) {
    const state = { ...base, rows: view.rows, overlays: view.overlays };
    const first = readSetting(state, request);
    expect(first?.effective).toMatchObject({
      source: { kind: view.kind },
      sourceVersion: view.sourceVersion,
    });
    expect(first?.readVersion).toBe(version);
    expect(
      readSetting(
        { ...state, rows: [...state.rows].reverse(), overlays: [...state.overlays].reverse() },
        request,
      ),
    ).toEqual(first);
  }
}, 30000);

test("returns the committed target and the different winning checkout value in the same receipt", () => {
  const keep = row(checkout, "local", "7");
  const snapshot = { ...base, rows: [keep] };
  const result = applySettingWrite(snapshot, command, edit({ kind: "set", value: "worktree" }));
  expect(v.parse(CommandReceiptSchema, result.receipt)).toMatchObject({
    kind: "accepted",
    result: {
      kind: "settingSaved",
      supportedFields: expect.arrayContaining(["directoryMode", "defaultModel"]),
      readback: {
        fieldVersion: "1",
        readVersion: "41",
        atLayer: { kind: "set", value: "worktree" },
        effective: { value: "local", source: checkout, sourceVersion: "7" },
      },
    },
  });
  expect(result.snapshot.rows[0]).toBe(keep);
  expect(snapshot.rows).toEqual([keep]);
  const repeated = applySettingWrite(
    result.snapshot,
    command,
    edit({ kind: "set", value: "worktree" }),
  );
  expect(repeated.snapshot).toBe(result.snapshot);
  expect(repeated.receipt).toEqual(result.receipt);
}, 30000);

test("preserves explicit defaults and null values, and a reset records an absent row at a new version", () => {
  const fallback = overlay({ ...checkout, kind: "repository", path: "config" }, "local", "8");
  const start = { ...base, overlays: [fallback] };
  const set = applySettingWrite(start, command, edit({ kind: "set", value: "local" })).snapshot;
  expect(readSetting(set, request)?.effective.source.kind).toBe("project");
  const reset = applySettingWrite(
    set,
    v.parse(CommandIdSchema, "reset"),
    edit({ kind: "absent" }, "1"),
  ).snapshot;
  expect(readSetting(reset, request)).toMatchObject({
    fieldVersion: "2",
    atLayer: { kind: "absent" },
    effective: { source: fallback.source, sourceVersion: "8" },
  });
  const noChange = applySettingWrite(
    reset,
    v.parse(CommandIdSchema, "keep-absent"),
    edit({ kind: "absent" }, "0"),
  );
  expect(noChange.snapshot).toBe(reset);
  const model = v.parse(SettingWriteSchema, {
    ...request,
    field: "defaultModel",
    change: { kind: "set", value: null },
    baseVersion: "0",
  });
  expect(applySettingWrite(start, command, model).receipt).toMatchObject({
    kind: "accepted",
    result: {
      readback: {
        atLayer: { kind: "set", value: null },
        effective: { source: project, value: null },
      },
    },
  });
}, 30000);

test("rejects locks, stale edits and unrelated checkout contexts without changing a row", () => {
  const lockedBy = { kind: "lock", environmentId, policyId: "admin" };
  const locked = { ...base, overlays: [overlay(lockedBy, "local", "6")] };
  const put = edit({ kind: "set", value: "local" });
  expect(applySettingWrite(locked, command, put)).toMatchObject({
    snapshot: locked,
    receipt: { kind: "rejected", failure: { kind: "settingLocked", lockedBy } },
  });
  expect(
    applySettingWrite(base, command, edit({ kind: "set", value: "local" }, "8")).receipt,
  ).toMatchObject({ kind: "rejected", failure: { kind: "settingVersionConflict" } });
  for (const wrong of [
    { ...checkout, projectId: "other" },
    { ...checkout, environmentId: "other" },
    { ...checkout, worktreeId: "missing" },
  ]) {
    expect(
      readSetting(base, v.parse(SettingReadSchema, { ...request, checkout: wrong })),
    ).toBeNull();
  }
  const foreign = overlay(
    { ...checkout, kind: "repository", path: "other", worktreeId: "other" },
    "worktree",
    "9",
  );
  expect(readSetting({ ...base, overlays: [foreign] }, request)?.effective.source.kind).toBe(
    "builtin",
  );
  expect(v.safeParse(SettingOverlaySchema, { ...foreign, field: "defaultModel" }).success).toBe(
    false,
  );
  expect(v.safeParse(SettingWriteSchema, { ...put, target: lockedBy }).success).toBe(false);
}, 30000);

test("worktree setting definitions expose the specified values and writable layers", () => {
  const location = remoteSettings.find((field) => field.name === "worktreeLocation");
  const naming = remoteSettings.find((field) => field.name === "worktreeBranchNaming");
  const submodules = remoteSettings.find((field) => field.name === "worktreeSubmodules");
  expect(location?.fallback).toEqual({ kind: "default" });
  expect(location?.targets.map((target) => target.entries.kind.literal)).toEqual(["environment"]);
  expect(naming?.fallback).toEqual({ kind: "generated" });
  expect(naming?.targets.map((target) => target.entries.kind.literal)).toEqual([
    "environment",
    "project",
    "checkout",
  ]);
  expect(submodules?.fallback).toBe("recursive");
  expect(submodules?.repository).toBe(true);
  expect(v.parse(RemoteSettingTargetSchema, environment)).toEqual(environment);
  expect(
    v.safeParse(SettingReadSchema, {
      field: "worktreeLocation",
      target: environment,
      checkout: null,
    }).success,
  ).toBe(true);
  expect(
    v.safeParse(SettingReadSchema, { field: "worktreeLocation", target: project, checkout })
      .success,
  ).toBe(false);
  expect(
    v.safeParse(SettingWriteSchema, {
      field: "worktreeBranchNaming",
      target: project,
      checkout,
      baseVersion: "0",
      change: { kind: "set", value: { kind: "fixedPrefix", prefix: "feature/work" } },
    }).success,
  ).toBe(true);
  for (const prefix of ["../oops", "-bad", "bad-", "dir.lock/path", "bad//path", "bad..path"]) {
    expect(
      v.safeParse(SettingWriteSchema, {
        field: "worktreeBranchNaming",
        target: project,
        checkout,
        baseVersion: "0",
        change: { kind: "set", value: { kind: "fixedPrefix", prefix } },
      }).success,
    ).toBe(false);
  }
  for (const path of ["relative/path", "/tmp/custom", "D:\\\\worktrees"]) {
    expect(
      v.safeParse(SettingWriteSchema, {
        field: "worktreeLocation",
        target: environment,
        checkout: null,
        baseVersion: "0",
        change: { kind: "set", value: { kind: "custom", path } },
      }).success,
    ).toBe(path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) || /^\\\\/.test(path));
  }
}, 30000);

test("structured setting retries keep the saved version and only submodules inherit repository declarations", () => {
  const write = v.parse(SettingWriteSchema, {
    field: "worktreeLocation",
    target: environment,
    checkout: null,
    baseVersion: "0",
    change: { kind: "set", value: { kind: "custom", path: "/worktrees" } },
  });
  const saved = applySettingWrite(base, command, write);
  const retried = applySettingWrite(
    saved.snapshot,
    command,
    v.parse(SettingWriteSchema, JSON.parse(JSON.stringify(write))),
  );
  expect(retried.snapshot).toBe(saved.snapshot);
  expect(retried.receipt).toMatchObject({
    result: { kind: "settingSaved", readback: { fieldVersion: "1" } },
  });
  const source = { ...checkout, kind: "repository", path: "kraka.json" };
  const query = v.parse(SettingReadSchema, {
    field: "worktreeSubmodules",
    target: project,
    checkout,
  });
  const repositoryValue = v.parse(SettingOverlaySchema, {
    field: query.field,
    source,
    value: "topLevel",
    version: "3",
  });
  expect(readSetting({ ...base, overlays: [repositoryValue] }, query)?.effective).toMatchObject({
    value: "topLevel",
    source: { kind: "repository" },
  });
  const override = v.parse(SettingRowSchema, {
    field: query.field,
    target: environment,
    explicit: { kind: "set", value: "none" },
    version: "4",
  });
  expect(
    readSetting({ ...base, overlays: [repositoryValue], rows: [override] }, query)?.effective,
  ).toMatchObject({ value: "none", source: { kind: "environment" } });
  for (const field of ["worktreeBranchNaming", "worktreeLocation"]) {
    expect(
      v.safeParse(SettingOverlaySchema, {
        field,
        source: { kind: "organizationDefault", environmentId, policyId: "policy" },
        value: { kind: field === "worktreeLocation" ? "default" : "generated" },
        version: "1",
      }).success,
    ).toBe(false);
  }
}, 30000);

test("a stale base succeeds only for the same explicit layer, including a versioned reset", () => {
  const choose = edit({ kind: "set", value: "worktree" });
  const saved = applySettingWrite(base, command, choose);
  const retry = applySettingWrite(saved.snapshot, v.parse(CommandIdSchema, "already-set"), choose);
  expect(retry.snapshot).toBe(saved.snapshot);
  expect(retry.receipt).toMatchObject({
    result: {
      kind: "settingSaved",
      readback: {
        fieldVersion: "1",
        readVersion: "41",
        atLayer: choose.change,
        effective: { value: "worktree", source: project },
      },
    },
  });
  expect(
    applySettingWrite(saved.snapshot, command, edit({ kind: "absent" })).receipt,
  ).toMatchObject({
    failure: {
      kind: "settingVersionConflict",
      readback: { fieldVersion: "1", atLayer: choose.change },
    },
  });
}, 30000);

const locationRead = v.parse(SettingReadSchema, {
  field: "worktreeLocation",
  target: environment,
  checkout: null,
});

test("equal decoded model selections retain their field version", () => {
  const select = (options: unknown, baseVersion = "0", target: unknown = project) =>
    v.parse(SettingWriteSchema, {
      field: "commitMessageModel",
      target,
      checkout: null,
      baseVersion,
      change: { kind: "set", value: { instanceId: "writer", modelId: "small", options } },
    });
  const query = v.parse(SettingReadSchema, {
    field: "commitMessageModel",
    target: project,
    checkout: null,
  });
  // A snapshot written before the four fields existed has no row for them.
  expect(readSetting(base, query)).toMatchObject({
    atLayer: { kind: "absent" },
    fieldVersion: "0",
    effective: { value: null, source: { kind: "builtin" }, sourceVersion: null },
  });
  const saved = applySettingWrite(base, command, select({ effort: "low", stream: false }));
  expect(saved.receipt).toMatchObject({
    result: {
      kind: "settingSaved",
      supportedFields: expect.arrayContaining([
        "threadTitleModel",
        "commitMessageModel",
        "pullRequestTextModel",
        "transcriptCleanupModel",
      ]),
      readback: { fieldVersion: "1", readVersion: "41" },
    },
  });
  // The same options decoded in another order, against a base version that is no longer current.
  const reordered = applySettingWrite(
    saved.snapshot,
    v.parse(CommandIdSchema, "reordered"),
    select(JSON.parse('{"stream":false,"effort":"low"}')),
  );
  expect(reordered.snapshot).toBe(saved.snapshot);
  expect(reordered.receipt).toMatchObject({
    result: { kind: "settingSaved", readback: { fieldVersion: "1", readVersion: "41" } },
  });
  // One option differs, so the stale base is a conflict and the current base advances the field.
  for (const options of [
    { effort: "high", stream: false },
    { effort: "low", stream: "false" },
    { effort: "low" },
  ]) {
    expect(applySettingWrite(saved.snapshot, command, select(options)).receipt).toMatchObject({
      failure: { kind: "settingVersionConflict", readback: { fieldVersion: "1" } },
    });
    expect(applySettingWrite(saved.snapshot, command, select(options, "1")).receipt).toMatchObject({
      result: { kind: "settingSaved", readback: { fieldVersion: "2", readVersion: "42" } },
    });
  }
  // The project override wins over the environment default, and a reset falls back to it.
  const fallback = applySettingWrite(
    saved.snapshot,
    command,
    select({}, "0", environment),
  ).snapshot;
  expect(readSetting(fallback, query)?.effective).toMatchObject({
    value: { instanceId: "writer", modelId: "small", options: { effort: "low", stream: false } },
    source: project,
  });
  const reset = applySettingWrite(
    fallback,
    command,
    v.parse(SettingWriteSchema, { ...query, baseVersion: "1", change: { kind: "absent" } }),
  );
  expect(readSetting(reset.snapshot, query)).toMatchObject({
    atLayer: { kind: "absent" },
    fieldVersion: "2",
    effective: { value: { options: {} }, source: environment },
  });
  expect(v.safeParse(SettingWriteSchema, { ...select({}), target: checkout }).success).toBe(false);
}, 30000);

function save(snapshot: SettingsSnapshot, field: string, target: unknown, change: unknown) {
  const read = v.parse(SettingReadSchema, { field, target, checkout: null });
  const baseVersion = readSetting(snapshot, read)?.fieldVersion;
  const result = applySettingWrite(
    snapshot,
    command,
    v.parse(SettingWriteSchema, { ...read, change, baseVersion }),
  );
  if (result.receipt.kind !== "accepted") throw Error("Setting write refused");
  return result.snapshot;
}
test("reset restores inherited location", () => {
  const empty = { ...base, worktrees: [] };
  const custom = { kind: "custom", path: "/vol/worktrees" };
  const chosen = save(empty, "worktreeLocation", environment, { kind: "set", value: custom });
  expect(readSetting(chosen, locationRead)).toMatchObject({
    atLayer: { kind: "set", value: custom },
    fieldVersion: "1",
    effective: { value: custom, source: environment, sourceVersion: "1" },
  });
  expect(readWorktreeSettings(chosen, { projectId: "p" as never })?.settings).toMatchObject({
    worktreeLocation: custom,
  });
  // Choosing the default explicitly keeps a row. Its source stays the environment.
  const explicit = save(chosen, "worktreeLocation", environment, {
    kind: "set",
    value: { kind: "default" },
  });
  expect(readSetting(explicit, locationRead)).toMatchObject({
    atLayer: { kind: "set", value: { kind: "default" } },
    fieldVersion: "2",
    effective: { value: { kind: "default" }, source: environment, sourceVersion: "2" },
  });
  const reset = save(explicit, "worktreeLocation", environment, { kind: "absent" });
  expect(readSetting(reset, locationRead)).toMatchObject({
    atLayer: { kind: "absent" },
    fieldVersion: "3",
    effective: { value: { kind: "default" }, source: { kind: "builtin" }, sourceVersion: null },
  });
  expect(readWorktreeSettings(reset, { projectId: "p" as never })).toMatchObject({
    settings: { worktreeLocation: { kind: "default" } },
    sources: { worktreeLocation: { kind: "builtin" } },
  });
  // The location is the environment's alone. A project cannot carry it.
  expect(
    v.safeParse(SettingReadSchema, { field: "worktreeLocation", target: project, checkout: null })
      .success,
  ).toBe(false);
}, 30000);

test("a new prefix affects only the next claim", () => {
  const empty = { ...base, worktrees: [] };
  const id = v.parse(WorktreeIdSchema, "0f8fad5b-d9cb-469f-a165-70867728950e"),
    later = v.parse(WorktreeIdSchema, "7c9e6679-7425-40de-944b-e07fc1f90ae7");
  const claim = (snapshot: SettingsSnapshot, worktreeId: typeof id) => {
    const resolved = readWorktreeSettings(snapshot, { projectId: "p" as never });
    if (!resolved) throw Error("Unreadable settings");
    return reserveWorktree(
      v.parse(WorktreeAddressSchema, {
        environmentId,
        projectId: "p",
        threadId: "thread-" + worktreeId,
        worktreeId,
      }),
      worktreeName(worktreeId, resolved.settings.worktreeBranchNaming),
      v.parse(WorktreeGenerationSchema, "1"),
      command,
      { kind: "empty", prior: { kind: "first" } },
      resolved.settings,
    );
  };
  const first = claim(empty, id);
  expect(first.branch).toBe("kraka/wt-0f8fad5bd9cb469fa16570867728950e");
  const prefixed = save(empty, "worktreeBranchNaming", project, {
    kind: "set",
    value: { kind: "fixedPrefix", prefix: "feature" },
  });
  const shallow = save(prefixed, "worktreeSubmodules", project, {
    kind: "set",
    value: "topLevel",
  });
  // Two claims made at different snapshots keep independent results.
  const second = claim(shallow, later);
  expect(second.branch).toBe("feature-c1f90ae7");
  expect(second.settings).toEqual({
    worktreeLocation: { kind: "default" },
    worktreeBranchNaming: { kind: "fixedPrefix", prefix: "feature" },
    worktreeSubmodules: "topLevel",
  });
  expect(first.branch).toBe("kraka/wt-0f8fad5bd9cb469fa16570867728950e");
  expect(first.settings).toEqual({
    worktreeLocation: { kind: "default" },
    worktreeBranchNaming: { kind: "generated" },
    worktreeSubmodules: "recursive",
  });
  expect(readWorktreeSettings(shallow, { projectId: "p" as never })?.sources).toMatchObject({
    worktreeLocation: { kind: "builtin" },
    worktreeBranchNaming: project,
    worktreeSubmodules: project,
  });
  // A repository declaration reaches only the submodule choice of its own source checkout.
  const declared: SettingsSnapshot = {
    ...base,
    overlays: [
      v.parse(SettingOverlaySchema, {
        field: "worktreeSubmodules",
        source: { ...checkout, kind: "repository", path: "kraka.json" },
        value: "none",
        version: "1",
      }),
    ],
  };
  expect(
    readWorktreeSettings(declared, { projectId: "p" as never, checkout: "w" as never }),
  ).toMatchObject({
    settings: { worktreeSubmodules: "none", worktreeBranchNaming: { kind: "generated" } },
    sources: { worktreeSubmodules: { kind: "repository" } },
  });
  expect(readWorktreeSettings(declared, { projectId: "p" as never })?.settings).toMatchObject({
    worktreeSubmodules: "recursive",
  });
}, 30000);

const sibling = v.parse(RemoteSettingTargetSchema, {
  kind: "checkout",
  environmentId,
  projectId: "p",
  worktreeId: "w2",
});
const two: SettingsSnapshot = {
  ...base,
  worktrees: [...base.worktrees, v.parse(WorktreeSchema, { id: "w2", projectId: "p", version })],
};
const actions = [
  { id: "build", label: "Build", command: "bun run build" },
  { id: "test", label: "Test", command: "bun test" },
];
const at = (snapshot: SettingsSnapshot, field: string, target: unknown, context: unknown = null) =>
  readSetting(snapshot, v.parse(SettingReadSchema, { field, target, checkout: context }));
function put(
  snapshot: SettingsSnapshot,
  field: string,
  target: unknown,
  change: unknown,
  baseVersion: string | undefined = at(snapshot, field, target)?.fieldVersion,
  id = "write",
) {
  return applySettingWrite(
    snapshot,
    v.parse(CommandIdSchema, id),
    v.parse(SettingWriteSchema, { field, target, checkout: null, change, baseVersion }),
  );
}

test("a separately decoded identical action list is saved once", () => {
  expect(at(two, "projectActions", project)).toMatchObject({
    atLayer: { kind: "absent" },
    fieldVersion: "0",
    effective: { value: [], source: { kind: "builtin" }, sourceVersion: null },
  });
  const first = put(two, "projectActions", project, { kind: "set", value: actions });
  expect(first.receipt).toMatchObject({
    result: {
      kind: "settingSaved",
      readback: { fieldVersion: "1", readVersion: "41", effective: { value: actions } },
    },
  });
  // The same list arrives from another process at a base that is now stale.
  const decoded = JSON.parse(JSON.stringify({ kind: "set", value: actions }));
  const retry = put(first.snapshot, "projectActions", project, decoded, "0", "again");
  expect(retry.snapshot).toBe(first.snapshot);
  expect(retry.receipt).toMatchObject({
    kind: "accepted",
    result: { readback: { fieldVersion: "1", readVersion: "41", atLayer: decoded } },
  });
  // Order, label and command text are each part of the choice.
  const variants = [
    [...actions].reverse(),
    actions.map((action) => ({ ...action, label: action.label + "!" })),
    actions.map((action) => ({ ...action, command: action.command + " --watch" })),
    actions.slice(0, 1),
  ];
  for (const value of variants) {
    const stale = put(first.snapshot, "projectActions", project, { kind: "set", value }, "0");
    expect(stale.snapshot).toBe(first.snapshot);
    expect(stale.receipt).toMatchObject({
      failure: { kind: "settingVersionConflict", readback: { fieldVersion: "1" } },
    });
    expect(
      put(first.snapshot, "projectActions", project, { kind: "set", value }).receipt,
    ).toMatchObject({ result: { readback: { fieldVersion: "2", readVersion: "42" } } });
  }
  const repeated = {
    field: "projectActions",
    target: project,
    checkout: null,
    baseVersion: "1",
    change: { kind: "set", value: [actions[0], { ...actions[1], id: "build" }] },
  };
  expect(readSettingWritePayload(command, repeated).kind).toBe("invalid");
  expect(
    readSettingWritePayload(command, { ...repeated, change: { kind: "set", value: actions } }).kind,
  ).toBe("known");
  for (const value of [[{ ...actions[0], label: "" }], [{ ...actions[0], command: "" }]])
    expect(
      readSettingWritePayload(command, { ...repeated, change: { kind: "set", value } }).kind,
    ).toBe("invalid");
  // Appearance and actions belong to a project or one of its checkouts.
  for (const field of ["projectName", "projectIcon", "projectActions"])
    expect(
      v.safeParse(SettingReadSchema, { field, target: environment, checkout: null }).success,
    ).toBe(false);
}, 30000);

test("an empty override hides inherited actions until reset", () => {
  let state = put(two, "projectActions", project, { kind: "set", value: actions }).snapshot;
  state = put(state, "projectName", project, { kind: "set", value: "Notes" }).snapshot;
  state = put(state, "projectActions", checkout, { kind: "set", value: [] }).snapshot;
  state = put(state, "projectName", checkout, { kind: "set", value: null }).snapshot;
  expect(at(state, "projectActions", checkout)).toMatchObject({
    atLayer: { kind: "set", value: [] },
    fieldVersion: "1",
    effective: { value: [], source: checkout, sourceVersion: "1" },
  });
  // An explicit null is a choice of this checkout. It is not a reset.
  expect(at(state, "projectName", checkout)).toMatchObject({
    atLayer: { kind: "set", value: null },
    effective: { value: null, source: checkout, sourceVersion: "1" },
  });
  expect(at(state, "projectActions", sibling)?.effective).toMatchObject({
    value: actions,
    source: project,
  });
  expect(at(state, "projectName", sibling)?.effective).toMatchObject({ value: "Notes" });
  const reset = put(state, "projectActions", checkout, { kind: "absent" });
  expect(reset.receipt).toMatchObject({
    result: {
      readback: {
        atLayer: { kind: "absent" },
        fieldVersion: "2",
        effective: { value: actions, source: project, sourceVersion: "1" },
      },
    },
  });
  expect(at(reset.snapshot, "projectActions", project, checkout)?.effective).toMatchObject({
    value: actions,
    source: project,
  });
  // The other field of the same checkout keeps its own layer.
  expect(at(reset.snapshot, "projectName", checkout)?.effective.source).toEqual(checkout);
}, 30000);

test("resetting one checkout never changes its sibling", () => {
  let state = put(two, "projectName", project, { kind: "set", value: "Notes" }).snapshot;
  const prefix = (name: string) => ({ kind: "set", value: { kind: "fixedPrefix", prefix: name } });
  state = put(state, "worktreeBranchNaming", environment, prefix("env")).snapshot;
  for (const [target, name] of [
    [checkout, "left"],
    [sibling, "right"],
  ] as const) {
    state = put(state, "projectName", target, { kind: "set", value: name }).snapshot;
    state = put(state, "worktreeBranchNaming", target, prefix(name)).snapshot;
  }
  const before = {
    name: at(state, "projectName", sibling),
    naming: at(state, "worktreeBranchNaming", sibling),
  };
  // A stale edit of the sibling is refused and leaves its row where it was.
  const stale = put(state, "projectName", sibling, { kind: "set", value: "late" }, "0");
  expect(stale.snapshot).toBe(state);
  expect(stale.receipt).toMatchObject({
    failure: { kind: "settingVersionConflict", readback: { fieldVersion: "1" } },
  });
  state = put(state, "projectName", checkout, { kind: "absent" }).snapshot;
  state = put(state, "worktreeBranchNaming", checkout, { kind: "absent" }).snapshot;
  expect(at(state, "projectName", checkout)).toMatchObject({
    atLayer: { kind: "absent" },
    fieldVersion: "2",
    effective: { value: "Notes", source: project, sourceVersion: "1" },
  });
  expect(at(state, "worktreeBranchNaming", checkout)?.effective).toMatchObject({
    value: { kind: "fixedPrefix", prefix: "env" },
    source: environment,
  });
  const after = {
    name: at(state, "projectName", sibling),
    naming: at(state, "worktreeBranchNaming", sibling),
  };
  // Only the snapshot version moved for the sibling.
  expect({ ...after.name, readVersion: null }).toEqual({ ...before.name, readVersion: null });
  expect({ ...after.naming, readVersion: null }).toEqual({ ...before.naming, readVersion: null });
  expect(after.name?.effective).toMatchObject({ value: "right", source: sibling });
}, 30000);

test("a new claim keeps its source checkout, settings and commit after its branch moves", () => {
  const first = v.parse(GitObjectIdSchema, "1".repeat(40)),
    moved = v.parse(GitObjectIdSchema, "2".repeat(40)),
    head = v.parse(GitObjectIdSchema, "3".repeat(40));
  const branches = new Map([["feature", first]]);
  const gitRefs: NewWorkRefs = {
    resolve: (ref) => branches.get(ref) ?? null,
    head: () => head,
    validBranch: (name) => !name.includes(" "),
    branchExists: (name) => (name === "unreadable" ? null : branches.has(name)),
  };
  const generation = v.parse(WorktreeGenerationSchema, "3");
  const source = { worktreeId: v.parse(WorktreeIdSchema, "w"), generation };
  const declaration = v.parse(SettingSourceSchema, {
    ...checkout,
    kind: "repository",
    path: "kraka.json",
    generation,
  });
  const binding = v.parse(DirectoryBindingSchema, {
    kind: "managedWorktree",
    directoryId: "directory-w",
    generation,
    worktreeId: "w",
    ownerThreadId: "owner",
  });
  let snapshot: SettingsSnapshot = {
    ...two,
    overlays: [
      v.parse(SettingOverlaySchema, {
        field: "worktreeSubmodules",
        source: declaration,
        value: "topLevel",
        version: "4",
      }),
    ],
  };
  snapshot = put(snapshot, "worktreeBranchNaming", project, {
    kind: "set",
    value: { kind: "fixedPrefix", prefix: "feature" },
  }).snapshot;
  const projectRecord = v.parse(ProjectSchema, { id: "p", environmentId, version });
  const id = v.parse(WorktreeIdSchema, "0f8fad5b-d9cb-469f-a165-70867728950e"),
    later = v.parse(WorktreeIdSchema, "7c9e6679-7425-40de-944b-e07fc1f90ae7");
  const resolve = (
    worktreeId: typeof id,
    options: Partial<Parameters<typeof resolveNewWork>[0]> = {},
  ) =>
    resolveNewWork({
      snapshot,
      project: projectRecord,
      sourceCheckout: source,
      directoryBinding: binding,
      explicitRequest: { branch: null, baseRef: "feature" },
      gitRefs,
      worktreeId,
      ...options,
    });
  const resolved = resolve(id);
  if (resolved.kind !== "resolved") throw Error("Unresolved new work");
  expect<unknown>(resolved.value).toEqual({
    branch: "feature-7728950e",
    origin: { kind: "selected", ref: "feature", commit: first, prior: { kind: "first" } },
    settings: {
      worktreeLocation: { kind: "default" },
      worktreeBranchNaming: { kind: "fixedPrefix", prefix: "feature" },
      worktreeSubmodules: "topLevel",
    },
    sources: {
      worktreeLocation: { source: { kind: "builtin" }, version: null },
      worktreeBranchNaming: { source: project, version: v.parse(ObjectVersionSchema, "1") },
      worktreeSubmodules: { source: declaration, version: v.parse(ObjectVersionSchema, "4") },
    },
    snapshotVersion: snapshot.version,
    sourceBinding: { ...source, directoryId: "directory-w" },
  });
  const claim = reserveWorktree(
    v.parse(WorktreeAddressSchema, {
      environmentId,
      projectId: "p",
      threadId: "thread",
      worktreeId: id,
    }),
    resolved.value.branch,
    v.parse(WorktreeGenerationSchema, "1"),
    command,
    resolved.value.origin,
    resolved.value.settings,
  );
  // A generation the host did not verify, or a checkout it does not know, selects nothing.
  for (const mismatch of [
    { sourceCheckout: { ...source, generation: v.parse(WorktreeGenerationSchema, "2") } },
    { directoryBinding: null },
    { directoryBinding: { ...binding, worktreeId: v.parse(WorktreeIdSchema, "w2") } },
    { snapshot: { ...snapshot, worktrees: [] } },
  ])
    expect(resolve(id, mismatch)).toEqual({ kind: "rejected", reason: "sourceMismatch" });
  // The source ref moves and the source checkout changes its own choice.
  branches.set("feature", moved);
  snapshot = put(snapshot, "worktreeSubmodules", checkout, { kind: "set", value: "none" }).snapshot;
  expect(resolve(later)).toMatchObject({
    kind: "resolved",
    value: {
      branch: "feature-c1f90ae7",
      origin: { ref: "feature", commit: moved },
      settings: { worktreeSubmodules: "none" },
      sources: { worktreeSubmodules: { source: checkout, version: "1" } },
      snapshotVersion: snapshot.version,
    },
  });
  expect(claim.phase).toEqual({ kind: "building", origin: resolved.value.origin });
  expect(claim.settings).toEqual(resolved.value.settings);
  // Without a source checkout the project is read on its own. No declaration is borrowed.
  expect(
    resolve(later, { sourceCheckout: null, directoryBinding: null, explicitRequest: null }),
  ).toMatchObject({
    kind: "resolved",
    value: {
      origin: { kind: "projectHead", ref: "HEAD", commit: head },
      settings: { worktreeSubmodules: "recursive" },
      sources: { worktreeSubmodules: { source: { kind: "builtin" }, version: null } },
      sourceBinding: null,
    },
  });
  // An explicit name wins over the naming setting. An earlier selection keeps its commit.
  expect(
    resolve(later, { explicitRequest: { branch: "topic/x", baseRef: "feature", commit: first } }),
  ).toMatchObject({ value: { branch: "topic/x", origin: { commit: first } } });
  const refusals = [
    [{ branch: "feature", baseRef: "feature" }, "branchOccupied"],
    [{ branch: "unreadable", baseRef: "feature" }, "branchOccupied"],
    [{ branch: "not valid", baseRef: "feature" }, "invalidBranch"],
    [{ branch: null, baseRef: "missing" }, "noCommit"],
  ] as const;
  for (const [explicitRequest, reason] of refusals)
    expect(resolve(later, { explicitRequest })).toEqual({ kind: "rejected", reason });
}, 30000);

import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  DESKTOP_WORK_LIMITS,
  DesktopWorkPushSchema,
  DesktopWorkReplySchema,
  parseDesktopWorkRequest,
} from "./desktop-work-ipc";

const content = { text: "hello", references: [], attachments: [] };
const secretTarget = {
  environmentId: "env",
  projectId: "project",
  threadId: "thread",
  todoRequestId: "todo",
  version: "1",
  attemptId: "attempt",
  instanceId: "instance",
  sessionId: "session",
  requestId: "request",
  purpose: { kind: "toolOnce", tool: "login" },
};

const valid: readonly unknown[] = [
  { kind: "attach" },
  { kind: "detach" },
  { kind: "retry" },
  { kind: "rpc", method: "project.list", payload: {} },
  { kind: "list.open", projectId: null },
  { kind: "list.open", projectId: "project" },
  { kind: "thread.open", threadId: "thread" },
  { kind: "feed.close", feed: "f1" },
  { kind: "list.earlier", feed: "f2" },
  { kind: "thread.older", feed: "f3" },
  { kind: "thread.markRead", feed: "f4" },
  { kind: "activity.read", threadId: "thread", itemId: "item" },
  { kind: "input.send", threadId: "thread", content },
  { kind: "input.recover", threadId: "thread", revision: "r1" },
  {
    kind: "queue.edit",
    edit: { threadId: "thread", roundId: "round", baseVersion: "1", content },
  },
  { kind: "secret.submit", target: secretTarget, secret: "s3cret" },
  { kind: "secret.submit", target: secretTarget, secret: null },
  {
    kind: "upload.begin",
    attachmentId: "attachment",
    target: { kind: "thread", threadId: "thread" },
    mediaType: "text/plain",
    byteLength: 12,
  },
  { kind: "upload.chunk", upload: "u1", byteLength: 12 },
  { kind: "upload.finish", upload: "u1" },
  { kind: "upload.cancel", upload: "u1" },
  {
    kind: "git.watch",
    watch: {
      target: { kind: "thread", threadId: "thread", directoryId: "directory", generation: "1" },
      granularity: "branch",
    },
  },
  { kind: "git.unwatch", watch: "w9" },
];

test("every request kind the desktop accepts parses", () => {
  const kinds = new Set<string>();
  for (const message of valid) {
    const parsed = parseDesktopWorkRequest(message);
    if (parsed === null) throw Error(`Rejected ${JSON.stringify(message)}`);
    kinds.add(parsed.kind);
  }
  expect([...kinds].sort()).toEqual(
    [
      "activity.read",
      "attach",
      "detach",
      "feed.close",
      "git.unwatch",
      "git.watch",
      "input.recover",
      "input.send",
      "list.earlier",
      "list.open",
      "queue.edit",
      "retry",
      "rpc",
      "secret.submit",
      "thread.markRead",
      "thread.older",
      "thread.open",
      "upload.begin",
      "upload.cancel",
      "upload.chunk",
      "upload.finish",
    ].sort(),
  );
});

test("malformed, unknown and extra-field requests are rejected", () => {
  for (const message of [
    null,
    undefined,
    "attach",
    42,
    [],
    {},
    { kind: "send" },
    { kind: "attach", extra: true },
    { kind: "thread.open" },
    { kind: "thread.open", threadId: "" },
    { kind: "feed.close", feed: "w1" },
    { kind: "feed.close", feed: "f0" },
    { kind: "feed.close", feed: "f1; drop" },
    { kind: "git.unwatch", watch: "f1" },
    { kind: "upload.finish", upload: "f1" },
    { kind: "input.recover", threadId: "thread", revision: "" },
    { kind: "input.recover", threadId: "thread", revision: "r".repeat(129) },
    { kind: "input.send", threadId: "thread", content: { text: "x" } },
    {
      kind: "secret.submit",
      target: secretTarget,
      secret: "s".repeat(DESKTOP_WORK_LIMITS.secretLength + 1),
    },
  ])
    expect(parseDesktopWorkRequest(message)).toBeNull();
});

test("oversized requests and chunks are rejected", () => {
  expect(
    parseDesktopWorkRequest({
      kind: "input.send",
      threadId: "thread",
      content: { ...content, text: "x".repeat(DESKTOP_WORK_LIMITS.messageBytes) },
    }),
  ).toBeNull();
  expect(
    parseDesktopWorkRequest({
      kind: "upload.chunk",
      upload: "u1",
      byteLength: DESKTOP_WORK_LIMITS.chunkBytes + 1,
    }),
  ).toBeNull();
  expect(
    parseDesktopWorkRequest({
      kind: "upload.begin",
      attachmentId: "attachment",
      target: { kind: "thread", threadId: "thread" },
      mediaType: "text/plain",
      byteLength: DESKTOP_WORK_LIMITS.uploadBytes + 1,
    }),
  ).toBeNull();
  const cyclic: Record<string, unknown> = { kind: "attach" };
  cyclic["self"] = cyclic;
  expect(parseDesktopWorkRequest(cyclic)).toBeNull();
});

test("rpc accepts only forwarded request methods with a payload valid for that method", () => {
  expect(parseDesktopWorkRequest({ kind: "rpc", method: "nope.method", payload: {} })).toBeNull();
  for (const method of [
    "subscription.openThread",
    "subscription.openList",
    "subscription.close",
    "thread.markRead",
    "tool.readActivity",
    "attachment.upload",
    "todo.submitSecret",
    "input.send",
    "input.editQueued",
    "device.renewKey",
  ])
    expect(parseDesktopWorkRequest({ kind: "rpc", method, payload: {} })).toBeNull();
  for (const method of [
    "device.list",
    "device.invite",
    "device.pairing.listPending",
    "reach.read",
    "host.readLifecycle",
    "host.recentFolders",
    "executor.list",
    "executor.addable",
  ])
    expect(parseDesktopWorkRequest({ kind: "rpc", method, payload: {} })).toMatchObject({
      kind: "rpc",
      method,
    });
  for (const method of [
    "device.rename",
    "device.revoke",
    "reach.setTailscale",
    "host.setLifecycle",
    "executor.startLogin",
    "executor.register",
    "executor.forget",
    "executor.recheck",
    "executor.setEnabled",
    "executor.change",
    "device.forget",
  ]) {
    expect(parseDesktopWorkRequest({ kind: "rpc", method, payload: {} })).toBeNull();
    expect(
      parseDesktopWorkRequest({ kind: "rpc", method, payload: { unexpected: true } }),
    ).toBeNull();
  }
  expect(
    parseDesktopWorkRequest({ kind: "rpc", method: "project.list", payload: { extra: 1 } }),
  ).toBeNull();
  expect(
    parseDesktopWorkRequest({ kind: "rpc", method: "thread.rename", payload: { threadId: 7 } }),
  ).toBeNull();
  expect(
    parseDesktopWorkRequest({
      kind: "rpc",
      method: "round.stop",
      payload: { threadId: "thread", attemptId: "attempt" },
    }),
  ).toMatchObject({ kind: "rpc", method: "round.stop" });
  const deviceId = "11111111-1111-4111-8111-111111111111";
  expect(
    parseDesktopWorkRequest({ kind: "rpc", method: "device.forget", payload: { deviceId } }),
  ).toMatchObject({ kind: "rpc", method: "device.forget", payload: { deviceId } });
});

test("replies and pushes have closed shapes", () => {
  expect(v.is(DesktopWorkReplySchema, { kind: "done", value: null })).toBe(true);
  expect(v.is(DesktopWorkReplySchema, { kind: "failed", failure: "limit" })).toBe(true);
  expect(v.is(DesktopWorkReplySchema, { kind: "failed", failure: "boom" })).toBe(false);
  const pushes: readonly unknown[] = [
    {
      kind: "state",
      session: { generation: 1, phase: "opening" },
      environment: null,
      local: true,
      permissions: ["thread.view"],
      project: null,
      reconnecting: false,
      start: null,
    },
    {
      kind: "state",
      session: { generation: 1, phase: "opening" },
      environment: null,
      local: true,
      permissions: [],
      project: null,
      reconnecting: true,
      start: { phase: "starting" },
    },
    { kind: "cache.reset", revision: 0, cache: { format: 1 } },
    {
      kind: "cache.delta",
      revision: 1,
      changes: [
        { op: "set", path: ["rows", "a"], value: { x: 1 } },
        { op: "unset", path: ["rows", "b"] },
      ],
    },
    {
      kind: "feed.scope",
      feed: "f1",
      scope: { phase: "opening", permissions: [], problem: null },
      installed: null,
      status: "cached",
    },
    {
      kind: "feed.scope",
      feed: "f1",
      scope: {
        phase: "stale",
        permissions: [],
        problem: { kind: "reset", reason: "rangeChanged" },
      },
      installed: null,
      status: "gap",
    },
    { kind: "feed.earlier", feed: "f1", pages: [] },
    { kind: "feed.inputs", feed: "f2", pending: [], returned: [{ revision: "r", content }] },
  ];
  for (const push of pushes) expect(v.is(DesktopWorkPushSchema, push)).toBe(true);
  for (const push of [
    { kind: "cache.delta", revision: 1, changes: [{ op: "set", path: [], value: 1 }] },
    { kind: "cache.delta", revision: 1, changes: [{ op: "set", path: ["__proto__"], value: 1 }] },
    {
      kind: "cache.delta",
      revision: 1,
      changes: [{ op: "unset", path: ["a", "b", "c", "d", "e"] }],
    },
    { kind: "feed.earlier", feed: "w1", pages: [] },
    { kind: "telemetry" },
  ])
    expect(v.is(DesktopWorkPushSchema, push)).toBe(false);
});

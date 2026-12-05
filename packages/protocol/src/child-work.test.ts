import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  CHILD_CONTROL_MINOR,
  ChildLaunchSchema,
  ChildOverviewSchema,
  ChildStatusSchema,
  DelegatedChildRecordSchema,
} from "./executor-tools";
import { DescendantRequestSchema, ThreadSchema, threadForProtocol } from "./objects";
import { SignedRequestSchema } from "./requests/request-methods";
import { RequestResultSchema } from "./requests/request-results";
import { objectChangeForProtocol, sendsObjectChange } from "./wire/sync";
import { ObjectChangeSchema } from "./wire/transport";

test("child launch can freeze executor, model and requested mode while old callers keep defaults", () => {
  const original = {
    childCommandId: "child-command",
    projectId: "project",
    instruction: "Inspect the build output.",
    checkout: "isolated",
  };
  expect(v.parse(ChildLaunchSchema, original)).toMatchObject(original);
  const selected = v.parse(ChildLaunchSchema, {
    ...original,
    instanceId: "codex",
    model: { id: "gpt-test", options: { reasoning: "high", temperature: 0.2 } },
    requestedMode: "edits",
  });
  expect(v.parse(ChildLaunchSchema, selected)).toEqual(selected);
  expect(
    v.safeParse(ChildLaunchSchema, { ...selected, model: { id: "", options: {} } }).success,
  ).toBe(false);
});

test("waiting children keep the exact approval request and round identities", () => {
  const status = v.parse(ChildStatusSchema, {
    taskId: "task",
    childCommandId: "child-command",
    threadId: "child-thread",
    state: { kind: "waitingApproval", roundId: "child-round", requestId: "native-request" },
  });
  expect(v.parse(ChildStatusSchema, status)).toEqual(status);
  expect(
    v.safeParse(ChildStatusSchema, {
      ...status,
      state: { kind: "waitingApproval", roundId: "child-round" },
    }).success,
  ).toBe(false);
  expect(
    v.safeParse(ChildStatusSchema, { ...status, approval: { requestId: "wrong-place" } }).success,
  ).toBe(false);
});

test("durable child records freeze effective settings and the result transfer identity", () => {
  const record = v.parse(DelegatedChildRecordSchema, {
    taskId: "task",
    parentThreadId: "parent",
    parentRoundId: "parent-round",
    childCommandId: "child-command",
    childThreadId: "child",
    childRoundId: "child-round",
    instanceId: "codex",
    model: { id: "gpt-test", options: { reasoning: "high" } },
    requestedMode: "edits",
    effectiveMode: "ask",
    returnTransferId: "return-transfer",
    state: { kind: "working" },
  });
  expect(v.parse(DelegatedChildRecordSchema, record)).toEqual(record);
  expect(v.safeParse(DelegatedChildRecordSchema, { ...record, returnTransferId: "" }).success).toBe(
    false,
  );
});

test("from minor 9 a parent is sent its children and their requests, and a child thread its origin", () => {
  expect(CHILD_CONTROL_MINOR).toBe(9);
  const overview = v.parse(ChildOverviewSchema, {
    taskId: "task",
    parentThreadId: "parent",
    parentRoundId: "parent-round",
    childThreadId: "child",
    title: "Inspect the build",
    instruction: "Inspect the build output.",
    state: { kind: "waitingApproval", roundId: "child-round", requestId: "request" },
    activity: { kind: "waiting", roundId: "child-round", requestId: "request" },
    instanceId: "codex",
    model: { id: "gpt-test", options: {} },
    effectiveMode: "ask",
    checkout: "isolated",
    startedAt: 10,
    endedAt: null,
    deletedAt: null,
    createdPosition: "4",
    version: "9",
  });
  expect(v.parse(ChildOverviewSchema, overview)).toEqual(overview);
  expect(
    v.safeParse(ChildOverviewSchema, { ...overview, activity: { kind: "working" } }).success,
  ).toBe(false);
  expect(
    v.safeParse(ChildOverviewSchema, { ...overview, instanceId: null, model: null }).success,
  ).toBe(true);
  const held = v.parse(DescendantRequestSchema, {
    ancestorThreadId: "parent",
    childTaskId: "task",
    threadId: "grandchild",
    title: "Deeper",
    answerable: true,
    request: {
      id: "request",
      threadId: "grandchild",
      roundId: "round",
      body: { kind: "secret", slot: "token" },
      state: { kind: "expired", reason: "settled" },
      version: "2",
    },
  });
  const changes = [
    v.parse(ObjectChangeSchema, { kind: "child.overview", overview }),
    v.parse(ObjectChangeSchema, { kind: "descendant.request", request: held }),
  ];
  for (const change of changes) {
    expect(sendsObjectChange(change, CHILD_CONTROL_MINOR)).toBe(true);
    expect(sendsObjectChange(change, CHILD_CONTROL_MINOR - 1)).toBe(false);
    expect(objectChangeForProtocol(change, CHILD_CONTROL_MINOR)).toBe(change);
  }

  const plain = v.parse(ThreadSchema, {
    id: "child",
    projectId: "project",
    worktreeId: null,
    title: "Inspect the build",
    lineage: { kind: "child", parentThreadId: "parent" },
    version: "1",
  });
  const origin = v.parse(ThreadSchema, {
    ...plain,
    lineage: {
      ...plain.lineage,
      taskId: "task",
      parentRoundId: "parent-round",
      effectiveMode: "ask",
    },
  });
  expect(threadForProtocol(origin, CHILD_CONTROL_MINOR)).toBe(origin);
  expect(threadForProtocol(origin, CHILD_CONTROL_MINOR - 1)).toEqual(plain);
  expect(threadForProtocol(plain, CHILD_CONTROL_MINOR - 1)).toBe(plain);
  expect(
    v.safeParse(ThreadSchema, { ...plain, lineage: { kind: "root", taskId: "task" } }).success,
  ).toBe(false);
  const replaced = v.parse(ObjectChangeSchema, {
    kind: "object.replace",
    object: { objectType: "thread", value: origin },
  });
  const unchanged = v.parse(ObjectChangeSchema, {
    kind: "object.replace",
    object: { objectType: "thread", value: plain },
  });
  expect(sendsObjectChange(replaced, 0)).toBe(true);
  expect(objectChangeForProtocol(replaced, CHILD_CONTROL_MINOR)).toBe(replaced);
  expect(objectChangeForProtocol(unchanged, CHILD_CONTROL_MINOR - 1)).toBe(unchanged);
  for (const minor of [0, CHILD_CONTROL_MINOR - 1])
    expect(objectChangeForProtocol(replaced, minor)).toEqual(unchanged);
});

test("a person stops every delegated child of a thread with one request", () => {
  const request = {
    kind: "signedRequest",
    protocolVersion: { major: 1, minor: CHILD_CONTROL_MINOR },
    environmentId: "environment",
    connectionId: "connection",
    challengeId: "challenge",
    challenge: "A".repeat(43),
    signer: { kind: "device", deviceId: "phone", keyId: "phone-key" },
    sequence: 1,
    commandId: "command",
    method: "thread.stopChildren",
    payload: { threadId: "parent" },
    signature: "A".repeat(86),
  };
  expect(v.parse(SignedRequestSchema, request)).toMatchObject(request);
  expect(
    v.safeParse(SignedRequestSchema, {
      ...request,
      payload: { threadId: "parent", taskId: "task" },
    }).success,
  ).toBe(false);
  const result = { kind: "childrenStopped", threadId: "parent", stopped: 2 };
  expect(v.parse(RequestResultSchema, result)).toMatchObject(result);
  expect(v.safeParse(RequestResultSchema, { ...result, stopped: -1 }).success).toBe(false);
});

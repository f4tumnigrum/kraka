import { expect, test } from "bun:test";
import * as v from "valibot";
import { EXECUTOR_EDIT_MINOR } from "./executor-setup";
import { ThreadSchema } from "./objects";
import { REQUEST_METHODS, SignedRequestSchema } from "./requests/request-methods";
import { CommandReceiptSchema, RequestResultSchema } from "./requests/request-results";
import { protocolSchemas } from "./schemas";
import {
  ModeLimitedSchema,
  THREAD_MODE_MINOR,
  ThreadModeRequestSchema,
  ThreadModeSetSchema,
} from "./thread-mode";

const request = { threadId: "thread", mode: "edits", baseVersion: "3" } as const;

test("thread.setMode is the next minor, needs thread.send and thread.view, and names its thread", () => {
  expect(THREAD_MODE_MINOR).toBe(EXECUTOR_EDIT_MINOR + 1);
  const method = REQUEST_METHODS.setThreadMode;
  expect(method.method).toBe("thread.setMode");
  expect(method.permission).toBe("thread.send");
  expect(method.additionalPermissions).toEqual(["thread.view"]);
  expect(method.target).toBe("thread");
  expect(Object.keys(protocolSchemas)).toEqual(
    expect.arrayContaining(["ThreadModeRequest", "ThreadModeSet", "ModeLimited", "thread.setMode"]),
  );
});

test("a mode change names a known mode and the thread version it is based on", () => {
  expect<unknown>(v.parse(ThreadModeRequestSchema, request)).toEqual(request);
  for (const mode of ["ask", "edits", "open"] as const)
    expect(v.safeParse(ThreadModeRequestSchema, { ...request, mode }).success).toBe(true);
  expect(v.safeParse(ThreadModeRequestSchema, { ...request, mode: "bypass" }).success).toBe(false);
  const { baseVersion: _, ...unversioned } = request;
  expect(v.safeParse(ThreadModeRequestSchema, unversioned).success).toBe(false);
  expect(v.safeParse(ThreadModeRequestSchema, { ...request, extra: true }).success).toBe(false);
  const signed = SignedRequestSchema.options.find(
    (option) => option.entries.method.literal === "thread.setMode",
  );
  expect(signed).toBeDefined();
});

test("the answer says when the running round takes the mode", () => {
  for (const effectiveAt of ["now", "nextTool", "nextTurn"] as const) {
    const result = {
      kind: "threadModeSet",
      threadId: "thread",
      mode: "open",
      version: "4",
      effectiveAt,
    } as const;
    expect<unknown>(v.parse(ThreadModeSetSchema, result)).toEqual(result);
    expect<unknown>(v.parse(RequestResultSchema, result)).toEqual(result);
  }
  expect(
    v.safeParse(ThreadModeSetSchema, {
      kind: "threadModeSet",
      threadId: "thread",
      mode: "open",
      version: "4",
      effectiveAt: "restart",
    }).success,
  ).toBe(false);
});

test("a refusal above a ceiling names what limits it and the modes that remain", () => {
  for (const limitedBy of ["grant", "executor", "session", "delegation"] as const) {
    const failure = {
      kind: "modeLimited",
      threadId: "thread",
      requestedMode: "open",
      allowedModes: limitedBy === "delegation" ? [] : (["ask", "edits"] as const),
      limitedBy,
    } as const;
    expect<unknown>(v.parse(ModeLimitedSchema, failure)).toEqual(failure);
    const receipt = { kind: "rejected", commandId: "command", failure } as const;
    expect<unknown>(v.parse(CommandReceiptSchema, receipt)).toEqual(receipt);
  }
  expect(
    v.safeParse(ModeLimitedSchema, {
      kind: "modeLimited",
      threadId: "thread",
      requestedMode: "open",
      allowedModes: [],
      limitedBy: "policy",
    }).success,
  ).toBe(false);
  const conflict = {
    kind: "rejected",
    commandId: "command",
    failure: { kind: "threadVersionConflict", threadId: "thread", currentVersion: "5" },
  } as const;
  expect<unknown>(v.parse(CommandReceiptSchema, conflict)).toEqual(conflict);
});

test("the thread object carries the requested mode every device reads", () => {
  const thread = {
    id: "thread",
    projectId: "project",
    worktreeId: null,
    title: "Title",
    lineage: { kind: "root" },
    version: "2",
    requestedMode: "edits",
  } as const;
  expect<unknown>(v.parse(ThreadSchema, thread)).toEqual(thread);
});

import { expect, test } from "bun:test";
import * as v from "valibot";
import { DiffRequestSchema, DiffResultSchema, RollbackProgressSchema } from "./checkpoints";
import { DESKTOP_IPC } from "./desktop-ipc";
import { AppNoteReadSchema } from "./executor-tools";
import { PROTOCOL_FEATURES } from "./handshake";
import { hasMethodPermissions } from "./requests/define";
import {
  EXECUTOR_TOOL_METHODS,
  REQUEST_METHODS,
  SignedRequestSchema,
} from "./requests/request-methods";
import { CommandReceiptSchema } from "./requests/request-results";
import { PrivateSecretRequestSchema, readPrivateSecretRequest } from "./requests/todo-requests";
import { EarlierSettledPageSchema } from "./thread-list";
import { LINK_FACTS_MINOR } from "./link-facts";
import { ControlMessageSchema, DataMessageSchema } from "./wire/transport";
import {
  GitStatusRequestSchema,
  GitStatusSchema,
  gitStatusForProtocol,
  WorkspaceFileReadSchema,
  WorkspaceSearchResultSchema,
} from "./workspace";
const signed = {
  kind: "signedRequest",
  protocolVersion: { major: 1, minor: 0 },
  environmentId: "env",
  connectionId: "c",
  challengeId: "cid",
  challenge: "A".repeat(43),
  signer: { kind: "device", deviceId: "d", keyId: "k" },
  sequence: 2,
  commandId: "op",
  signature: "B".repeat(86),
};
const workspace = { kind: "thread", threadId: "t", directoryId: "dir", generation: "1" };
test("keeps confidential submissions out of public requests and negotiates the device-only reader", () => {
  const raw = {
    ...signed,
    method: "todo.submitSecret",
    payload: {
      choice: { kind: "value", value: "fake-example" },
      target: {
        environmentId: "env",
        projectId: "p",
        threadId: "t",
        todoRequestId: "todo",
        version: "1",
        attemptId: "a",
        instanceId: "inst",
        sessionId: "native",
        requestId: "request",
        purpose: { kind: "toolOnce", tool: "sample" },
      },
    },
  };
  expect(v.safeParse(SignedRequestSchema, raw).success).toBe(false);
  expect(readPrivateSecretRequest(raw, []).kind).toBe("unsupported");
  expect(readPrivateSecretRequest(raw, ["privateSecretSubmission"]).kind).toBe("request");
  expect(
    v.safeParse(PrivateSecretRequestSchema, {
      ...raw,
      signer: { kind: "executor", principalId: "p", keyId: "k" },
    }).success,
  ).toBe(false);
});
test("keeps file prefixes, partial searches, and Git updates explicitly scoped", () => {
  const read = {
    kind: "truncated",
    target: workspace,
    path: "notes.txt",
    prefix: "hello",
    readBytes: 5,
    totalBytes: 10,
  };
  expect(v.safeParse(WorkspaceFileReadSchema, read).success).toBe(true);
  expect(v.safeParse(WorkspaceFileReadSchema, { ...read, kind: "complete" }).success).toBe(false);
  expect(
    v.safeParse(WorkspaceSearchResultSchema, {
      coverage: "partial",
      hits: [],
      next: null,
      reason: "indexIncomplete",
    }).success,
  ).toBe(true);
  const write = REQUEST_METHODS.writeWorkspaceFile;
  expect(hasMethodPermissions(write, new Set(["thread.view"]))).toBe(false);
  expect(hasMethodPermissions(write, new Set(["workspace.change"]))).toBe(false);
  expect(hasMethodPermissions(write, new Set(["workspace.change", "thread.view"]))).toBe(true);
  expect(
    v.safeParse(DataMessageSchema, {
      kind: "git.status",
      subscriptionId: "s",
      snapshot: {
        kind: "branch",
        target: workspace,
        sequence: 7,
        head: { kind: "detached", tip: "a".repeat(40) },
      },
    }).success,
  ).toBe(true);
});
test("sends upstream counts from local refs only from minor 11 and offers a status watch", () => {
  const head = { kind: "branch" as const, name: "main", tip: "a".repeat(40) };
  const detailed = v.parse(v.variant("kind", [GitStatusSchema.options[3]]), {
    kind: "detailed",
    target: workspace,
    sequence: 3,
    head,
    staged: [],
    unstaged: [],
    untracked: [],
    remote: { kind: "local", upstream: "origin/main", ahead: 2, behind: 1 },
  });
  expect(LINK_FACTS_MINOR).toBe(11);
  expect(gitStatusForProtocol(detailed, LINK_FACTS_MINOR)).toBe(detailed);
  expect(gitStatusForProtocol(detailed, LINK_FACTS_MINOR - 1)).toEqual({
    ...detailed,
    remote: { kind: "unverified" },
  });
  const verified = {
    ...detailed,
    remote: { kind: "verified" as const, upstream: "origin/main", ahead: 0, behind: 0 },
  };
  expect(gitStatusForProtocol(verified, LINK_FACTS_MINOR - 1)).toBe(verified);
  const branch = v.parse(GitStatusSchema, { kind: "branch", target: workspace, sequence: 1, head });
  expect(gitStatusForProtocol(branch, 0)).toBe(branch);
  const request = { target: workspace, granularity: "detailed" };
  expect(v.safeParse(GitStatusRequestSchema, request).success).toBe(true);
  expect(v.safeParse(GitStatusRequestSchema, { ...request, watch: true }).success).toBe(true);
  expect(v.safeParse(GitStatusRequestSchema, { ...request, watch: "yes" }).success).toBe(false);
  const notice = { kind: "git.statusChanged", target: workspace, granularity: "detailed" };
  expect(v.safeParse(ControlMessageSchema, { ...notice, sequence: 4 }).success).toBe(true);
  expect(v.safeParse(ControlMessageSchema, notice).success).toBe(false);
});
test("keeps cross-round boundaries, patch truncation and file recovery permission independent", () => {
  expect(
    v.safeParse(DiffRequestSchema, {
      kind: "roundRange",
      threadId: "t",
      worktreeId: "w",
      fromCaptureId: "first",
      toCaptureId: "last",
    }).success,
  ).toBe(true);
  expect(
    v.safeParse(DiffRequestSchema, {
      kind: "workingTree",
      threadId: "t",
      directoryId: "dir",
      generation: "1",
    }).success,
  ).toBe(true);
  expect(
    v.safeParse(DiffRequestSchema, {
      kind: "workingTree",
      threadId: "t",
      worktreeId: "w",
    }).success,
  ).toBe(true);
  const end = { kind: "round", boundary: "after", captureId: "last", commit: "a".repeat(40) };
  expect(
    v.safeParse(DiffResultSchema, {
      kind: "changed",
      from: end,
      to: end,
      files: [
        {
          path: "n",
          previousPath: null,
          change: "modified",
          owner: { kind: "unknown", reason: "noObservation" },
        },
      ],
      patch: "prefix",
      truncated: true,
      next: null,
    }).success,
  ).toBe(true);
  expect(
    v.safeParse(DiffResultSchema, {
      kind: "changed",
      from: {
        kind: "git",
        threadId: "t",
        directoryId: "dir",
        generation: "1",
        relation: "head",
        oid: "a".repeat(40),
      },
      to: {
        kind: "workingTree",
        threadId: "t",
        directoryId: "dir",
        generation: "1",
        tree: "b".repeat(40),
      },
      files: [
        {
          path: "n",
          previousPath: null,
          change: "modified",
          owner: { kind: "unknown", reason: "sharedWriter" },
        },
      ],
      patch: "complete",
      next: null,
    }).success,
  ).toBe(true);
  expect(PROTOCOL_FEATURES).toContain("directoryDiff");
  expect(
    v.safeParse(CommandReceiptSchema, {
      kind: "accepted",
      commandId: "subscribe",
      result: { kind: "subscriptionOpened", subscriptionId: "status", streamId: 1 },
    }).success,
  ).toBe(true);
  const target = {
    threadId: "t",
    roundId: "r",
    attemptId: "a",
    worktreeId: null,
    nativeSessionId: "s",
    nativeRootTurnId: "root",
    boundary: "before",
  };
  expect(
    v.safeParse(SignedRequestSchema, {
      ...signed,
      method: "checkpoint.rollbackDialogue",
      payload: target,
    }).success,
  ).toBe(true);
  expect(
    v.safeParse(SignedRequestSchema, {
      ...signed,
      method: "checkpoint.restoreFiles",
      payload: target,
    }).success,
  ).toBe(false);
  expect(
    v.safeParse(RollbackProgressSchema, {
      commandId: "op",
      target,
      dialogue: { kind: "pending", execution: 1 },
      files: { kind: "running", execution: 1 },
    }).success,
  ).toBe(false);
});
test("desktop channels and parent-thread tools have bounded targets", () => {
  expect(
    v.safeParse(DESKTOP_IPC.connectRoute.input, {
      environmentId: "e",
      routeId: "r",
      command: "arbitrary",
    }).success,
  ).toBe(false);
  expect(v.safeParse(DESKTOP_IPC.openExternalLink.input, { url: "file:///outside" }).success).toBe(
    false,
  );
  expect(EXECUTOR_TOOL_METHODS.launchChildren.target).toBe("thread");
  expect(EXECUTOR_TOOL_METHODS.listBranches.method).toBe("git.listBranches");
  expect(REQUEST_METHODS.createBranch.permission).toBe("workspace.change");
  expect(REQUEST_METHODS.checkoutBranch.permission).toBe("workspace.change");
  expect(REQUEST_METHODS.pullFastForward.permission).toBe("workspace.change");
  expect(REQUEST_METHODS.listBranches.permission).toBe("thread.view");
  expect(REQUEST_METHODS.startThread.target).toBe("project");
  const page = {
    environmentId: "env",
    databaseGeneration: "db",
    visibilityGeneration: "v",
    scope: { kind: "list", projectId: "p" },
    shapeVersion: 1,
    through: "2",
  };
  expect(
    v.safeParse(EarlierSettledPageSchema, {
      through: page,
      threads: [],
      counts: { active: 2, pinned: 1, settled: 4, archived: 0, snoozed: 0 },
      next: null,
    }).success,
  ).toBe(true);
  for (const result of [{ kind: "empty" }, { kind: "failed", reason: "unavailable" }])
    expect(v.safeParse(AppNoteReadSchema, { threadId: "t", deliveryId: "d", result }).success).toBe(
      true,
    );
  expect(
    v.safeParse(AppNoteReadSchema, {
      threadId: "t",
      deliveryId: "d",
      result: { kind: "present", notes: [] },
    }).success,
  ).toBe(false);
});

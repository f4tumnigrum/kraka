import { expect, test } from "bun:test";
import * as v from "valibot";
import { AttemptIdSchema, ExecutorPrincipalSchema, REQUEST_METHODS } from "@kraka/protocol";
import { permitsChildLaunch, type ParentToolScope } from "./tool-scope";

test("launching children checks the current parent attempt and each destination checkout", () => {
  const principal = v.parse(ExecutorPrincipalSchema, {
    kind: "executor",
    id: "worker",
    threadId: "parent",
    attemptId: "try",
    executorInstanceId: "inst",
  });
  const request = v.parse(REQUEST_METHODS.launchChildren.schema, {
    kind: "signedRequest",
    method: "thread.launchChildren",
    protocolVersion: { major: 1, minor: 0 },
    environmentId: "env",
    connectionId: "c",
    challengeId: "ch",
    challenge: "A".repeat(43),
    signature: "B".repeat(86),
    commandId: "batch",
    sequence: 2,
    signer: { kind: "executor", principalId: "worker", keyId: "k" },
    payload: {
      threadId: "parent",
      mode: "delegate",
      items: [
        { childCommandId: "child", projectId: "p", instruction: "review", checkout: "isolated" },
      ],
    },
  });
  const project = request.payload.items[0].projectId;
  const scope: ParentToolScope = {
    environmentId: request.environmentId,
    threadId: principal.threadId,
    instanceId: principal.executorInstanceId,
    attemptId: principal.attemptId,
    principalId: principal.id,
    projects: new Map([[project, new Set(["isolated"])]]),
  };
  const explicit = v.parse(REQUEST_METHODS.launchChildren.schema, {
    ...request,
    payload: {
      ...request.payload,
      items: [{ ...request.payload.items[0], requestedMode: "open" }],
    },
  });
  expect(permitsChildLaunch({ ...scope, childModeCeiling: () => "ask" }, principal, explicit)).toBe(
    false,
  );
  expect(
    permitsChildLaunch({ ...scope, childModeCeiling: () => "open" }, principal, explicit),
  ).toBe(true);
  expect(permitsChildLaunch(scope, principal, request)).toBe(true);
  expect(permitsChildLaunch({ ...scope, projects: new Map() }, principal, request)).toBe(false);
  expect(
    permitsChildLaunch(
      { ...scope, attemptId: v.parse(AttemptIdSchema, "other") },
      principal,
      request,
    ),
  ).toBe(false);
  expect(
    permitsChildLaunch(scope, principal, {
      ...request,
      payload: { ...request.payload, items: [request.payload.items[0], request.payload.items[0]] },
    }),
  ).toBe(false);
});

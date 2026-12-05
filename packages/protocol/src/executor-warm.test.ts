import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  EXECUTOR_WARM_MINOR,
  ExecutorWarmedSchema,
  ExecutorWarmRequestSchema,
} from "./executor-warm";
import { REQUEST_METHODS, SignedRequestSchema } from "./requests/request-methods";
import { CommandReceiptSchema, RequestResultSchema } from "./requests/request-results";
import { protocolSchemas } from "./schemas";
import { THREAD_MODE_MINOR } from "./thread-mode";

const request = {
  projectId: "project",
  instanceId: "claude",
  model: { id: "claude-haiku-4-5", options: { effort: "low" } },
  mode: "ask",
} as const;

test("executor.warm is the next minor, needs thread.send and names its project", () => {
  expect(EXECUTOR_WARM_MINOR).toBe(THREAD_MODE_MINOR + 1);
  const method = REQUEST_METHODS.warmExecutor;
  expect(method.method).toBe("executor.warm");
  expect(method.permission).toBe("thread.send");
  expect(method.additionalPermissions ?? []).toEqual([]);
  expect(method.target).toBe("project");
  expect(Object.keys(protocolSchemas)).toEqual(
    expect.arrayContaining(["ExecutorWarmRequest", "ExecutorWarmed", "executor.warm"]),
  );
  const signed = SignedRequestSchema.options.find(
    (option) => option.entries.method.literal === "executor.warm",
  );
  expect(signed).toBeDefined();
});

test("a warm request names the project, the instance, the model or null, and a known mode", () => {
  expect<unknown>(v.parse(ExecutorWarmRequestSchema, request)).toEqual(request);
  const unnamed = { ...request, model: null };
  expect<unknown>(v.parse(ExecutorWarmRequestSchema, unnamed)).toEqual(unnamed);
  for (const mode of ["ask", "edits", "open"] as const)
    expect(v.safeParse(ExecutorWarmRequestSchema, { ...request, mode }).success).toBe(true);
  expect(v.safeParse(ExecutorWarmRequestSchema, { ...request, mode: "bypass" }).success).toBe(
    false,
  );
  const { model: _, ...modelless } = request;
  expect(v.safeParse(ExecutorWarmRequestSchema, modelless).success).toBe(false);
  expect(v.safeParse(ExecutorWarmRequestSchema, { ...request, extra: true }).success).toBe(false);
});

test("the answer is a bare acknowledgement and the refusals are the usual ones", () => {
  const result = { kind: "executorWarmed" } as const;
  expect<unknown>(v.parse(ExecutorWarmedSchema, result)).toEqual(result);
  expect<unknown>(v.parse(RequestResultSchema, result)).toEqual(result);
  expect(v.safeParse(ExecutorWarmedSchema, { ...result, started: true }).success).toBe(false);
  for (const failure of [
    { kind: "notFound" },
    { kind: "unsupported" },
    { kind: "executorDisabled", instanceId: "claude" },
  ] as const) {
    const receipt = { kind: "rejected", commandId: "command", failure } as const;
    expect<unknown>(v.parse(CommandReceiptSchema, receipt)).toEqual(receipt);
  }
});

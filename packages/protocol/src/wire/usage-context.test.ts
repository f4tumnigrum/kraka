import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  AccountQuotaSnapshotSchema,
  ThreadContextSchema,
  USAGE_CONTEXT_MINOR,
  USAGE_HISTORY_LIMITS,
  UsageReadSchema,
  quotaSnapshotForProtocol,
  usageReadForProtocol,
} from "../account-usage";
import { ContextOperationSchema, contextOperationForProtocol } from "../context-operations";
import { REQUEST_METHODS, SignedRequestSchema } from "../requests/request-methods";
import { CommandReceiptSchema } from "../requests/request-results";
import { ExecutorRefreshedSchema, executorRefreshedForProtocol } from "../executor-instance";
import { objectChangeForProtocol, sendsObjectChange } from "./sync";
import { ControlMessageSchema, ObjectChangeSchema } from "./transport";

const older = USAGE_CONTEXT_MINOR - 1;

test("from minor 10 a thread subscription carries how full the context window is", () => {
  expect(USAGE_CONTEXT_MINOR).toBe(10);
  const context = v.parse(ThreadContextSchema, {
    threadId: "thread",
    instanceId: "claude",
    model: "claude-sonnet-4-6",
    usedTokens: 48_200,
    windowTokens: 200_000,
    windowSource: "reported",
    autoCompactAt: null,
    observedAt: 10,
    version: "3",
  });
  const change = v.parse(ObjectChangeSchema, { kind: "thread.context", context });
  expect(sendsObjectChange(change, USAGE_CONTEXT_MINOR)).toBe(true);
  expect(sendsObjectChange(change, older)).toBe(false);
  expect(objectChangeForProtocol(change, USAGE_CONTEXT_MINOR)).toBe(change);
  expect(v.safeParse(ThreadContextSchema, { ...context, usedTokens: null }).success).toBe(true);
  expect(v.safeParse(ThreadContextSchema, { ...context, windowSource: "guessed" }).success).toBe(
    false,
  );
  expect(v.safeParse(ThreadContextSchema, { ...context, usedTokens: -1 }).success).toBe(false);
}, 5000);

test("a finished compact states its sizes only to peers from minor 10", () => {
  const plain = v.parse(ContextOperationSchema, {
    action: "compact",
    threadId: "thread",
    deliveryId: "delivery",
    version: "2",
    state: {
      kind: "completed",
      acceptedAt: 1,
      completedAt: 2,
      summary: "Earlier work.",
      firstKeptEntryId: null,
    },
  });
  const sized = v.parse(ContextOperationSchema, {
    ...plain,
    state: { ...plain.state, beforeTokens: 9600, afterTokens: 3850 },
  });
  expect(contextOperationForProtocol(sized, USAGE_CONTEXT_MINOR)).toBe(sized);
  expect(contextOperationForProtocol(sized, older)).toEqual(plain);
  expect(contextOperationForProtocol(plain, older)).toBe(plain);
  const change = v.parse(ObjectChangeSchema, { kind: "context.operation", operation: sized });
  expect(objectChangeForProtocol(change, USAGE_CONTEXT_MINOR)).toBe(change);
  expect(objectChangeForProtocol(change, older)).toEqual({
    kind: "context.operation",
    operation: plain,
  });
  const unsized = v.parse(ObjectChangeSchema, { kind: "context.operation", operation: plain });
  expect(objectChangeForProtocol(unsized, 0)).toBe(unsized);
  const cleared = v.parse(ContextOperationSchema, {
    action: "clear",
    threadId: "thread",
    deliveryId: "clear",
    version: "2",
    state: { kind: "completed", acceptedAt: 1, completedAt: 2, nativeSessionId: "next" },
  });
  expect(contextOperationForProtocol(cleared, 0)).toBe(cleared);
  expect(
    v.safeParse(ContextOperationSchema, {
      ...cleared,
      state: { ...cleared.state, afterTokens: 1 },
    }).success,
  ).toBe(false);
}, 5000);

test("usage reads, quota snapshots and model catalogs keep their minor 10 fields from older peers", () => {
  const bucket = {
    instanceId: "pi",
    threadId: "thread",
    nativeSessionId: "session",
    sourceId: "step-1",
    scope: { kind: "step", roundId: "round", stepId: "step-1" },
    model: "provider/model",
    observedAt: 5,
    counters: {
      uncachedInput: 10,
      cacheRead: null,
      cacheWrite: null,
      output: 4,
      reasoning: null,
      total: 14,
    },
    amount: 0.5,
    currency: "USD",
    priceSource: "providerEstimated",
    priceVersion: null,
    unpricedRecords: 0,
  };
  const legacy = v.parse(UsageReadSchema, {
    kind: "threadUsage",
    threadId: "thread",
    buckets: [bucket],
    limits: [],
  });
  const current = v.parse(UsageReadSchema, {
    ...legacy,
    version: 4,
    rounds: [
      {
        roundId: "round",
        basis: "steps",
        records: 1,
        counters: bucket.counters,
        amount: 0.5,
        currency: "USD",
        incomplete: true,
      },
    ],
  });
  expect(usageReadForProtocol(current, USAGE_CONTEXT_MINOR)).toBe(current);
  expect(usageReadForProtocol(current, older)).toEqual(legacy);
  expect(usageReadForProtocol(legacy, older)).toBe(legacy);

  const window = {
    id: "weekly",
    kind: "weekly",
    unit: "percent",
    durationMinutes: 10080,
    used: 25,
    remaining: 75,
    resetAt: 900,
    observedAt: 100,
    stale: false,
  };
  const known = v.parse(AccountQuotaSnapshotSchema, {
    source: { instanceId: "opencode", credentialVersion: null, account: "a", endpoint: "e" },
    version: 1,
    lastSuccessAt: 100,
    lastAttemptAt: 100,
    outcome: "success",
    state: { kind: "fresh" },
    windows: [window],
  });
  const detailed = v.parse(AccountQuotaSnapshotSchema, {
    ...known,
    windows: [{ ...window, label: "Sonnet", usedAmount: 50, limitAmount: 200 }],
    planType: "plus",
    credits: { hasCredits: true, unlimited: false, balance: "12.50" },
  });
  expect(quotaSnapshotForProtocol(detailed, USAGE_CONTEXT_MINOR)).toBe(detailed);
  expect(quotaSnapshotForProtocol(detailed, older)).toEqual(known);
  expect(quotaSnapshotForProtocol(known, older)).toBe(known);
  expect(
    v.safeParse(AccountQuotaSnapshotSchema, { ...known, planType: null, credits: null }).success,
  ).toBe(true);

  const model = { id: "m", slug: "m", displayName: "M", isDefault: true, options: {} };
  const refreshed = v.parse(ExecutorRefreshedSchema, {
    kind: "executorRefreshed",
    instanceId: "pi",
    configurationVersion: "1",
    snapshot: null,
    readiness: Object.fromEntries(
      ["configured", "installed", "authenticated", "model", "operation"].map((layer) => [
        layer,
        { state: "yes", verifiedAt: 1 },
      ]),
    ),
    models: { checkedAt: 1, models: [model] },
    binaryVersion: null,
    variables: [],
    compatibilityAdvisory: null,
    versionAdvisory: null,
  });
  const windowed = v.parse(ExecutorRefreshedSchema, {
    ...refreshed,
    models: { checkedAt: 1, models: [{ ...model, contextWindowTokens: 200_000 }] },
  });
  expect(executorRefreshedForProtocol(windowed, USAGE_CONTEXT_MINOR)).toBe(windowed);
  expect(executorRefreshedForProtocol(windowed, older)).toEqual(refreshed);
  expect(executorRefreshedForProtocol(refreshed, older)).toBe(refreshed);
  expect(executorRefreshedForProtocol({ ...refreshed, models: null }, older).models).toBeNull();
}, 5000);

test("a usage change notice names the thread and the counter a usage read carries", () => {
  const notice = { kind: "thread.usageChanged", threadId: "thread", version: 4 };
  expect(JSON.stringify(v.parse(ControlMessageSchema, notice))).toBe(JSON.stringify(notice));
  expect(v.safeParse(ControlMessageSchema, { ...notice, buckets: [] }).success).toBe(false);
  expect(v.safeParse(ControlMessageSchema, { ...notice, version: -1 }).success).toBe(false);
}, 5000);

test("a person reads usage across threads for a bounded window, and a wider one is refused by name", () => {
  expect(REQUEST_METHODS.readUsageHistory).toMatchObject({
    method: "usage.readHistory",
    permission: "thread.view",
    target: "environment",
  });
  expect(USAGE_HISTORY_LIMITS).toEqual({ hour: 48, day: 92 });
  const request = {
    kind: "signedRequest",
    protocolVersion: { major: 1, minor: USAGE_CONTEXT_MINOR },
    environmentId: "environment",
    connectionId: "connection",
    challengeId: "challenge",
    challenge: "A".repeat(43),
    signer: { kind: "device", deviceId: "phone", keyId: "phone-key" },
    sequence: 1,
    commandId: "command",
    method: "usage.readHistory",
    payload: { from: 0, to: 86_400_000, grain: "day", timeZone: "Europe/Paris" },
    signature: "A".repeat(86),
  };
  expect(v.safeParse(SignedRequestSchema, request).success).toBe(true);
  for (const payload of [
    { ...request.payload, grain: "week" },
    { ...request.payload, timeZone: "" },
    { ...request.payload, from: -1 },
    { from: 0, to: 1, grain: "day" },
  ])
    expect(v.safeParse(SignedRequestSchema, { ...request, payload }).success).toBe(false);

  const cell = {
    start: 0,
    instanceId: "claude",
    model: "claude-sonnet-4-6",
    counters: {
      uncachedInput: 100,
      cacheRead: 40,
      cacheWrite: 10,
      output: 50,
      reasoning: 5,
      total: 200,
    },
    amount: 0.5,
    currency: "USD",
    amountByKind: { input: 0.1, cacheRead: 0.1, cacheWrite: 0.1, output: 0.2 },
    cacheSavings: 0.01,
    records: 2,
    unpricedRecords: 0,
    unpricedTokens: 0,
  };
  const result = {
    kind: "usageHistory",
    grain: "day",
    starts: [0],
    buckets: [
      cell,
      {
        ...cell,
        model: null,
        amount: null,
        currency: null,
        amountByKind: null,
        cacheSavings: null,
      },
    ],
    threads: [{ instanceId: "claude", count: 1 }],
    threadCount: 1,
    observedAt: 5,
  };
  const accepted = { kind: "accepted", commandId: "command", result };
  expect(v.safeParse(CommandReceiptSchema, accepted).success).toBe(true);
  expect(
    v.safeParse(CommandReceiptSchema, { ...accepted, result: { ...result, total: 1 } }).success,
  ).toBe(false);
  expect(
    v.safeParse(CommandReceiptSchema, {
      kind: "rejected",
      commandId: "command",
      failure: { kind: "usageWindowTooWide", grain: "hour", maxBuckets: 48 },
    }).success,
  ).toBe(true);
}, 5000);

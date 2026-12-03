import { expect, test } from "bun:test";
import type { SessionSnapshot } from "@kraka/client-runtime";
import { type MessageKey, Refusal, sentence } from "@kraka/interface-core";
import { type CommandReceipt, CommandReceiptSchema } from "@kraka/protocol";
import * as v from "valibot";
import {
  notConnected,
  receiptProblem,
  refusalOf,
  scopeProblem,
  sessionProblem,
} from "../src/platform/live/refusals";
import { sendable } from "./link-double";

const failed = (failure: Extract<SessionSnapshot, { phase: "failed" }>["failure"]) =>
  ({ generation: 1, phase: "failed", failure }) as const;

const rejected = (failure: unknown): CommandReceipt =>
  v.parse(CommandReceiptSchema, { kind: "rejected", commandId: "c", failure });

const target = { kind: "thread", threadId: "t" };

const sessions: readonly [SessionSnapshot, MessageKey | null][] = [
  [{ generation: 1, phase: "opening" }, null],
  [sendable(), null],
  [{ generation: 1, phase: "closed" }, "local.client.offline"],
  [{ generation: 1, phase: "unpaired", reason: "pairingRequired" }, "local.client.needs_pairing"],
  [{ generation: 1, phase: "unpaired", reason: "keyUnusable" }, "local.web.key_unusable"],
  [{ generation: 1, phase: "unpaired", reason: "keyMissing" }, "local.web.maybe_lost"],
  [failed({ stage: "preDial", reason: "identityConflict" }), "local.client.identity_changed"],
  [failed({ stage: "preDial", reason: "insecureContext" }), "local.web.insecure_context"],
  [failed({ stage: "credentials", reason: "storageUnavailable" }), "local.web.storage_unavailable"],
  [failed({ stage: "route", reason: "noResponse" }), "err.daemon.unresponsive"],
  [failed({ stage: "route", reason: "revoked" }), "err.auth.device_revoked"],
  [
    failed({
      stage: "route",
      reason: { kind: "authenticationRejected", reason: "keyExpired" },
    }),
    "err.auth.device_expired",
  ],
  [
    failed({
      stage: "route",
      reason: { kind: "wrongEnvironment", actualEnvironmentId: "other" as never },
    }),
    "local.client.env_changed",
  ],
  [
    failed({
      stage: "route",
      reason: "noResponse",
      diagnostic: {
        routeId: "r" as never,
        environmentId: "studio" as never,
        observedAt: 1,
        detail: {
          stage: "protocolVersion",
          reason: "unsupportedProtocolVersion",
          localVersion: { major: 1, minor: 10 },
          remoteVersion: { major: 2, minor: 0 },
        },
      },
    }),
    "local.client.client_too_old",
  ],
  [
    failed({
      stage: "route",
      diagnostic: {
        routeId: "r" as never,
        environmentId: "studio" as never,
        observedAt: 1,
        detail: {
          stage: "protocolVersion",
          reason: "unsupportedProtocolVersion",
          localVersion: { major: 2, minor: 0 },
          remoteVersion: { major: 1, minor: 10 },
        },
      },
    }),
    "local.client.daemon_too_old",
  ],
  [
    failed({
      stage: "route",
      reason: "noResponse",
      diagnostic: {
        routeId: "r" as never,
        environmentId: "studio" as never,
        observedAt: 1,
        detail: { stage: "environmentIdentity", reason: "pinnedKeyMismatch" },
      },
    }),
    "local.client.identity_changed",
  ],
  [failed({ stage: "handshake", reason: "expired" }), "err.pair.expired"],
  [failed({ stage: "handshake", reason: "notSelected" }), "local.client.pairing_refused"],
  [failed({ stage: "connection", reason: "signingFailed" }), "local.web.key_unusable"],
];

test("session states map to existing refusal sentences", () => {
  for (const [snapshot, key] of sessions) {
    expect(sessionProblem(snapshot)).toBe(key);
  }
});

const receipts: readonly [CommandReceipt, MessageKey | null][] = [
  [
    v.parse(CommandReceiptSchema, {
      kind: "accepted",
      commandId: "c",
      result: { kind: "actionAccepted" },
    }),
    null,
  ],
  [
    v.parse(CommandReceiptSchema, { kind: "programError", commandId: "c", code: "internalError" }),
    "err.generic.final",
  ],
  [
    rejected({ kind: "missingPermission", permission: "thread.send", target }),
    "local.client.tier_insufficient",
  ],
  [
    rejected({
      kind: "permissionLimited",
      permission: "thread.send",
      target,
      requestedMode: "open",
      effectiveMode: "ask",
      limitedBy: { kind: "administrator", policyId: "policy" },
    }),
    "err.auth.restricted_constraint",
  ],
  [
    rejected({
      kind: "queueConflict",
      threadId: "t",
      roundId: "r",
      currentVersion: null,
      reason: "leftQueue",
    }),
    "err.turn.not_queued",
  ],
  [
    rejected({ kind: "gitRefused", operation: "pull", reason: "notFastForward" }),
    "err.git.notFastForward",
  ],
  [
    rejected({ kind: "workspaceRefused", operation: "read", reason: "notText" }),
    "err.tool.not_text",
  ],
  [rejected({ kind: "notFound" }), "local.client.scope_removed"],
  [rejected({ kind: "unsafeToRetry" }), "err.proto.cmd_outcome_unknown"],
  [
    rejected({
      kind: "modeLimited",
      threadId: "t",
      requestedMode: "open",
      allowedModes: ["ask", "edits"],
      limitedBy: "executor",
    }),
    "err.mode.executor",
  ],
];

test("command receipts map to existing refusal sentences", () => {
  for (const [receipt, key] of receipts) {
    expect(receiptProblem(receipt)).toBe(key);
    expect(refusalOf(receipt)?.key ?? null).toBe(key);
  }
});

test("subscription resets, ends and refusals map to existing refusal sentences", () => {
  expect(scopeProblem(null)).toBeNull();
  expect(scopeProblem({ kind: "reset", reason: "cursorExpired" })).toBe("err.sync.not_subscribed");
  expect(scopeProblem({ kind: "reset", reason: "authorizationChanged" })).toBe(
    "local.client.scope_denied",
  );
  expect(scopeProblem({ kind: "ended", reason: "clientClosed" })).toBeNull();
  expect(scopeProblem({ kind: "ended", reason: "authorizationRevoked" })).toBe(
    "local.client.scope_denied",
  );
  expect(scopeProblem({ kind: "refused", receipt: rejected({ kind: "notFound" }) })).toBe(
    "err.conv.not_found",
  );
  expect(
    scopeProblem({
      kind: "refused",
      receipt: rejected({ kind: "missingPermission", permission: "thread.view", target }),
    }),
  ).toBe("local.client.scope_denied");
});

test("every mapped key is an existing sentence that needs no arguments", async () => {
  const keys = [
    ...sessions.map(([, key]) => key),
    ...receipts.map(([, key]) => key),
    "err.sync.not_subscribed",
    "local.client.scope_denied",
    "err.conv.not_found",
  ];
  for (const key of keys) {
    if (key === null) continue;
    const text = sentence("en", key);
    expect(text).not.toBeNull();
    expect(text ?? "").not.toContain("{");
  }
  const refusal = await notConnected().catch((error: unknown) => error);
  expect(refusal).toBeInstanceOf(Refusal);
  expect(refusal instanceof Refusal && refusal.key).toBe("local.client.offline");
});

test("every key the mapping can return is a sentence without arguments", async () => {
  const source = await Bun.file(
    new URL("../src/platform/live/refusals.ts", import.meta.url),
  ).text();
  const keys = [...source.matchAll(/"((?:err|local|why)\.[a-zA-Z_./]+)"/g)].map(
    (match) => match[1],
  );
  const git = [
    "invalidRef",
    "branchExists",
    "branchUnavailable",
    "localChanges",
    "upstreamUnavailable",
    "notFastForward",
    "repositoryUnavailable",
    "observationFailed",
  ].map((reason) => `err.git.${reason}`);
  const modes = ["grant", "executor", "session", "delegation"].map((limit) => `err.mode.${limit}`);
  for (const key of [...keys, ...git, ...modes]) {
    const text = sentence("en", key ?? "");
    expect(text, key).not.toBeNull();
    expect(text ?? "", key).not.toContain("{");
  }
});

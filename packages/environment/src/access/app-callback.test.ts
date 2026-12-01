import { expect, test } from "bun:test";
import * as v from "valibot";
import { AppCallbackSchema, AppConfirmationSchema, AppNoteKeySchema } from "@kraka/protocol";
import { checkAppCallback, editAppNote } from "./app-callback";
const source = {
  environmentId: "env",
  threadId: "t",
  itemId: "original",
  instanceId: "inst",
  sessionId: "s",
  attemptId: "a",
  generation: 2,
  serviceId: "service",
};
test("only a live original app can dispatch the confirmed operation and payload", () => {
  const callback = v.parse(AppCallbackSchema, {
    source,
    action: { kind: "tool", name: "write", argumentsJson: "{}" },
  });
  const confirm = v.parse(AppConfirmationSchema, {
    source,
    commandId: "c",
    confirmedBy: "owner",
    payloadDigest: "a".repeat(64),
    issuedAt: 10,
    expiresAt: 50,
  });
  const runtime = {
    source: callback.source,
    tools: new Map([["write", { readOnly: false, permissions: ["workspace.change"] as const }]]),
    resources: new Set<string>(),
  };
  const run = (digest: string, now: number, grant = true) =>
    checkAppCallback(
      callback,
      runtime,
      confirm.commandId,
      digest,
      confirm.confirmedBy,
      grant ? new Set(["thread.view", "workspace.change"]) : new Set(["thread.view"]),
      now,
      confirm,
    );
  expect(run(confirm.payloadDigest, 20)).toBe("allowed");
  expect(run(confirm.payloadDigest, 20, false)).toBe("missingPermission");
  expect(run("b".repeat(64), 20)).toBe("confirmationRequired");
  expect(run(confirm.payloadDigest, 50)).toBe("confirmationRequired");
  expect(
    checkAppCallback(
      callback,
      { ...runtime, source: { ...runtime.source, generation: 3 } },
      confirm.commandId,
      confirm.payloadDigest,
      confirm.confirmedBy,
      new Set(["thread.view", "workspace.change"]),
      20,
      confirm,
    ),
  ).toBe("sessionStopped");
});
test("clearing an app note retains the version and a stale write cannot revive it", () => {
  const key = v.parse(AppNoteKeySchema, {
    targetThreadId: "t",
    source: { environmentId: "env", threadId: "t", itemId: "original" },
  });
  const first = editAppNote(key, null, null, "hello", 1);
  if (typeof first === "string") throw new Error(first);
  const cleared = editAppNote(key, first, first.version, "", 2);
  if (typeof cleared === "string") throw new Error(cleared);
  expect(cleared.text).toBeNull();
  expect(editAppNote(key, cleared, first.version, "late", 3)).toBe("conflict");
  expect(editAppNote(key, cleared, cleared.version, "€".repeat(5500), 3)).toBe("tooLarge");
});

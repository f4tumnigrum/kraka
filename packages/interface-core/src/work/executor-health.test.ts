import { expect, test } from "bun:test";
import {
  groupOf,
  plainDetail,
  readyReadiness,
  recheckDue,
  shownInMenu,
  signInSettled,
  signInStarting,
  stepView,
  waitingIds,
} from "./executor-health";

test("a sign-in from the app is offered only to the owner, others see the command", () => {
  const step = { kind: "signIn", command: "codex login", inProgram: null, fromApp: true } as const;
  expect(stepView(step, true)).toMatchObject({ action: "signIn", ownerOnly: false });
  expect(stepView(step, false)).toMatchObject({
    action: "copy",
    command: "codex login",
    ownerOnly: true,
  });
  expect(stepView({ ...step, fromApp: false }, true)).toMatchObject({ action: "copy" });
});

test("each next step maps to one action", () => {
  expect(stepView({ kind: "install", command: "npm i -g x", url: null }, true).action).toBe("copy");
  expect(stepView({ kind: "install", command: null, url: "https://x" }, true).action).toBe("check");
  expect(stepView({ kind: "update", command: "brew upgrade x", version: "2" }, true).action).toBe(
    "copy",
  );
  expect(stepView({ kind: "enable" }, true).action).toBe("enable");
  expect(stepView({ kind: "enable" }, false).action).toBe("check");
  expect(stepView(null, true).action).toBe("check");
});

test("re-checks wait a minute and only run while something is not ready", () => {
  expect(recheckDue({ lastAt: null }, 0, 0)).toBe(false);
  expect(recheckDue({ lastAt: null }, 0, 1)).toBe(true);
  expect(recheckDue({ lastAt: 1_000 }, 30_000, 1)).toBe(false);
  expect(recheckDue({ lastAt: 1_000 }, 61_000, 2)).toBe(true);
});

test("tools the person never had are not listed as missing", () => {
  expect(shownInMenu({ ...readyReadiness, state: "missing", wasReady: false })).toBe(false);
  expect(shownInMenu({ ...readyReadiness, state: "missing", wasReady: true })).toBe(true);
  expect(shownInMenu({ ...readyReadiness, state: "disabled" })).toBe(false);
  expect(
    waitingIds([
      { id: "a", readiness: readyReadiness },
      { id: "b", readiness: { ...readyReadiness, state: "updateNeeded" } },
      { id: "c", readiness: { ...readyReadiness, state: "missing", wasReady: false } },
    ]),
  ).toEqual(["b"]);
});

test("a sign-in settles when it ends one way or another", () => {
  expect(signInSettled(signInStarting)).toBe(false);
  expect(signInSettled({ ...signInStarting, phase: "open" })).toBe(false);
  for (const phase of ["done", "failed", "cancelled", "expired"] as const)
    expect(signInSettled({ ...signInStarting, phase })).toBe(true);
});

test("an executor is listed by what the reader can do about it", () => {
  const found = { detail: plainDetail };
  const of = (state: Parameters<typeof groupOf>[0]["readiness"]["state"], wasReady = true) =>
    groupOf({ ...found, readiness: { ...readyReadiness, state, wasReady } });
  expect([of("ready"), of("unknown"), of("disabled")]).toEqual([
    "installed",
    "installed",
    "installed",
  ]);
  expect([of("signedOut"), of("updateNeeded"), of("failing"), of("missing")]).toEqual([
    "attention",
    "attention",
    "attention",
    "attention",
  ]);
  expect(of("missing", false)).toBe("absent");
  expect(
    groupOf({
      detail: { source: "added" },
      readiness: { ...readyReadiness, state: "missing", wasReady: false },
    }),
  ).toBe("attention");
});

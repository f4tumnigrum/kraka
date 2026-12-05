import { expect, test } from "bun:test";
import { resolve } from "node:path";
import type { ExecutorListing } from "@kraka/protocol";
import { changePayload, nextStepLine, readinessReport, registerPayload } from "./executor-client";

test("executor add sends the family and the person's choices and leaves the defaults to the environment", () => {
  expect(registerPayload("codex", {})).toEqual({
    family: "codex",
    executable: null,
    configurationRoot: null,
    displayName: null,
    ceiling: null,
  });
  expect(
    registerPayload("claude-code", {
      name: "Work Claude",
      executable: "bin/claude",
      configRoot: "conf",
      ceiling: "open",
    }),
  ).toEqual({
    family: "claude-code",
    executable: resolve("bin/claude"),
    configurationRoot: resolve("conf"),
    displayName: "Work Claude",
    ceiling: "open",
  });
  expect(() => registerPayload("gemini", {})).toThrow("Unknown executor family gemini");
  expect(() => registerPayload("codex", { ceiling: "all" })).toThrow(
    "Expected --ceiling ask, edits or open",
  );
}, 10_000);

test("executor add takes a separate account, launch arguments and ACP agents, and executor set changes only what is named", () => {
  expect(registerPayload("codex", { ownAccount: true, args: ["--profile", "work"] })).toEqual({
    family: "codex",
    executable: null,
    configurationRoot: null,
    displayName: null,
    ceiling: null,
    ownAccount: true,
    args: ["--profile", "work"],
  });
  expect(registerPayload("acp", { agent: "gemini" })).toMatchObject({
    family: "acp",
    executable: null,
    agentId: "gemini",
  });
  expect(registerPayload("acp", { executable: "bin/agent", args: ["--acp"] })).toMatchObject({
    executable: resolve("bin/agent"),
    args: ["--acp"],
  });
  expect(() => registerPayload("codex", { agent: "gemini" })).toThrow("--agent names an ACP agent");
  expect(() => registerPayload("codex", { ownAccount: true, configRoot: "conf" })).toThrow(
    "Expected either --config-root or --own-account",
  );
  const entry = { instanceId: "codex", configurationVersion: "3" } as unknown as ExecutorListing;
  expect<unknown>(
    changePayload(entry, { name: "Work", ceiling: "open", mode: "edits", model: "gpt" }),
  ).toEqual({
    instanceId: "codex",
    expectedVersion: "3",
    displayName: "Work",
    ceiling: "open",
    mode: "edits",
    defaultModel: { id: "gpt", options: {} },
  });
  expect(changePayload(entry, { model: "none" })).toMatchObject({ defaultModel: null });
  expect(() => changePayload(entry, {})).toThrow("Expected at least one of");
  expect(() => changePayload(entry, { mode: "all" })).toThrow("Expected --mode ask, edits or open");
}, 10_000);

test("each next step reads as the command a person runs", () => {
  expect(nextStepLine({ kind: "none" })).toBeNull();
  expect(nextStepLine({ kind: "signIn", command: "claude", inProgram: "/login" })).toBe(
    "sign in: run `claude` in a terminal and type /login, then run kraka executor recheck",
  );
  expect(
    nextStepLine({
      kind: "signInHere",
      interactions: ["browser"],
      command: "codex login",
      inProgram: null,
    }),
  ).toBe(
    "sign in from the app, or run `codex login` in a terminal, then run kraka executor recheck",
  );
  expect(nextStepLine({ kind: "install", command: "npm install -g @openai/codex" })).toBe(
    "install it: run `npm install -g @openai/codex` in a terminal",
  );
  expect(nextStepLine({ kind: "update", command: null, minimum: "0.156.0" })).toBe(
    "update it to 0.156.0 or newer",
  );
}, 10_000);

test("the readiness report names the step a person must take", () => {
  const layer = (state: "yes" | "no" | "unknown") => ({ state, verifiedAt: 1 });
  const base = {
    kind: "executorRefreshed" as const,
    instanceId: "claude-code",
    configurationVersion: "1",
    snapshot: null,
    readiness: {
      configured: layer("yes"),
      installed: layer("yes"),
      authenticated: layer("no"),
      model: layer("unknown"),
      operation: layer("unknown"),
    },
    models: null,
    binaryVersion: "2.1.0",
    variables: [],
    compatibilityAdvisory: null,
    versionAdvisory: null,
  };
  const listing = (nextStep: NonNullable<ExecutorListing["setup"]>["nextStep"]) =>
    ({ setup: { nextStep, versionAdvice: null } }) as never;
  const signedOut = readinessReport(
    base as never,
    listing({ kind: "signIn", command: "claude", inProgram: "/login" }),
  );
  expect(signedOut.ready).toBe(false);
  expect(signedOut.lines).toContain(
    "not ready: sign in: run `claude` in a terminal and type /login, then run kraka executor recheck",
  );
  const ready = readinessReport({
    ...base,
    readiness: {
      ...base.readiness,
      authenticated: layer("yes"),
      model: layer("yes"),
      operation: layer("yes"),
    },
    models: {
      checkedAt: 1,
      models: [
        { id: "gpt-5.4", slug: "gpt-5.4", displayName: "GPT", isDefault: true, options: {} },
      ],
    },
  } as never);
  expect(ready).toEqual({
    ready: true,
    lines: [
      "instance claude-code (version 1)",
      "program: 2.1.0",
      "models: gpt-5.4 (default)",
      "signed in: yes",
      "ready",
    ],
  });
  const external = readinessReport({
    ...base,
    authenticationReason: "Claude signs in through an external provider that it does not report",
    readiness: {
      ...base.readiness,
      authenticated: layer("unknown"),
      model: layer("yes"),
      operation: layer("yes"),
    },
  } as never);
  expect(external.ready).toBe(true);
  expect(external.lines).toContain(
    "sign-in not reported (Claude signs in through an external provider that it does not report); conversations can start and will fail if the program is not signed in",
  );
  const inconclusive = readinessReport({
    ...base,
    readiness: { ...base.readiness, authenticated: layer("unknown") },
  } as never);
  expect(inconclusive.ready).toBe(false);
}, 10_000);

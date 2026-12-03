import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executorRegistration, readinessReport } from "./executor-client";

const dir = mkdtempSync(join(tmpdir(), "kraka-executor-cli-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }), 10_000);
const bin = join(dir, "bin");
const home = join(dir, "home");
mkdirSync(bin, { recursive: true });
mkdirSync(join(home, ".local", "bin"), { recursive: true });
function stub(path: string) {
  writeFileSync(path, "#!/bin/sh\nexit 0\n");
  chmodSync(path, 0o755);
  return path;
}
const codex = stub(join(bin, "codex"));
const claude = stub(join(home, ".local", "bin", "claude"));
writeFileSync(join(bin, "not-runnable"), "");

test("a codex instance uses the program on PATH, the default configuration and no credential", () => {
  expect(executorRegistration("codex", {}, [], { PATH: bin }, home)).toEqual({
    family: "codex",
    instanceId: "codex",
    displayName: "Codex",
    enabled: true,
    driver: {
      executable: codex,
      endpoint: null,
      configurationRoot: null,
      historyRoot: null,
      variables: {},
    },
    credential: null,
    model: null,
    permission: { ceiling: "edits", selected: "ask" },
  } as never);
}, 10_000);

test("claude falls back to its native install location, and a taken id gets a number", () => {
  const registration = executorRegistration(
    "claude-code",
    { name: "Work Claude", ceiling: "open" },
    ["claude-code", "claude-code-2"],
    { PATH: bin },
    home,
  );
  expect(String(registration.instanceId)).toBe("claude-code-3");
  expect(registration.displayName).toBe("Work Claude");
  expect(registration.driver.executable).toBe(claude);
  expect(registration.permission).toEqual({ ceiling: "open", selected: "ask" });
}, 10_000);

test("the configuration root comes from --config-root, then the program's own variable", () => {
  expect(
    executorRegistration("codex", {}, [], { PATH: bin, CODEX_HOME: "/x/codex-home" }, home).driver
      .configurationRoot,
  ).toBe("/x/codex-home");
  expect(
    executorRegistration(
      "claude-code",
      { configRoot: "/y/claude" },
      [],
      { PATH: bin, CLAUDE_CONFIG_DIR: "/x/claude" },
      home,
    ).driver.configurationRoot,
  ).toBe("/y/claude");
}, 10_000);

test("a missing program, a bad --executable, an unknown family and a bad ceiling are refused", () => {
  expect(() => executorRegistration("codex", {}, [], { PATH: join(dir, "none") }, home)).toThrow(
    "codex was not found on PATH. Install Codex or pass --executable PATH.",
  );
  expect(() =>
    executorRegistration("claude-code", {}, [], { PATH: "" }, join(dir, "empty-home")),
  ).toThrow("claude was not found on PATH or in");
  expect(() =>
    executorRegistration("codex", { executable: join(bin, "not-runnable") }, [], {}, home),
  ).toThrow("No runnable Codex program at");
  expect(() => executorRegistration("gemini", {}, [], { PATH: bin }, home)).toThrow(
    "Unknown executor family gemini",
  );
  expect(() => executorRegistration("codex", { ceiling: "all" }, [], { PATH: bin }, home)).toThrow(
    "Expected --ceiling ask, edits or open",
  );
  expect(executorRegistration("codex", { executable: codex }, [], {}, home).driver.executable).toBe(
    codex,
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
  const signedOut = readinessReport("claude-code", base as never);
  expect(signedOut.ready).toBe(false);
  expect(signedOut.lines).toContain(
    "not ready: not signed in; run `claude` in a terminal and sign in with /login, then run kraka executor list",
  );
  const missing = readinessReport("codex", {
    ...base,
    readiness: { ...base.readiness, installed: layer("no") },
  } as never);
  expect(missing.lines).toContain("not ready: the program could not be started; install Codex");
  const ready = readinessReport("codex", {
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
  const external = readinessReport("claude-code", {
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
  const inconclusive = readinessReport("codex", {
    ...base,
    readiness: { ...base.readiness, authenticated: layer("unknown") },
  } as never);
  expect(inconclusive.ready).toBe(false);
}, 10_000);

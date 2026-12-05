import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import type { ExecutorFamily, ExecutorRegistration } from "@kraka/environment";
import { StoredRegistrationSchema } from "@kraka/protocol";
import * as registered from "../executor-families/registry";
import {
  buildRegistration,
  discoverySteps,
  dismissalKey,
  hostFacts,
  hostPathOf,
  programPathOf,
  type HostFacts,
} from "./program-discovery";

const dir = mkdtempSync(join(tmpdir(), "kraka-discovery-"));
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
const wrapper = stub(join(bin, "reclaude"));
const pi = stub(join(bin, "pi"));
const claude = stub(join(home, ".local", "bin", "claude"));
writeFileSync(join(bin, "not-runnable"), "");
const facts = (variables: Record<string, string> = {}, path = bin): HostFacts => ({
  home,
  path,
  variables,
});
const families = [registered.claudeCode, registered.codex, registered.pi];
const withSetup = (family: ExecutorFamily) => {
  if (!family.setup) throw Error("Missing setup");
  return { ...family, setup: family.setup };
};
const stored = (reg: object, version = "1"): ExecutorRegistration =>
  v.parse(StoredRegistrationSchema, { ...reg, version });
const choice = { executable: null, configurationRoot: null, displayName: null, ceiling: null };

test("a codex instance uses the program on PATH, the program's own configuration and no credential", () => {
  expect(buildRegistration(withSetup(registered.codex), choice, [], facts())).toEqual({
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

test("claude falls back to its native install location, a taken id gets a number and choices win", () => {
  const registration = buildRegistration(
    withSetup(registered.claudeCode),
    { ...choice, displayName: "Work Claude", ceiling: "open" },
    ["claude-code", "claude-code-2"],
    facts(),
  );
  expect(String(registration?.instanceId)).toBe("claude-code-3");
  expect(registration?.displayName).toBe("Work Claude");
  expect(registration?.driver.executable).toBe(claude);
  expect(registration?.permission).toEqual({ ceiling: "open", selected: "ask" });
}, 10_000);

test("the configuration root comes from the request, then the daemon's own variable", () => {
  const codexFamily = withSetup(registered.codex);
  expect(
    buildRegistration(codexFamily, choice, [], facts({ CODEX_HOME: "/x/codex-home" }))?.driver
      .configurationRoot,
  ).toBe("/x/codex-home");
  expect(
    buildRegistration(
      withSetup(registered.claudeCode),
      { ...choice, configurationRoot: "/y/claude" },
      [],
      facts({ CLAUDE_CONFIG_DIR: "/x/claude" }),
    )?.driver.configurationRoot,
  ).toBe("/y/claude");
  expect(
    buildRegistration(
      codexFamily,
      { ...choice, executable: join(bin, "not-runnable") },
      [],
      facts(),
    ),
  ).toBeNull();
  expect(buildRegistration(codexFamily, choice, [], facts({}, join(dir, "none")))).toBeNull();
}, 10_000);

test("pi gets absolute configuration and history roots", () => {
  const registration = buildRegistration(withSetup(registered.pi), choice, [], facts());
  expect(registration?.driver).toMatchObject({
    executable: pi,
    configurationRoot: join(home, ".pi", "agent"),
    historyRoot: join(home, ".pi", "agent", "sessions"),
  });
  expect(
    buildRegistration(
      withSetup(registered.pi),
      choice,
      [],
      facts({ PI_CODING_AGENT_DIR: "/p/agent", PI_CODING_AGENT_SESSION_DIR: "/p/sessions" }),
    )?.driver,
  ).toMatchObject({ configurationRoot: "/p/agent", historyRoot: "/p/sessions" });
}, 10_000);

test("discovery registers each program it finds once, skips covered and dismissed ones and repairs a moved one", () => {
  const steps = discoverySteps(
    families,
    [],
    facts(),
    () => false,
    () => "discovered",
  );
  expect(
    steps.map((s) => (s.kind === "register" ? String(s.registration.instanceId) : s.kind)),
  ).toEqual(["claude-code", "codex", "pi"]);
  const existing = steps.flatMap((s) => (s.kind === "register" ? [stored(s.registration)] : []));
  expect(
    discoverySteps(
      families,
      existing,
      facts(),
      () => false,
      () => "discovered",
    ),
  ).toEqual([]);
  const dismissed = new Set([dismissalKey("codex", join(home, ".codex"))]);
  expect(
    discoverySteps(
      families,
      [],
      facts(),
      (key) => dismissed.has(key),
      () => "configured",
    ).map((s) => s.kind === "register" && s.registration.family),
  ).toEqual(["claude-code", "pi"]);
  const otherRoot = discoverySteps(
    families,
    existing,
    facts({ CODEX_HOME: join(dir, "work-codex") }),
    () => false,
    () => "configured",
  );
  expect(otherRoot.map((s) => s.kind === "register" && String(s.registration.instanceId))).toEqual([
    "codex-2",
  ]);
  const codexReg = existing.find((reg) => reg.family === "codex");
  if (!codexReg) throw Error("Missing codex");
  const moved = { ...codexReg, driver: { ...codexReg.driver, executable: join(dir, "gone") } };
  const others = existing.filter((reg) => reg.family !== "codex");
  expect(
    discoverySteps(
      families,
      [...others, moved],
      facts(),
      () => false,
      () => "discovered",
    ),
  ).toEqual([{ kind: "repair", current: moved, executable: codex }]);
  expect(
    discoverySteps(
      families,
      [...others, moved],
      facts(),
      () => false,
      () => "configured",
    ),
  ).toEqual([]);
}, 10_000);

test("host facts add the remembered login-shell PATH to the daemon's own", () => {
  const state = join(dir, "state");
  mkdirSync(state, { recursive: true });
  writeFileSync(
    join(state, "host-path.json"),
    JSON.stringify({ entries: ["/remembered/bin", "relative"], captured: true }),
  );
  const found = hostFacts(state, { PATH: "/usr/bin" });
  expect(found.path.split(":")).toEqual(["/usr/bin", "/remembered/bin"]);
  expect(hostFacts(join(dir, "missing"), { PATH: "/usr/bin" }).path).toBe("/usr/bin");
}, 10_000);

test("a program may be a command on the host PATH and a path may start with the host's ~", () => {
  expect(programPathOf("reclaude", facts())).toBe(wrapper);
  expect(programPathOf("missing-program", facts())).toBeNull();
  expect(programPathOf("~/.local/bin/claude", facts())).toBe(claude);
  expect(programPathOf(wrapper, facts())).toBe(wrapper);
  expect(hostPathOf("~", home)).toBe(home);
  expect(hostPathOf("~/.reclaude", home)).toBe(join(home, ".reclaude"));
  const registration = buildRegistration(
    withSetup(registered.claudeCode),
    { ...choice, executable: "reclaude", configurationRoot: "~/.reclaude" },
    [],
    facts(),
  );
  expect(registration?.driver.executable).toBe(wrapper);
  expect(registration?.driver.configurationRoot).toBe(join(home, ".reclaude"));
}, 10_000);

import { accessSync, constants, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import * as v from "valibot";
import type { ExecutorFamily, ExecutorRegistration, ExecutorSetup } from "@kraka/environment";
import {
  ExecutorInstanceIdSchema,
  RegistrationInputSchema,
  type AdapterFamily,
  type PermissionMode,
} from "@kraka/protocol";

export type HostFacts = {
  home: string;
  path: string;
  variables: Readonly<Record<string, string | undefined>>;
};
export type ProgramChoice = {
  executable: string | null;
  configurationRoot: string | null;
  displayName: string | null;
  ceiling: PermissionMode | null;
};
type Registration = v.InferOutput<typeof RegistrationInputSchema>;

export function hostFacts(stateDirectory: string | null, variables = process.env): HostFacts {
  const entries = (variables.PATH ?? "").split(delimiter).filter((entry) => isAbsolute(entry));
  if (stateDirectory !== null)
    try {
      const remembered: unknown = JSON.parse(
        readFileSync(join(stateDirectory, "host-path.json"), "utf8"),
      );
      const parsed = v.safeParse(v.object({ entries: v.array(v.string()) }), remembered);
      if (parsed.success)
        for (const entry of parsed.output.entries) if (isAbsolute(entry)) entries.push(entry);
    } catch {}
  return { home: homedir(), path: [...new Set(entries)].join(delimiter), variables };
}

export function hostPathOf(value: string, home: string) {
  if (value === "~") return home;
  return /^~[\\/]/.test(value) ? join(home, value.slice(2)) : resolve(value);
}

export function programPathOf(value: string, facts: HostFacts) {
  if (/^(?!\.+$)[A-Za-z0-9._+-]+$/.test(value)) {
    const found = Bun.which(value, { PATH: facts.path });
    return found !== null && isAbsolute(found) ? found : null;
  }
  return hostPathOf(value, facts.home);
}

export function runnable(path: string) {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function real(path: string) {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

export function locateProgram(setup: ExecutorSetup, facts: HostFacts) {
  const onPath = Bun.which(setup.command, { PATH: facts.path });
  if (onPath && isAbsolute(onPath) && runnable(onPath)) return onPath;
  return setup.installLocations(facts.home).find(runnable) ?? null;
}

function named(setup: ExecutorSetup, facts: HostFacts) {
  const value = facts.variables[setup.configurationRoot.variable];
  return value && isAbsolute(value) ? resolve(value) : null;
}

export function effectiveRoot(setup: ExecutorSetup, stored: string | null, home: string) {
  return resolve(stored ?? setup.configurationRoot.fallback(home));
}

export function dismissalKey(family: AdapterFamily, root: string) {
  return JSON.stringify([family, root]);
}

export function sameProgram(
  setup: ExecutorSetup,
  reg: Pick<ExecutorRegistration, "family" | "driver">,
  family: AdapterFamily,
  root: string,
  home: string,
) {
  return (
    reg.family === family &&
    reg.driver.endpoint === null &&
    effectiveRoot(setup, reg.driver.configurationRoot, home) === root
  );
}

export function sameExecutable(a: string | null, b: string) {
  return a !== null && real(a) === real(b);
}

export function buildRegistration(
  family: ExecutorFamily & { setup: ExecutorSetup },
  choice: ProgramChoice,
  taken: readonly string[],
  facts: HostFacts,
): Registration | null {
  const { setup } = family;
  const executable =
    choice.executable === null
      ? locateProgram(setup, facts)
      : programPathOf(choice.executable, facts);
  if (executable === null || !runnable(executable)) return null;
  const givenRoot =
    choice.configurationRoot === null
      ? named(setup, facts)
      : hostPathOf(choice.configurationRoot, facts.home);
  const root = effectiveRoot(setup, givenRoot, facts.home);
  const configurationRoot =
    setup.configurationRoot.stored === "always" ? root : givenRoot === null ? null : root;
  const historyVariable = setup.historyRoot?.variable;
  const namedHistory = historyVariable ? facts.variables[historyVariable] : undefined;
  const historyRoot = setup.historyRoot
    ? namedHistory && isAbsolute(namedHistory)
      ? resolve(namedHistory)
      : setup.historyRoot.fallback(root)
    : null;
  let instanceId: string = family.family;
  for (let n = 2; taken.includes(instanceId); n++) instanceId = `${family.family}-${n}`;
  const registration = v.parse(RegistrationInputSchema, {
    family: family.family,
    instanceId: v.parse(ExecutorInstanceIdSchema, instanceId),
    displayName: choice.displayName ?? setup.label,
    enabled: true,
    driver: {
      executable,
      endpoint: null,
      configurationRoot,
      historyRoot,
      variables: {},
    },
    credential: null,
    model: null,
    permission: { ceiling: choice.ceiling ?? "edits", selected: "ask" },
  });
  return family.supports(registration) ? registration : null;
}

export type DiscoveryStep =
  | { kind: "register"; registration: Registration; key: string }
  | { kind: "repair"; current: ExecutorRegistration; executable: string };

export function discoverySteps(
  families: readonly ExecutorFamily[],
  existing: readonly ExecutorRegistration[],
  facts: HostFacts,
  dismissed: (key: string) => boolean,
  origin: (reg: ExecutorRegistration) => "discovered" | "configured",
): DiscoveryStep[] {
  const steps: DiscoveryStep[] = [];
  const taken = existing.map((reg) => reg.instanceId as string);
  for (const family of families) {
    const setup = family.setup;
    if (!setup) continue;
    const executable = locateProgram(setup, facts);
    if (executable === null) continue;
    const root = effectiveRoot(setup, named(setup, facts), facts.home);
    const key = dismissalKey(family.family, root);
    if (dismissed(key)) continue;
    const covering = existing.filter((reg) =>
      sameProgram(setup, reg, family.family, root, facts.home),
    );
    if (covering.length) {
      const stale = covering.find(
        (reg) =>
          origin(reg) === "discovered" &&
          !(reg.driver.executable !== null && runnable(reg.driver.executable)) &&
          !sameExecutable(reg.driver.executable, executable),
      );
      if (stale && covering.every((reg) => !sameExecutable(reg.driver.executable, executable)))
        steps.push({ kind: "repair", current: stale, executable });
      continue;
    }
    const registration = buildRegistration(
      { ...family, setup },
      { executable, configurationRoot: null, displayName: null, ceiling: null },
      taken,
      facts,
    );
    if (!registration) continue;
    taken.push(registration.instanceId);
    steps.push({ kind: "register", registration, key });
  }
  return steps;
}

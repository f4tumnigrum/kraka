import { basename, isAbsolute, join } from "node:path";
import * as v from "valibot";
import { acpAgentProfiles, acpFamily, type AcpAgentProfile } from "@kraka/adapter-acp";
import type { ExecutorFamily, ExecutorRegistration, FamilyProbe } from "@kraka/environment";
import {
  ExecutorInstanceIdSchema,
  InstancePermissionSchema,
  StoredRegistrationSchema,
  type CommandReceipt,
  type ExecutorSettings,
  type ObjectVersion,
  type PermissionMode,
  type PrincipalId,
  type SignedRequest,
} from "@kraka/protocol";
import {
  effectiveRoot,
  hostPathOf,
  locateProgram,
  programPathOf,
  runnable,
  type HostFacts,
} from "./program-discovery";

export type ChangePayload = Extract<SignedRequest, { method: "executor.change" }>["payload"];
type Failure = Extract<CommandReceipt, { kind: "rejected" }>["failure"];
type Refused = Extract<Failure, { kind: "executorRefused" }>;
type Variable = ExecutorRegistration["driver"]["variables"][string];
type Binding = Extract<Variable, { kind: "secret" }>["binding"];
type Catalog = NonNullable<FamilyProbe["models"]>;

export const agentFamily = acpFamily.family;

const modes: readonly PermissionMode[] = ["ask", "edits", "open"];
const sampleEndpoint = "http://127.0.0.1:4096";

export function refused(reason: Refused["reason"], name: string | null = null): Refused {
  return { kind: "executorRefused", reason, name };
}

export function reservedNames(families: Iterable<ExecutorFamily>) {
  const names = new Set(["__proto__", "prototype", "constructor"]);
  for (const family of families) {
    const setup = family.setup;
    if (!setup) continue;
    names.add(setup.configurationRoot.variable);
    if (setup.historyRoot?.variable) names.add(setup.historyRoot.variable);
  }
  return (name: string) => names.has(name) || /^KRAKA_/i.test(name);
}

export function takesEndpoint(family: ExecutorFamily | undefined, reg: ExecutorRegistration) {
  if (!family) return false;
  const { args: _, ...driver } = reg.driver;
  return family.supports({
    ...reg,
    driver: { ...driver, executable: null, endpoint: sampleEndpoint },
  });
}

export function ownAccountPossible(family: ExecutorFamily) {
  const setup = family.setup;
  if (!setup) return false;
  return family.supports({
    family: family.family,
    instanceId: v.parse(ExecutorInstanceIdSchema, family.family),
    displayName: setup.label,
    enabled: true,
    driver: {
      executable: join("/", "bin", setup.command),
      endpoint: null,
      configurationRoot: "/home",
      historyRoot: setup.historyRoot ? setup.historyRoot.fallback("/home") : null,
      variables: {},
    },
    credential: null,
    model: null,
    permission: { ceiling: "edits", selected: "ask" },
  });
}

export function allocatedHome(stateDirectory: string, instanceId: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(instanceId)) throw Error("Unexpected instance id");
  return join(stateDirectory, "executors", instanceId, "home");
}

export function profileOf(reg: Pick<ExecutorRegistration, "family" | "driver">) {
  if (reg.family !== agentFamily || !reg.driver.executable) return null;
  const name = basename(reg.driver.executable).replace(/\.(exe|cmd)$/i, "");
  const args = reg.driver.args ?? [];
  return (
    acpAgentProfiles.find((profile) =>
      profile.launches.some(
        (launch) =>
          launch.executable === name &&
          (!args.length || Bun.deepEquals([...launch.args], [...args])),
      ),
    ) ?? null
  );
}

export function resolveAgent(profile: AcpAgentProfile, facts: Pick<HostFacts, "path">) {
  for (const launch of profile.launches) {
    const found = Bun.which(launch.executable, { PATH: facts.path });
    if (found && isAbsolute(found) && runnable(found))
      return { executable: found, args: [...launch.args] };
  }
  return null;
}

function detectProgram(family: ExecutorFamily, reg: ExecutorRegistration, facts: HostFacts) {
  if (family.setup) return locateProgram(family.setup, facts);
  const profile = profileOf(reg);
  if (profile) return resolveAgent(profile, facts)?.executable ?? null;
  const executable = reg.driver.executable;
  if (!executable) return null;
  const found = Bun.which(basename(executable), { PATH: facts.path });
  return found && isAbsolute(found) && runnable(found) ? found : null;
}

export function clampedPermission(ceiling: PermissionMode, mode: PermissionMode) {
  const selected = modes.indexOf(mode) <= modes.indexOf(ceiling) ? mode : ceiling;
  return v.parse(InstancePermissionSchema, { ceiling, selected });
}

export function catalogAllows(catalog: Catalog, model: NonNullable<ChangePayload["defaultModel"]>) {
  const known = catalog.models.find((listed) => listed.id === model.id);
  if (!known) return false;
  return Object.entries(model.options).every(([key, value]) => {
    const option = known.options[key];
    if (!option) return false;
    return option.kind === "enum"
      ? typeof value === "string" && option.values.includes(value)
      : typeof value === option.kind;
  });
}

export function recordedChange(payload: ChangePayload) {
  if (payload.variables === undefined) return payload;
  return {
    ...payload,
    variables: payload.variables.map((variable) =>
      variable.kind === "secret"
        ? { kind: variable.kind, name: variable.name, set: variable.value !== null }
        : variable,
    ),
  };
}

function normalized(reg: ExecutorRegistration) {
  const { version: _, hiddenModels, driver, ...rest } = reg;
  const { args, ...plain } = driver;
  return { ...rest, driver: { ...plain, args: args ?? [] }, hiddenModels: hiddenModels ?? [] };
}

export type ChangeContext = {
  family: ExecutorFamily;
  facts: HostFacts;
  actor: PrincipalId;
  version: ObjectVersion;
  catalog: Catalog | null;
  reserved: (name: string) => boolean;
};

export type ChangeOutcome =
  | { kind: "refused"; failure: Failure }
  | {
      kind: "changed";
      next: ExecutorRegistration;
      secrets: readonly (readonly [Binding, string])[];
      restarts: boolean;
      same: boolean;
    };

export function applyChange(
  reg: ExecutorRegistration,
  payload: ChangePayload,
  c: ChangeContext,
): ChangeOutcome {
  const refuse = (reason: Refused["reason"], name: string | null = null): ChangeOutcome => ({
    kind: "refused",
    failure: refused(reason, name),
  });
  const unsupported: ChangeOutcome = { kind: "refused", failure: { kind: "unsupported" } };
  const setup = c.family.setup;
  const { args: givenArgs, ...base } = reg.driver;
  let args = givenArgs ?? [];
  const driver: Omit<ExecutorRegistration["driver"], "args"> = { ...base };
  if (payload.endpoint !== undefined) {
    if (payload.endpoint !== null && !takesEndpoint(c.family, reg)) return refuse("noEndpoint");
    driver.endpoint = payload.endpoint;
    if (payload.endpoint !== null) {
      driver.executable = null;
      args = [];
    }
  }
  if (payload.args !== undefined) args = [...payload.args];
  if (
    payload.executable !== undefined ||
    (payload.endpoint === null && driver.executable === null)
  ) {
    const wanted = payload.executable ?? null;
    if (wanted !== null) {
      const path = programPathOf(wanted, c.facts);
      if (path === null || !runnable(path)) return refuse("programNotFound", wanted);
      driver.executable = path;
    } else if (driver.endpoint === null) {
      const found = detectProgram(c.family, reg, c.facts);
      if (found === null) return refuse("programNotFound");
      driver.executable = found;
    } else driver.executable = null;
  }
  if (payload.configurationRoot !== undefined) {
    if (!setup) {
      if (payload.configurationRoot !== null) return unsupported;
    } else {
      const before = effectiveRoot(setup, reg.driver.configurationRoot, c.facts.home);
      const root = effectiveRoot(
        setup,
        payload.configurationRoot === null
          ? null
          : hostPathOf(payload.configurationRoot, c.facts.home),
        c.facts.home,
      );
      driver.configurationRoot =
        payload.configurationRoot === null && setup.configurationRoot.stored !== "always"
          ? null
          : root;
      if (setup.historyRoot && reg.driver.historyRoot === setup.historyRoot.fallback(before))
        driver.historyRoot = setup.historyRoot.fallback(root);
    }
  }
  const secrets: (readonly [Binding, string])[] = [];
  if (payload.variables !== undefined) {
    const entries: [string, Variable][] = [];
    for (const variable of payload.variables) {
      const { name } = variable;
      if (entries.some(([held]) => held === name)) return refuse("duplicateVariable", name);
      if (c.reserved(name)) return refuse("reservedVariable", name);
      if (variable.kind === "literal") {
        entries.push([name, { kind: "literal", value: variable.value }]);
        continue;
      }
      if (variable.value === null) {
        const held = Object.hasOwn(reg.driver.variables, name)
          ? reg.driver.variables[name]
          : undefined;
        if (held?.kind !== "secret") return refuse("missingSecret", name);
        entries.push([name, held]);
        continue;
      }
      const binding = {
        ownerId: c.actor,
        namespace: "executorVariable",
        key: name,
        version: c.version,
      };
      entries.push([name, { kind: "secret", binding }]);
      secrets.push([binding, variable.value]);
    }
    driver.variables = Object.fromEntries(entries);
  }
  const model = payload.defaultModel === undefined ? reg.model : payload.defaultModel;
  if (
    payload.defaultModel != null &&
    c.catalog?.models.length &&
    !catalogAllows(c.catalog, payload.defaultModel)
  )
    return refuse("unknownModel", payload.defaultModel.id);
  const permission = clampedPermission(
    payload.ceiling ?? reg.permission.ceiling,
    payload.mode ?? reg.permission.selected,
  );
  const hidden =
    payload.hiddenModels === undefined
      ? (reg.hiddenModels ?? [])
      : [...new Set(payload.hiddenModels)];
  const { hiddenModels: _, ...rest } = reg;
  const candidate = {
    ...rest,
    displayName: payload.displayName ?? reg.displayName,
    driver: { ...driver, ...(args.length ? { args } : {}) },
    model,
    permission,
    ...(hidden.length ? { hiddenModels: hidden } : {}),
    version: c.version,
  };
  const parsed = v.safeParse(StoredRegistrationSchema, candidate);
  if (!parsed.success || !c.family.supports(parsed.output)) return unsupported;
  const next = parsed.output;
  const before = normalized(reg);
  const after = normalized(next);
  return {
    kind: "changed",
    next,
    secrets,
    restarts: !Bun.deepEquals(before.driver, after.driver),
    same: !secrets.length && Bun.deepEquals(before, after),
  };
}

export function settingsOf(facts: {
  reg: ExecutorRegistration;
  family: ExecutorFamily | undefined;
  probe: Pick<FamilyProbe, "accountName"> | null;
  loginSupported: boolean | null;
  own: boolean;
  home: string;
  advisedVersion: string | null;
}): ExecutorSettings {
  const { reg, family } = facts;
  const setup = family?.setup;
  return {
    home: setup
      ? effectiveRoot(setup, reg.driver.configurationRoot, facts.home)
      : reg.driver.configurationRoot,
    launch: [...(reg.driver.args ?? [])],
    endpoint: reg.driver.endpoint,
    takesEndpoint: takesEndpoint(family, reg),
    variables: Object.entries(reg.driver.variables).map(([name, variable]) => ({
      name,
      kind: variable.kind,
      value: variable.kind === "literal" ? variable.value : null,
    })),
    defaultModel: reg.model,
    hiddenModels: [...(reg.hiddenModels ?? [])],
    signInWays: setup && facts.loginSupported !== false ? [...setup.loginInteractions] : [],
    advisedVersion: facts.advisedVersion,
    account: facts.own ? (facts.probe?.accountName ?? null) : null,
  };
}

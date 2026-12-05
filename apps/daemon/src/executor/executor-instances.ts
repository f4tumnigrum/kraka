import { mkdirSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { acpAgentProfiles } from "@kraka/adapter-acp";
import * as v from "valibot";
import type { InstanceEntry } from "./instance-entry";
import { LoginController, systemLoginClock, type LoginClock } from "./instance-login";
import * as registered from "../executor-families/registry";
import { setupView } from "./next-steps";
import {
  agentFamily,
  allocatedHome,
  applyChange,
  ownAccountPossible,
  profileOf,
  recordedChange,
  refused,
  reservedNames,
  resolveAgent,
  settingsOf,
} from "./executor-edits";
import {
  buildRegistration,
  discoverySteps,
  dismissalKey,
  effectiveRoot,
  hostFacts,
  locateProgram,
  programPathOf,
  runnable,
  sameExecutable,
  sameProgram,
  type HostFacts,
} from "./program-discovery";
import { FRESHNESS, fingerprint, probeReason, type Freshness } from "./readiness-freshness";
import { RecentFolders, type HistorySource } from "./recent-folders";
import type { ExecutorFamily, FamilyProbe } from "@kraka/environment";
import {
  installMethodOf,
  readProject,
  recordCommand,
  visibleRegistration,
  WriterExecutorRegistry,
  type CommandContext,
  type EnvironmentStore,
  type ExecutorRegistration,
  type SessionSetup,
  projectDirectory,
  threadDirectory,
} from "@kraka/environment";
import {
  InstancePermissionSchema,
  type PermissionMode,
  REQUEST_METHODS,
  PermissionModeSchema,
  ChildModelSchema,
  ExecutorInstanceIdSchema,
  ObjectVersionSchema,
  RegistrationInputSchema,
  type Thread,
  type ThreadId,
  type CommandReceipt,
  type ExecutorInstanceId,
  type ExecutorListing,
  type ExecutorRefreshed,
  type PrincipalId,
  type ProjectId,
  type SignedRequest,
} from "@kraka/protocol";
const entryKey = (id: ExecutorInstanceId, cwd: string) => JSON.stringify([id, cwd]);
const leaseMs = 60_000;
export function declaredSessionPolicy(declaration: FamilyProbe["declaration"]) {
  return {
    supportedModes: v.parse(v.array(PermissionModeSchema), declaration.permission.modes),
    enforcement: declaration.permission.enforcement,
  };
}
export function catalogWindowTokens(
  probe: Pick<FamilyProbe, "models" | "sessionTransition">,
  model: SessionSetup["model"],
) {
  return (
    probe.sessionTransition?.windowTokens?.(model) ??
    probe.models?.models.find((listed) => listed.id === model.id)?.contextWindowTokens ??
    null
  );
}
export class ExecutorInstances {
  readonly registry;
  private entries = new Map<string, InstanceEntry>();
  private latest = new Map<string, InstanceEntry>();
  private closed = false;
  private readonly cleanup = new Set<() => Promise<void>>();
  private readonly onClose = (cleanup: () => Promise<void>) => {
    this.cleanup.add(cleanup);
  };
  readonly active = new Set<Promise<unknown>>();
  private changes = 0;
  private readonly families;
  readonly login: LoginController;
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly freshness = new Map<ExecutorInstanceId, Freshness>();
  private readonly checking = new Set<ExecutorInstanceId>();
  private readonly probedAt = new Map<string, number>();
  private readonly leases = new Map<string, number>();
  private upkeep: ReturnType<typeof setTimeout> | null = null;
  private discovering: Promise<ExecutorInstanceId[]> | null = null;
  readonly folders = new RecentFolders();
  temporaryFolders: readonly string[] | null = null;
  discovery = false;
  home = homedir();
  constructor(
    private store: EnvironmentStore,
    families: readonly ExecutorFamily[] = Object.values(registered),
    readonly clock: LoginClock = systemLoginClock,
  ) {
    this.families = new Map(families.map((family) => [family.family, family]));
    this.registry = new WriterExecutorRegistry(store);
    this.login = new LoginController(store, this, clock);
    this.login.recover();
  }
  configure(
    ctx: CommandContext,
    payload: Extract<SignedRequest, { method: "executor.configure" }>["payload"],
  ) {
    const receipt = this.registry.configure(
      ctx,
      payload,
      (reg) => this.families.get(reg.family)?.supports(reg) ?? false,
    );
    if (receipt.kind === "accepted") {
      this.registry.markOrigin(payload.registration.instanceId, "configured");
      this.changes++;
      this.login.registrationChanged(payload.registration.instanceId);
    }
    return receipt;
  }
  revision() {
    return this.changes;
  }
  list(actor: PrincipalId, owner: PrincipalId): ExecutorListing[] {
    return this.registry.all().flatMap((stored) => {
      const reg = visibleRegistration(stored, actor) ?? visibleRegistration(stored, owner);
      if (!reg) return [];
      const entry = this.verified(reg.instanceId);
      const family = this.families.get(reg.family);
      const setup = setupView({
        enabled: reg.enabled,
        origin: this.registry.origin(reg.instanceId),
        executable: reg.driver.executable,
        present: this.present(reg),
        checking: this.checking.has(reg.instanceId),
        family: family?.setup,
        probe: entry?.probe ?? null,
        loginSupported: !!entry && entry.snapshot.matrix.startLogin.kind !== "unsupported",
        installMethod: this.installMethod(reg),
      });
      const advice = setup.versionAdvice;
      const settings = settingsOf({
        reg,
        family,
        probe: entry?.probe ?? null,
        loginSupported: entry ? entry.snapshot.matrix.startLogin.kind !== "unsupported" : null,
        own: !!visibleRegistration(stored, actor),
        home: this.home,
        advisedVersion: advice?.kind === "updateRecommended" ? advice.minimum : null,
      });
      return [
        {
          instanceId: reg.instanceId,
          family: reg.family,
          displayName: reg.displayName,
          enabled: reg.enabled,
          configurationVersion: reg.version,
          permission: reg.permission,
          snapshot: entry?.snapshot ?? null,
          readiness: entry ? { ...entry.probe.declaration.readiness } : null,
          setup: { ...setup, settings },
        },
      ];
    });
  }
  private installMethod(reg: ExecutorRegistration) {
    const executable = reg.driver.executable;
    if (executable === null) return null;
    const found = isAbsolute(executable)
      ? executable
      : Bun.which(executable, { PATH: process.env.PATH ?? "" });
    if (!found) return null;
    try {
      return installMethodOf(realpathSync.native(found), this.home);
    } catch {
      return null;
    }
  }
  private present(reg: ExecutorRegistration) {
    const executable = reg.driver.executable;
    if (executable === null) return null;
    return isAbsolute(executable)
      ? runnable(executable)
      : Bun.which(executable, { PATH: process.env.PATH ?? "" }) !== null;
  }
  private markers(reg: ExecutorRegistration) {
    const setup = this.families.get(reg.family)?.setup;
    const executable = reg.driver.executable;
    const program =
      executable === null
        ? []
        : [
            isAbsolute(executable)
              ? executable
              : (Bun.which(executable, { PATH: process.env.PATH ?? "" }) ?? executable),
          ];
    if (!setup) return program;
    const home = this.home;
    return [
      ...program,
      ...setup.markers(
        effectiveRoot(setup, reg.driver.configurationRoot, home),
        reg.driver.configurationRoot !== null,
        home,
      ),
    ];
  }
  busy(id: ExecutorInstanceId) {
    try {
      return !!this.store.db
        .query<{ one: number }, [string]>(
          "SELECT 1 AS one FROM list_attempts a JOIN round_executors e ON e.round=a.round WHERE a.terminal=0 AND e.instance=? LIMIT 1",
        )
        .get(id);
    } catch {
      return false;
    }
  }
  private usable(entry: InstanceEntry) {
    return Object.entries(entry.probe.declaration.readiness).every(
      ([key, layer]) =>
        layer.state === "yes" ||
        (!!entry.probe.canStartWithUnknownAccountAndModel &&
          (key === "authenticated" || key === "model") &&
          layer.state === "unknown"),
    );
  }
  private background(reg: ExecutorRegistration) {
    const id = reg.instanceId;
    if (this.closed || this.checking.has(id) || this.busy(id)) return false;
    this.checking.add(id);
    this.changes++;
    const before = this.freshness.get(id);
    const cwd = this.neutralDirectory();
    const work = this.probe(reg, () => cwd, cwd, undefined)
      .catch(() => null)
      .then((entry) => {
        if (
          !entry &&
          this.freshness.get(id) === before &&
          this.registry.current(id)?.version === reg.version
        )
          this.freshness.set(id, {
            version: reg.version,
            fingerprint: fingerprint(this.markers(reg)),
            probedAt: this.clock.now(),
            ready: false,
            failures: (before?.version === reg.version ? before.failures : 0) + 1,
          });
      })
      .finally(() => {
        this.checking.delete(id);
        this.changes++;
      });
    this.track(work);
    return true;
  }
  check(id: ExecutorInstanceId, asked: boolean) {
    const reg = this.registry.current(id);
    if (!reg?.enabled || this.closed) return false;
    const reason = probeReason(this.freshness.get(id), {
      version: reg.version,
      fingerprint: fingerprint(this.markers(reg)),
      at: this.clock.now(),
      asked,
    });
    return reason !== null && this.background(reg);
  }
  probing() {
    return [...this.checking].sort();
  }
  recheck(id: ExecutorInstanceId | null, visible: (reg: ExecutorRegistration) => boolean) {
    const targets = this.registry
      .all()
      .filter((reg) => (id === null || reg.instanceId === id) && visible(reg));
    if (id === null) void this.discoverPrograms().catch(() => []);
    let started = false;
    for (const reg of targets) if (this.check(reg.instanceId, true)) started = true;
    return {
      started,
      probing: this.probing().filter((probing) =>
        targets.some((reg) => reg.instanceId === probing),
      ),
    };
  }
  startUpkeep(delay = 1500) {
    if (!this.discovery || this.upkeep || this.closed) return;
    const tick = async () => {
      this.upkeep = null;
      if (this.closed) return;
      await this.discoverPrograms().catch(() => []);
      for (const reg of this.registry.all()) this.check(reg.instanceId, false);
      if (this.closed) return;
      this.upkeep = setTimeout(() => void this.track(tick()), FRESHNESS.tickMs);
      this.upkeep.unref();
    };
    this.upkeep = setTimeout(() => void this.track(tick()), delay);
    this.upkeep.unref();
  }
  discoverPrograms(facts: HostFacts = hostFacts(this.store.writer.stateDirectory)) {
    this.discovering ??= Promise.resolve()
      .then(() => {
        const added: ExecutorInstanceId[] = [];
        if (this.closed) return added;
        const steps = discoverySteps(
          [...this.families.values()],
          this.registry.all(),
          facts,
          (key) => this.registry.dismissed(key),
          (reg) => this.registry.origin(reg.instanceId),
        );
        for (const step of steps) {
          if (step.kind === "register") {
            const version = v.parse(ObjectVersionSchema, "1");
            const saved = this.store.db.transaction(() => {
              if (!this.registry.saveNow({ ...step.registration, version }, null)) return false;
              this.registry.markOrigin(step.registration.instanceId, "discovered");
              return true;
            })();
            if (!saved) continue;
            added.push(step.registration.instanceId);
          } else {
            const current = step.current;
            const version = v.parse(ObjectVersionSchema, String(BigInt(current.version) + 1n));
            if (
              !this.registry.saveNow(
                { ...current, driver: { ...current.driver, executable: step.executable }, version },
                current.version,
              )
            )
              continue;
            this.login.registrationChanged(current.instanceId);
            added.push(current.instanceId);
          }
          this.changes++;
        }
        for (const id of added) this.check(id, false);
        return added;
      })
      .finally(() => {
        this.discovering = null;
      });
    return this.track(this.discovering);
  }
  register(
    ctx: CommandContext,
    payload: Extract<SignedRequest, { method: "executor.register" }>["payload"],
    facts: HostFacts = hostFacts(this.store.writer.stateDirectory),
  ) {
    const target = { kind: "environment", environmentId: ctx.actor.environmentId } as const;
    let created: ExecutorInstanceId | null = null;
    let touched: ExecutorInstanceId | null = null;
    const receipt = recordCommand(
      ctx,
      REQUEST_METHODS.registerExecutor,
      payload,
      target,
      (): CommandReceipt | import("@kraka/protocol").RequestResult => {
        const reject = (kind: "notFound" | "unsupported") =>
          ({ kind: "rejected", commandId: ctx.commandId, failure: { kind } }) as const;
        const refuse = (failure: ReturnType<typeof refused>) =>
          ({ kind: "rejected", commandId: ctx.commandId, failure }) as const;
        const family = this.families.get(payload.family);
        if (!family) return reject("unsupported");
        const all = this.registry.all();
        const existingAnswer = (existing: ExecutorRegistration, executable: string) => {
          this.registry.markOrigin(existing.instanceId, "configured");
          touched = existing.instanceId;
          return {
            kind: "executorRegistered",
            instanceId: existing.instanceId,
            version: existing.version,
            created: false,
            executable: existing.driver.executable ?? executable,
            configurationRoot: existing.driver.configurationRoot,
          } as const;
        };
        const save = (registration: Omit<ExecutorRegistration, "version">, home: string | null) => {
          const executable = registration.driver.executable;
          if (!executable) return reject("notFound");
          const version = v.parse(ObjectVersionSchema, "1");
          if (!this.registry.saveNow({ ...registration, version }, null))
            return {
              kind: "rejected",
              commandId: ctx.commandId,
              failure: { kind: "idConflict" },
            } as const;
          if (home !== null) mkdirSync(home, { recursive: true, mode: 0o700 });
          this.registry.markOrigin(registration.instanceId, "configured");
          created = registration.instanceId;
          return {
            kind: "executorRegistered",
            instanceId: registration.instanceId,
            version,
            created: true,
            executable,
            configurationRoot: registration.driver.configurationRoot,
          } as const;
        };
        const setup = family.setup;
        if (!setup) {
          if (
            payload.family !== agentFamily ||
            payload.ownAccount ||
            payload.configurationRoot !== null
          )
            return reject("unsupported");
          let launch: { executable: string; args: string[] } | null = null;
          let name: string | null = null;
          if (payload.agentId !== undefined) {
            if (payload.executable !== null || payload.args !== undefined)
              return reject("unsupported");
            const profile = acpAgentProfiles.find((held) => held.id === payload.agentId);
            if (!profile) return refuse(refused("unknownAgent", payload.agentId));
            launch = resolveAgent(profile, facts);
            if (!launch) return refuse(refused("programNotFound", payload.agentId));
            name = profile.name;
          } else {
            if (payload.executable === null) return reject("unsupported");
            const executable = programPathOf(payload.executable, facts);
            if (executable === null || !runnable(executable))
              return refuse(refused("programNotFound", payload.executable));
            launch = { executable, args: [...(payload.args ?? [])] };
            name =
              profileOf({
                family: agentFamily,
                driver: {
                  ...launch,
                  endpoint: null,
                  configurationRoot: null,
                  historyRoot: null,
                  variables: {},
                },
              })?.name ?? basename(executable);
          }
          const found = launch;
          const existing = all.find(
            (reg) =>
              reg.family === agentFamily &&
              sameExecutable(reg.driver.executable, found.executable) &&
              Bun.deepEquals(reg.driver.args ?? [], found.args) &&
              visibleRegistration(reg, ctx.actor.id),
          );
          if (existing) return existingAnswer(existing, found.executable);
          let instanceId: string = agentFamily;
          const taken = all.map((reg) => reg.instanceId as string);
          for (let n = 2; taken.includes(instanceId); n++) instanceId = `${agentFamily}-${n}`;
          const registration = v.parse(RegistrationInputSchema, {
            family: agentFamily,
            instanceId,
            displayName: payload.displayName ?? name,
            enabled: true,
            driver: {
              executable: found.executable,
              ...(found.args.length ? { args: found.args } : {}),
              endpoint: null,
              configurationRoot: null,
              historyRoot: null,
              variables: {},
            },
            credential: null,
            model: null,
            permission: { ceiling: payload.ceiling ?? "edits", selected: "ask" },
          });
          if (!family.supports(registration)) return reject("unsupported");
          return save(registration, null);
        }
        if (
          payload.agentId !== undefined ||
          (payload.ownAccount && payload.configurationRoot !== null)
        )
          return reject("unsupported");
        const withArgs = (registration: ReturnType<typeof buildRegistration>) =>
          registration && payload.args?.length
            ? { ...registration, driver: { ...registration.driver, args: [...payload.args] } }
            : registration;
        let registration = withArgs(
          buildRegistration(
            { ...family, setup },
            payload,
            all.map((reg) => reg.instanceId),
            facts,
          ),
        );
        let home: string | null = null;
        if (registration && payload.ownAccount) {
          home = allocatedHome(this.store.writer.stateDirectory, registration.instanceId);
          registration = withArgs(
            buildRegistration(
              { ...family, setup },
              { ...payload, configurationRoot: home },
              all.map((reg) => reg.instanceId),
              facts,
            ),
          );
        }
        const executable = registration?.driver.executable;
        if (!registration || !executable) return reject("notFound");
        if (!family.supports(registration)) return reject("unsupported");
        const root = effectiveRoot(setup, registration.driver.configurationRoot, facts.home);
        this.registry.undismiss(dismissalKey(family.family, root));
        const existing = all.find(
          (reg) =>
            sameProgram(setup, reg, family.family, root, facts.home) &&
            sameExecutable(reg.driver.executable, executable) &&
            Bun.deepEquals(reg.driver.args ?? [], registration.driver.args ?? []) &&
            visibleRegistration(reg, ctx.actor.id),
        );
        if (existing) return existingAnswer(existing, executable);
        return save(registration, home);
      },
    );
    if (created !== null || touched !== null) this.changes++;
    if (created !== null) this.check(created, true);
    return receipt;
  }
  addable(facts: HostFacts = hostFacts(this.store.writer.stateDirectory)) {
    const all = this.registry.all();
    const families = [...this.families.values()].flatMap((family) => {
      const setup = family.setup;
      if (!setup) return [];
      const installed = locateProgram(setup, facts) !== null;
      return [
        {
          family: family.family,
          label: setup.label,
          installed,
          instances: all.filter((reg) => reg.family === family.family).length,
          ownAccount: ownAccountPossible(family),
          install: installed ? null : { command: setup.install },
        },
      ];
    });
    const agents = this.families.has(agentFamily)
      ? acpAgentProfiles.map((profile) => {
          const installed = resolveAgent(profile, facts) !== null;
          return {
            agentId: profile.id,
            name: profile.name,
            description: null,
            installed,
            instances: all.filter((reg) => profileOf(reg)?.id === profile.id).length,
            install: installed ? null : { command: null },
          };
        })
      : [];
    return { kind: "executorAddable" as const, families, agents };
  }
  change(
    ctx: CommandContext,
    payload: Extract<SignedRequest, { method: "executor.change" }>["payload"],
    facts: HostFacts = hostFacts(this.store.writer.stateDirectory),
  ) {
    const target = { kind: "environment", environmentId: ctx.actor.environmentId } as const;
    const { instanceId } = payload;
    let changed = false;
    const receipt = recordCommand(
      ctx,
      REQUEST_METHODS.changeExecutor,
      recordedChange(payload),
      target,
      (): CommandReceipt | import("@kraka/protocol").RequestResult => {
        const reject = (kind: "notFound" | "idConflict" | "unsupported") =>
          ({ kind: "rejected", commandId: ctx.commandId, failure: { kind } }) as const;
        const reg = visibleRegistration(this.registry.current(instanceId), ctx.actor.id);
        if (!reg) return reject("notFound");
        if (reg.version !== payload.expectedVersion) return reject("idConflict");
        const family = this.families.get(reg.family);
        if (!family) return reject("unsupported");
        const version = v.parse(ObjectVersionSchema, String(BigInt(reg.version) + 1n));
        const outcome = applyChange(reg, payload, {
          family,
          facts,
          actor: ctx.actor.id,
          version,
          catalog: this.latest.get(instanceId)?.probe.models ?? null,
          reserved: reservedNames(this.families.values()),
        });
        if (outcome.kind === "refused")
          return { kind: "rejected", commandId: ctx.commandId, failure: outcome.failure };
        if (outcome.same) return { kind: "executorConfigured", instanceId, version: reg.version };
        if (outcome.restarts && this.busy(instanceId))
          return {
            kind: "rejected",
            commandId: ctx.commandId,
            failure: refused("roundRunning"),
          };
        if (!this.registry.saveNow(outcome.next, reg.version)) return reject("idConflict");
        for (const [binding, value] of outcome.secrets)
          this.registry.storeSecret(instanceId, binding, value);
        this.registry.keepSecrets(outcome.next);
        if (outcome.restarts) this.registry.markOrigin(instanceId, "configured");
        changed = true;
        return { kind: "executorConfigured", instanceId, version };
      },
    );
    if (changed) {
      this.login.registrationChanged(instanceId);
      this.changes++;
      this.check(instanceId, true);
    }
    return receipt;
  }
  setEnabled(
    ctx: CommandContext,
    payload: Extract<SignedRequest, { method: "executor.setEnabled" }>["payload"],
  ) {
    const target = { kind: "environment", environmentId: ctx.actor.environmentId } as const;
    const { instanceId, enabled } = payload;
    let changed = false;
    const receipt = recordCommand(
      ctx,
      REQUEST_METHODS.setExecutorEnabled,
      payload,
      target,
      (): CommandReceipt | import("@kraka/protocol").RequestResult => {
        const reject = (kind: "notFound" | "idConflict") =>
          ({ kind: "rejected", commandId: ctx.commandId, failure: { kind } }) as const;
        const reg = visibleRegistration(this.registry.current(instanceId), ctx.actor.id);
        if (!reg) return reject("notFound");
        if (reg.version !== payload.expectedVersion) return reject("idConflict");
        if (reg.enabled === enabled)
          return { kind: "executorConfigured", instanceId, version: reg.version };
        const version = v.parse(ObjectVersionSchema, String(BigInt(reg.version) + 1n));
        if (!this.registry.saveNow({ ...reg, enabled, version }, reg.version))
          return reject("idConflict");
        changed = true;
        return { kind: "executorConfigured", instanceId, version };
      },
    );
    if (changed) {
      this.login.registrationChanged(instanceId);
      this.changes++;
      if (enabled) this.check(instanceId, true);
    }
    return receipt;
  }
  forget(
    ctx: CommandContext,
    payload: Extract<SignedRequest, { method: "executor.forget" }>["payload"],
  ) {
    const target = { kind: "environment", environmentId: ctx.actor.environmentId } as const;
    const { instanceId } = payload;
    let removed = false;
    const receipt = recordCommand(
      ctx,
      REQUEST_METHODS.forgetExecutor,
      payload,
      target,
      (): CommandReceipt | import("@kraka/protocol").RequestResult => {
        const reject = (kind: "notFound" | "idConflict" | "invalidState") =>
          ({ kind: "rejected", commandId: ctx.commandId, failure: { kind } }) as const;
        const reg = visibleRegistration(this.registry.current(instanceId), ctx.actor.id);
        if (!reg) return reject("notFound");
        if (reg.version !== payload.expectedVersion) return reject("idConflict");
        if (this.busy(instanceId) || this.checking.has(instanceId)) return reject("invalidState");
        const setup = this.families.get(reg.family)?.setup;
        if (setup && reg.driver.endpoint === null)
          this.registry.dismiss(
            dismissalKey(reg.family, effectiveRoot(setup, reg.driver.configurationRoot, this.home)),
            this.clock.now(),
          );
        if (!this.registry.forget(instanceId, reg.version)) return reject("idConflict");
        const home = allocatedHome(this.store.writer.stateDirectory, instanceId);
        if (reg.driver.configurationRoot === home)
          rmSync(join(home, ".."), { recursive: true, force: true });
        removed = true;
        return { kind: "executorForgotten", instanceId };
      },
    );
    if (removed) {
      for (const [key, entry] of this.entries)
        if (entry.reg.instanceId === instanceId) this.entries.delete(key);
      this.latest.delete(instanceId);
      this.freshness.delete(instanceId);
      this.login.registrationChanged(instanceId);
      this.changes++;
    }
    return receipt;
  }
  historySources(): HistorySource[] {
    const home = this.home;
    return this.registry.all().flatMap((reg) => {
      const setup = this.families.get(reg.family)?.setup;
      if (!setup?.history || reg.driver.endpoint !== null) return [];
      return [
        {
          family: reg.family,
          layout: setup.history.layout,
          directory: setup.history.directory(
            effectiveRoot(setup, reg.driver.configurationRoot, home),
            reg.driver.historyRoot,
          ),
        },
      ];
    });
  }
  verified(id: ExecutorInstanceId) {
    const entry = this.latest.get(id);
    return entry && entry.reg.version === this.registry.current(id)?.version ? entry : null;
  }
  forThread(threadId: ThreadId) {
    return this.store.db
      .query<{ instance: string; version: string; model: string }, [string]>(
        "SELECT e.instance,e.version,e.model FROM round_executors e JOIN rounds r ON r.id=e.round WHERE json_extract(r.data,'$.threadId')=? ORDER BY r.rowid DESC LIMIT 1",
      )
      .get(threadId);
  }
  async resolve(
    saved: NonNullable<ReturnType<ExecutorInstances["forThread"]>>,
    actor: PrincipalId,
    thread: Thread,
  ) {
    const id = v.parse(ExecutorInstanceIdSchema, saved.instance);
    const entry = await this.lookup(
      id,
      actor,
      thread.projectId,
      thread.worktreeId || thread.directory?.kind === "temporary"
        ? () => threadDirectory(this.store, thread)
        : undefined,
    );
    const choice = this.select(
      entry,
      v.parse(ChildModelSchema, JSON.parse(saved.model)),
      thread.requestedMode,
    );
    const child = this.store.db
      .query<{ mode: "ask" | "edits" | "open" }, [string]>(
        "SELECT json_extract(data,'$.effectiveMode') AS mode FROM delegated_children WHERE json_extract(data,'$.childThreadId')=? LIMIT 1",
      )
      .get(thread.id);
    if (!choice || !child) return choice;
    return {
      ...choice,
      sessionPermission: v.parse(InstancePermissionSchema, {
        ceiling: child.mode,
        selected: child.mode,
      }),
    };
  }
  async close() {
    this.closed = true;
    if (this.upkeep) clearTimeout(this.upkeep);
    this.login.close();
    while (this.active.size) await Promise.allSettled([...this.active]);
    await Promise.all([...this.cleanup].map((close) => close()));
    this.cleanup.clear();
  }
  current(id: ExecutorInstanceId, owner: PrincipalId, cwd: string) {
    const key = entryKey(id, cwd),
      entry = this.entries.get(key),
      reg = visibleRegistration(this.registry.current(id), owner);
    return entry &&
      reg?.version === entry.reg.version &&
      Math.max(entry.probe.retryAt, this.leases.get(key) ?? 0) > this.clock.now()
      ? entry
      : null;
  }
  async lookup(
    id: ExecutorInstanceId,
    actor: PrincipalId,
    projectId: ProjectId,
    directory = () => projectDirectory(this.store, projectId),
  ) {
    const cwd = directory(),
      reg = visibleRegistration(this.registry.current(id), actor);
    if (!cwd || !reg) return null;
    const cached = this.current(id, actor, cwd) ?? this.reuse(reg, cwd);
    if (cached) return cached;
    return this.serialize(reg, async () => {
      if (this.closed || directory() !== cwd || this.registry.current(id)?.version !== reg.version)
        return null;
      return (
        this.current(id, actor, cwd) ??
        this.reuse(reg, cwd) ??
        this.discover(reg, directory, cwd, actor)
      );
    });
  }
  private reuse(reg: ExecutorRegistration, cwd: string) {
    const now = this.clock.now();
    const age = (entry: InstanceEntry) =>
      now - (this.probedAt.get(entryKey(reg.instanceId, entry.cwd)) ?? Number.NEGATIVE_INFINITY);
    const [newest] = [...this.entries.values()]
      .filter(
        (entry) =>
          entry.reg.instanceId === reg.instanceId &&
          entry.reg.version === reg.version &&
          (entry.cwd === cwd || entry.probe.at !== undefined) &&
          this.usable(entry) &&
          age(entry) < FRESHNESS.readyMs,
      )
      .sort((a, b) => age(a) - age(b));
    const key = entryKey(reg.instanceId, cwd);
    if (!newest || newest.cwd === cwd) {
      if (newest) this.leases.set(key, now + leaseMs);
      return newest ?? null;
    }
    const probe = newest.probe.at?.(cwd);
    if (!probe) return null;
    const entry = { ...newest, cwd, probe };
    this.entries.set(key, entry);
    this.probedAt.set(key, now - age(newest));
    this.leases.set(key, now + leaseMs);
    return entry;
  }
  select(
    entry: InstanceEntry | null,
    selection: SessionSetup["model"] | undefined,
    requestedMode?: PermissionMode,
  ) {
    if (
      !entry ||
      !entry.probe.declaration.permission.modes.includes(entry.snapshot.permission.selected) ||
      Object.entries(entry.probe.declaration.readiness).some(
        ([key, l]) =>
          !(
            entry.probe.canStartWithUnknownAccountAndModel &&
            (key === "authenticated" || key === "model") &&
            l.state === "unknown"
          ) &&
          (l.state !== "yes" || l.verifiedAt === null),
      )
    )
      return null;
    const model = entry.probe.selectModel(selection ?? entry.reg.model);
    const permission = v.safeParse(InstancePermissionSchema, {
      ...entry.snapshot.permission,
      selected: requestedMode ?? entry.snapshot.permission.selected,
    });
    return model &&
      permission.success &&
      entry.probe.declaration.permission.modes.includes(permission.output.selected)
      ? { ...entry, model, permission: permission.output, sessionPermission: permission.output }
      : null;
  }
  track<T>(work: Promise<T>) {
    this.active.add(work);
    const done = () => this.active.delete(work);
    void work.then(done, done);
    return work;
  }
  serialize<T>(reg: ExecutorRegistration, run: () => Promise<T>) {
    const key = JSON.stringify([
      reg.family,
      reg.driver.configurationRoot ?? [reg.instanceId, reg.credential],
    ]);
    const prior = this.queues.get(key) ?? Promise.resolve();
    const work = prior.catch(() => {}).then(run);
    this.queues.set(key, work);
    const clear = () => {
      if (this.queues.get(key) === work) this.queues.delete(key);
    };
    void work.then(clear, clear);
    return this.track(work);
  }
  supports(
    reg: ExecutorRegistration,
    capability: "startLogin" | "checkAuthentication" | "listModels",
  ) {
    const entry = this.latest.get(reg.instanceId);
    return (
      entry?.reg.version === reg.version && entry.snapshot.matrix[capability].kind !== "unsupported"
    );
  }
  async failedAuthentication(
    reg: ExecutorRegistration,
    status: import("@kraka/environment").Readiness,
    reason: string,
  ) {
    const entry = this.latest.get(reg.instanceId);
    if (
      !entry ||
      entry.reg.version !== reg.version ||
      this.registry.current(reg.instanceId)?.version !== reg.version
    )
      return;
    const checkedAt = this.clock.now();
    const unknown = { state: "unknown", verifiedAt: null } as const;
    const declaration = {
      ...entry.probe.declaration,
      checkedAt,
      readiness: {
        ...entry.probe.declaration.readiness,
        authenticated: status,
        model: unknown,
        operation: unknown,
      },
    };
    const probe = {
      ...entry.probe,
      declaration,
      models: null,
      attemptedAt: checkedAt,
      authenticationReason: reason,
    };
    const snapshot = await this.registry.publish({
      family: reg.family,
      instanceId: reg.instanceId,
      configurationVersion: reg.version,
      credential: reg.credential,
      model: reg.model,
      workingDirectory: entry.cwd,
      binaryVersion: probe.binaryVersion,
      declaration,
    });
    if (!snapshot || this.latest.get(reg.instanceId) !== entry) return;
    for (const [key, other] of this.entries)
      if (other.reg.instanceId === reg.instanceId) this.entries.delete(key);
    this.remember({ ...entry, probe, snapshot });
  }
  private remember(entry: InstanceEntry) {
    const id = entry.reg.instanceId;
    this.entries.set(entryKey(id, entry.cwd), entry);
    this.probedAt.set(entryKey(id, entry.cwd), this.clock.now());
    this.leases.delete(entryKey(id, entry.cwd));
    this.latest.set(id, entry);
    const prior = this.freshness.get(id);
    const ready = this.usable(entry);
    this.freshness.set(id, {
      version: entry.reg.version,
      fingerprint: fingerprint(this.markers(entry.reg)),
      probedAt: this.clock.now(),
      ready,
      failures: ready ? 0 : (prior?.version === entry.reg.version ? prior.failures : 0) + 1,
    });
    this.changes++;
  }
  neutralDirectory() {
    const path = join(this.store.writer.stateDirectory, "executor-probe");
    mkdirSync(path, { recursive: true, mode: 0o700 });
    return realpathSync.native(path);
  }
  profileDirectory(reg: ExecutorRegistration) {
    return (
      this.latest.get(reg.instanceId)?.cwd ??
      reg.driver.configurationRoot ??
      this.store.writer.stateDirectory
    );
  }
  probe(
    reg: ExecutorRegistration,
    directory: () => string | null,
    cwd: string,
    actor: PrincipalId | undefined,
    authorize = () => true,
  ) {
    return this.serialize(reg, () => this.discover(reg, directory, cwd, actor, authorize));
  }
  async discover(
    reg: ExecutorRegistration,
    directory: () => string | null,
    cwd: string,
    actor: PrincipalId | undefined,
    authorize = () => true,
    expectedAccount?: string,
    verifiedCatalog?: ExecutorRefreshed["models"],
  ) {
    const valid = () =>
      !this.closed &&
      authorize() &&
      this.registry.current(reg.instanceId)?.version === reg.version &&
      directory() === cwd;
    if (!valid()) return null;
    const scope = {
      now: this.clock.now,
      authorize: valid,
      onClose: this.onClose,
      ...(expectedAccount !== undefined && { expectedAccount }),
      ...(verifiedCatalog !== undefined && { verifiedCatalog }),
    };
    const token = this.registry.begin(reg.instanceId, cwd);
    const prev = this.entries.get(entryKey(reg.instanceId, cwd));
    const family = this.families.get(reg.family);
    if (!family || !family.supports(reg)) return null;
    const probe =
      prev?.reg.version === reg.version
        ? await prev.probe.refresh(scope)
        : await family.probe(reg, cwd, this.registry.environment(reg), scope);
    if (probe.declaration.family !== reg.family) throw Error("Mismatched probe family");
    if (!valid() || !this.registry.isCurrent(reg.instanceId, token)) return null;
    const snapshot = await this.registry.publish({
      family: reg.family,
      instanceId: reg.instanceId,
      configurationVersion: reg.version,
      credential: reg.credential,
      workingDirectory: cwd,
      model: reg.model,
      binaryVersion: probe.binaryVersion,
      declaration: probe.declaration,
    });
    if (!snapshot || !this.registry.isCurrent(reg.instanceId, token)) return null;
    const entry = {
      reg,
      cwd,
      probe,
      snapshot,
      traits: family.traits,
    };
    for (const [key, other] of this.entries)
      if (
        other.reg.instanceId === reg.instanceId &&
        (other.reg.version !== reg.version ||
          this.clock.now() - (this.probedAt.get(key) ?? Number.NEGATIVE_INFINITY) >=
            FRESHNESS.readyMs)
      )
        this.entries.delete(key);
    this.remember(entry);
    return entry;
  }
  async refresh(
    ctx: CommandContext,
    payload: Extract<SignedRequest, { method: "executor.refresh" }>["payload"],
    owner = ctx.actor.id,
  ) {
    const { projectId, instanceId } = payload,
      { actor, commandId } = ctx;
    const target = projectId
      ? ({ kind: "project", projectId } as const)
      : ({ kind: "environment", environmentId: actor.environmentId } as const);
    const operation = REQUEST_METHODS.refreshExecutor;
    if (!actor.allows(operation.permission, target))
      return {
        kind: "rejected",
        commandId,
        failure: { kind: "missingPermission", permission: operation.permission, target },
      } as const;
    const reg =
      visibleRegistration(this.registry.current(instanceId), actor.id) ??
      visibleRegistration(this.registry.current(instanceId), owner);
    const located = projectId
      ? readProject(this.store.db, projectId)?.environmentId === actor.environmentId
      : actor.environmentId === this.store.writer.environmentId;
    const directory = projectId
      ? () => projectDirectory(this.store, projectId)
      : () => this.neutralDirectory();
    const cwd = located ? directory() : null;
    let entry = reg && cwd ? this.current(instanceId, owner, cwd) : null;
    const authorize = () => actor.allows(operation.permission, target);
    if (reg && cwd && payload.force)
      entry = await this.probe(reg, directory, cwd, owner, authorize);
    else if (reg && cwd && !entry) {
      const found = await this.serialize(
        reg,
        async () =>
          this.current(instanceId, owner, cwd) ??
          (authorize() ? this.discover(reg, directory, cwd, owner) : null),
      );
      entry = found && authorize() ? found : null;
    }
    return recordCommand(
      ctx,
      operation,
      payload,
      target,
      (): ExecutorRefreshed | CommandReceipt => {
        if (!entry || entry.reg.version !== this.registry.current(instanceId)?.version)
          return {
            kind: "rejected",
            commandId,
            failure: { kind: reg ? "invalidState" : "notFound" },
          };
        const { probe, snapshot } = entry;
        const registration = entry.reg;
        if (registration.enabled && projectId) this.registry.setDefault(projectId, instanceId);
        return {
          kind: "executorRefreshed",
          displayName: registration.displayName,
          enabled: registration.enabled,
          configurationVersion: registration.version,
          instanceId,
          snapshot,
          readiness: { ...probe.declaration.readiness },
          ...(entry.traits.sessionPolicy === "declared"
            ? { sessionPolicy: declaredSessionPolicy(probe.declaration) }
            : {}),
          ...(entry.traits.publishesPermissionChange
            ? { permissionChange: probe.declaration.permission.changeEffective }
            : {}),
          models: probe.models,
          authenticationReason: probe.authenticationReason ?? null,
          attemptedAt: probe.attemptedAt ?? probe.declaration.checkedAt,
          binaryVersion: probe.binaryVersion,
          variables: Object.entries(registration.driver.variables).map(([name, v]) => ({
            name,
            kind: v.kind,
          })),
          compatibilityAdvisory: probe.compatibilityAdvisory,
          versionAdvisory: probe.versionAdvisory,
        };
      },
    );
  }
}
export type ExecutorSelection = NonNullable<ReturnType<ExecutorInstances["select"]>>;

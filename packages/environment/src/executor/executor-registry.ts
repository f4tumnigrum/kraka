import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  canonicalJson,
  ExecutorInstanceSnapshotSchema,
  ObjectVersionSchema,
  StoredRegistrationSchema,
  REQUEST_METHODS,
  type CommandReceipt,
  type ExecutorInstanceId,
  type ObjectVersion,
  type PrincipalId,
  type SignedRequest,
} from "@kraka/protocol";
import type { ExecutorRegistration, ExecutorRegistry, InstanceProbe } from "./executor-records";
import type { CredentialBinding } from "./adapter-types";
import { executorHostEnvironment } from "./host-environment";
import { recordCommand, type CommandContext } from "../store/command-receipts";
import type { EnvironmentStore } from "../store/store";

export const executorTables = `CREATE TABLE IF NOT EXISTS executor_registrations(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS executor_secrets(instance TEXT NOT NULL,binding TEXT NOT NULL,value TEXT NOT NULL, PRIMARY KEY(instance,binding));
      CREATE TABLE IF NOT EXISTS round_executors(round TEXT PRIMARY KEY,instance TEXT NOT NULL,version TEXT NOT NULL,model TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS project_executor_defaults(project TEXT PRIMARY KEY,instance TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS executor_origins(instance TEXT PRIMARY KEY,origin TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS executor_dismissals(key TEXT PRIMARY KEY,at INTEGER NOT NULL);`;

const SecretFileSchema = v.record(v.string(), v.record(v.string(), v.string()));

export class SecretFile {
  constructor(readonly path: string) {}
  private read(): Record<string, Record<string, string>> {
    let text: string;
    try {
      text = readFileSync(this.path, "utf8");
    } catch {
      return {};
    }
    const parsed = v.safeParse(SecretFileSchema, JSON.parse(text));
    if (!parsed.success) throw new Error("Unreadable executor secret file");
    return parsed.output;
  }
  private write(all: Record<string, Record<string, string>>) {
    const directory = join(this.path, "..");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (!Object.keys(all).length) {
      rmSync(this.path, { force: true });
      return;
    }
    const temporary = `${this.path}.${crypto.randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(all), { mode: 0o600, flag: "wx" });
      renameSync(temporary, this.path);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
  get(instance: string, key: string) {
    return this.read()[instance]?.[key] ?? null;
  }
  set(instance: string, key: string, value: string) {
    const all = this.read();
    all[instance] = { ...all[instance], [key]: value };
    this.write(all);
  }
  keep(instance: string, kept: (key: string) => boolean) {
    const all = this.read();
    const held = all[instance];
    if (!held) return;
    const next = Object.fromEntries(Object.entries(held).filter(([key]) => kept(key)));
    if (Object.keys(next).length === Object.keys(held).length) return;
    if (Object.keys(next).length) all[instance] = next;
    else delete all[instance];
    this.write(all);
  }
}

export function secretBindings(reg: Pick<ExecutorRegistration, "credential" | "driver">) {
  return [
    ...(reg.credential ? [reg.credential] : []),
    ...Object.values(reg.driver.variables).flatMap((variable) =>
      variable.kind === "secret" ? [variable.binding] : [],
    ),
  ];
}

export class WriterExecutorRegistry implements ExecutorRegistry {
  private readonly probes = new Map<string, InstanceProbe>();
  private readonly targets = new Map<string, { cwd: string; token: symbol }>();
  readonly secrets: SecretFile;
  constructor(readonly store: EnvironmentStore) {
    this.secrets = new SecretFile(join(store.writer.stateDirectory, "executor-secrets.json"));
  }
  storeSecret(instance: ExecutorInstanceId, binding: CredentialBinding, value: string) {
    const old = this.secret(instance, binding);
    if (old !== null && old !== value) throw new Error("Credential version conflict");
    if (old === null) this.secrets.set(instance, canonicalJson(binding), value);
  }
  hasSecret(instance: ExecutorInstanceId, binding: CredentialBinding) {
    return this.secret(instance, binding) !== null;
  }
  keepSecrets(reg: Pick<ExecutorRegistration, "instanceId" | "credential" | "driver">) {
    const kept = new Set(secretBindings(reg).map((binding) => canonicalJson(binding)));
    this.secrets.keep(reg.instanceId, (key) => kept.has(key));
  }
  private secret(instance: ExecutorInstanceId, binding: CredentialBinding) {
    return this.secrets.get(instance, canonicalJson(binding));
  }
  environment(r: ExecutorRegistration, host = executorHostEnvironment()) {
    const env: Record<string, string> = host;
    for (const [name, variable] of Object.entries(r.driver.variables)) {
      const value =
        variable.kind === "literal" ? variable.value : this.secret(r.instanceId, variable.binding);
      if (value === null) throw new Error("Missing scoped credential");
      env[name] = value;
    }
    return env;
  }
  current(id: ExecutorInstanceId) {
    const row = this.store.db
      .query<{ data: string }, [string]>("SELECT data FROM executor_registrations WHERE id=?")
      .get(id);
    return row ? v.parse(StoredRegistrationSchema, JSON.parse(row.data)) : null;
  }
  all() {
    return this.store.db
      .query<{ data: string }, []>("SELECT data FROM executor_registrations ORDER BY id")
      .all()
      .map((row) => v.parse(StoredRegistrationSchema, JSON.parse(row.data)));
  }
  async read(id: ExecutorInstanceId) {
    return this.current(id);
  }
  private replace(reg: ExecutorRegistration, expected: ObjectVersion | null) {
    if ((this.current(reg.instanceId)?.version ?? null) !== expected) return false;
    this.store.db.run("INSERT OR REPLACE INTO executor_registrations VALUES(?,?)", [
      reg.instanceId,
      JSON.stringify(reg),
    ]);
    this.probes.delete(reg.instanceId);
    this.targets.delete(reg.instanceId);
    return true;
  }
  async save(reg: ExecutorRegistration, expected: ObjectVersion | null) {
    return this.replace(reg, expected);
  }
  saveNow(reg: ExecutorRegistration, expected: ObjectVersion | null) {
    return this.replace(reg, expected);
  }
  configure(
    ctx: CommandContext,
    payload: Extract<SignedRequest, { method: "executor.configure" }>["payload"],
    supports: (registration: typeof payload.registration) => boolean,
  ): CommandReceipt {
    return recordCommand(
      ctx,
      REQUEST_METHODS.configureExecutor,
      payload,
      { kind: "environment", environmentId: ctx.actor.environmentId },
      () => {
        const { registration: r, expectedVersion } = payload;
        const reject = (kind: "notFound" | "idConflict" | "unsupported") =>
          ({ kind: "rejected", commandId: ctx.commandId, failure: { kind } }) as const;
        if (!supports(r)) return reject("unsupported");
        const allowed = (b: CredentialBinding) =>
          b.ownerId === ctx.actor.id && this.secret(r.instanceId, b) !== null;
        if (
          (r.credential && !allowed(r.credential)) ||
          Object.values(r.driver.variables).some((x) => x.kind === "secret" && !allowed(x.binding))
        )
          return reject("notFound");
        const version = v.parse(ObjectVersionSchema, String(BigInt(expectedVersion ?? 0) + 1n));
        if (!this.replace({ ...r, version }, expectedVersion)) return reject("idConflict");
        return { kind: "executorConfigured", instanceId: r.instanceId, version };
      },
    );
  }
  origin(id: ExecutorInstanceId): "discovered" | "configured" {
    return this.store.db
      .query<{ origin: string }, [string]>("SELECT origin FROM executor_origins WHERE instance=?")
      .get(id)?.origin === "discovered"
      ? "discovered"
      : "configured";
  }
  markOrigin(id: ExecutorInstanceId, origin: "discovered" | "configured") {
    if (origin === "configured")
      this.store.db.run("DELETE FROM executor_origins WHERE instance=?", [id]);
    else this.store.db.run("INSERT OR REPLACE INTO executor_origins VALUES(?,?)", [id, origin]);
  }
  dismissed(key: string) {
    return !!this.store.db
      .query<{ key: string }, [string]>("SELECT key FROM executor_dismissals WHERE key=?")
      .get(key);
  }
  dismiss(key: string, at: number) {
    this.store.db.run("INSERT OR REPLACE INTO executor_dismissals VALUES(?,?)", [key, at]);
  }
  undismiss(key: string) {
    this.store.db.run("DELETE FROM executor_dismissals WHERE key=?", [key]);
  }
  forget(id: ExecutorInstanceId, expected: ObjectVersion) {
    if (this.current(id)?.version !== expected) return false;
    for (const sql of [
      "DELETE FROM executor_registrations WHERE id=?",
      "DELETE FROM executor_secrets WHERE instance=?",
      "DELETE FROM project_executor_defaults WHERE instance=?",
      "DELETE FROM executor_origins WHERE instance=?",
    ])
      this.store.db.run(sql, [id]);
    this.secrets.keep(id, () => false);
    this.probes.delete(id);
    this.targets.delete(id);
    return true;
  }
  defaultFor(project: string) {
    return this.store.db
      .query<{ instance: ExecutorInstanceId }, [string]>(
        "SELECT instance FROM project_executor_defaults WHERE project=?",
      )
      .get(project)?.instance;
  }
  setDefault(project: string, instance: ExecutorInstanceId) {
    this.store.db.run("INSERT OR IGNORE INTO project_executor_defaults VALUES(?,?)", [
      project,
      instance,
    ]);
  }
  begin(id: ExecutorInstanceId, cwd: string) {
    const target = { cwd, token: Symbol() };
    this.targets.set(id, target);
    return target;
  }
  isCurrent(id: ExecutorInstanceId, t: { cwd: string; token: symbol }) {
    return this.targets.get(id) === t;
  }
  async readProbe(id: ExecutorInstanceId) {
    return this.probes.get(id) ?? null;
  }
  async snapshot(id: ExecutorInstanceId) {
    const p = this.probes.get(id),
      r = this.current(id);
    if (!p || !r || p.configurationVersion !== r.version) return null;
    return v.parse(ExecutorInstanceSnapshotSchema, {
      family: r.family,
      instanceId: id,
      version: p.declaration.version,
      checkedAt: p.declaration.checkedAt,
      matrix: p.declaration.matrix,
      permission: r.permission,
    });
  }
  async publish(p: InstanceProbe) {
    const r = this.current(p.instanceId);
    if (
      !r ||
      r.family !== p.family ||
      r.version !== p.configurationVersion ||
      !Bun.deepEquals(r.credential, p.credential) ||
      !Bun.deepEquals(r.model, p.model) ||
      this.targets.get(p.instanceId)?.cwd !== p.workingDirectory
    )
      return null;
    this.probes.set(p.instanceId, p);
    return this.snapshot(p.instanceId);
  }
}
export function visibleRegistration(reg: ExecutorRegistration | null, actor: PrincipalId) {
  return reg &&
    (!reg.credential || reg.credential.ownerId === actor) &&
    Object.values(reg.driver.variables).every(
      (v) => v.kind === "literal" || v.binding.ownerId === actor,
    )
    ? reg
    : null;
}

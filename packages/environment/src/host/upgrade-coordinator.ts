import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { Database } from "bun:sqlite";
import * as v from "valibot";
import {
  canonicalJson,
  CommandIdSchema,
  CommandReceiptSchema,
  HostInstanceIdSchema,
  PrincipalIdSchema,
  ReleaseVersionSchema,
  type CommandId,
  type CommandReceipt,
  type HostInstanceId,
  type PrincipalId,
} from "@kraka/protocol";
import {
  DatabaseHeaderSchema,
  UpgradeBackupSchema,
  UpgradeEventSchema,
  UpgradeStateSchema,
  planMigrationTransaction,
  transitionUpgrade,
  type DatabaseHeader,
  type DirectoryWriter,
  type Migration,
  type UpgradeBackup,
  type UpgradeEvent,
  type UpgradeObservation,
  type UpgradeState,
} from "../store/migrations";

const text = v.pipe(v.string(), v.minLength(1));
export const BootReportSchema = v.strictObject({
  instanceId: HostInstanceIdSchema,
  activeReleaseVersion: ReleaseVersionSchema,
  databaseFormat: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  serviceOwner: v.picklist(["service", "desktop", "foreground"]),
  writerStatus: v.picklist(["ready", "readOnly"]),
  recoveryOutcome: v.picklist(["fresh", "served", "resumed", "migrated", "rolledBack", "inspect"]),
});
export type BootReport = v.InferOutput<typeof BootReportSchema>;

export async function persistBootReport(stateDirectory: string, report: BootReport) {
  const saved = v.parse(BootReportSchema, report);
  await atomicWrite(
    join(stateDirectory, "upgrade", "boot.json"),
    new TextEncoder().encode(JSON.stringify(saved) + "\n"),
  );
  return saved;
}

export async function readBootReport(stateDirectory: string): Promise<BootReport | null> {
  try {
    const raw: unknown = JSON.parse(
      await readFile(join(stateDirectory, "upgrade", "boot.json"), "utf8"),
    );
    return v.parse(BootReportSchema, raw);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw Error("Boot report cannot be read safely", { cause: error });
  }
}

const acceptedRequestSchema = v.strictObject({
  actorId: PrincipalIdSchema,
  commandId: CommandIdSchema,
  intent: text,
  receipt: CommandReceiptSchema,
});
const journalSchema = v.strictObject({
  state: UpgradeStateSchema,
  lastEvent: v.nullable(UpgradeEventSchema),
  acceptedRequest: v.nullable(acceptedRequestSchema),
});
type Journal = v.InferOutput<typeof journalSchema>;
export type AcceptedUpgradeRequest = v.InferOutput<typeof acceptedRequestSchema>;

function sameEvent(a: UpgradeEvent, b: UpgradeEvent) {
  return canonicalJson(a) === canonicalJson(b);
}

async function safeDirectory(path: string) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error("Invalid upgrade directory");
  return path;
}

async function atomicWrite(path: string, contents: Uint8Array) {
  await safeDirectory(dirname(path));
  const temporary = path + "." + randomUUID() + ".tmp";
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    file = await open(temporary, "wx", 0o600);
    await file.writeFile(contents);
    await file.sync();
    await file.close();
    file = undefined;
    await rename(temporary, path);
  } finally {
    await file?.close();
    await rm(temporary, { force: true });
  }
}

/** A crash-safe snapshot of the upgrade state. Every transition is durable before its next host action. */
export class UpgradeCoordinator {
  readonly directory: string;
  readonly statePath: string;
  readonly backupDirectory: string;
  private journal: Journal | null = null;

  constructor(stateDirectory: string) {
    this.directory = join(stateDirectory, "upgrade");
    this.statePath = join(this.directory, "state.json");
    this.backupDirectory = join(this.directory, "backups");
  }

  async read(): Promise<Journal | null> {
    if (this.journal) return this.journal;
    try {
      const raw: unknown = JSON.parse(await readFile(this.statePath, "utf8"));
      this.journal = v.parse(journalSchema, raw);
      return this.journal;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw Error("Upgrade state cannot be read safely", { cause: error });
    }
  }

  async initialize(state: UpgradeState) {
    const previous = await this.read();
    if (previous) return previous;
    return this.write({
      state: v.parse(UpgradeStateSchema, state),
      lastEvent: null,
      acceptedRequest: null,
    });
  }

  async transition(
    writer: DirectoryWriter,
    event: UpgradeEvent,
    observation: UpgradeObservation,
    acceptedRequest: AcceptedUpgradeRequest | null = null,
  ) {
    const current = await this.read();
    if (!current) throw Error("Upgrade state has not been initialized");
    if (current.lastEvent && sameEvent(current.lastEvent, event))
      return { changed: false as const, state: current.state };
    const result = transitionUpgrade(writer, current.state, event, observation);
    if (result.kind !== "ok") throw Error("Upgrade transition rejected: " + result.reason);
    const next = await this.write({
      state: result.state,
      lastEvent: v.parse(UpgradeEventSchema, event),
      acceptedRequest: acceptedRequest ?? current.acceptedRequest,
    });
    return { changed: true as const, state: next.state };
  }

  async writeState(state: UpgradeState) {
    const current = await this.read();
    if (!current) throw Error("Upgrade state has not been initialized");
    return this.write({ ...current, state: v.parse(UpgradeStateSchema, state) });
  }

  async recordAcceptedRequest(request: AcceptedUpgradeRequest) {
    const current = await this.read();
    if (!current || current.state.phase === "idle")
      throw Error("An accepted upgrade must have a durable phase");
    return this.write({ ...current, acceptedRequest: v.parse(acceptedRequestSchema, request) });
  }

  persistDatabaseJournal(db: Database) {
    if (!this.journal) throw Error("Upgrade state is not loaded");
    db.query(
      "INSERT INTO upgrade_journal(singleton,data) VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET data=excluded.data",
    ).run(JSON.stringify(this.journal));
  }

  async repairAcceptedReceipt(db: Database) {
    const current = await this.read();
    const accepted = current?.acceptedRequest;
    if (!accepted) return;
    const existing = db
      .query<{ intent: string; data: string }, [string, string]>(
        "SELECT intent,data FROM receipts WHERE actor=? AND command=?",
      )
      .get(accepted.actorId, accepted.commandId);
    if (existing) {
      if (
        existing.intent !== accepted.intent ||
        canonicalJson(v.parse(CommandReceiptSchema, JSON.parse(existing.data))) !==
          canonicalJson(accepted.receipt)
      )
        throw Error("Upgrade receipt conflicts with its durable state");
      return;
    }
    db.transaction(() => {
      db.query("INSERT INTO receipts(actor,command,intent,data) VALUES(?,?,?,?)").run(
        accepted.actorId,
        accepted.commandId,
        accepted.intent,
        JSON.stringify(accepted.receipt),
      );
    }).immediate();
  }

  async backupPath(commandId: CommandId) {
    await safeDirectory(this.backupDirectory);
    return join(this.backupDirectory, commandId + ".sqlite");
  }

  private async write(journal: Journal): Promise<Journal> {
    const parsed = v.parse(journalSchema, journal);
    await safeDirectory(this.directory);
    await atomicWrite(this.statePath, new TextEncoder().encode(JSON.stringify(parsed) + "\n"));
    this.journal = parsed;
    return parsed;
  }
}

export function readDatabaseHeader(db: Database): DatabaseHeader | null {
  const headerTable = db
    .query<{ name: string }, []>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='header'",
    )
    .get();
  if (!headerTable) return null;
  const row = db.query<{ data: string }, []>("SELECT data FROM header WHERE id=1").get();
  if (!row) throw Error("Database header is missing");
  const header = v.parse(DatabaseHeaderSchema, JSON.parse(row.data));
  const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version;
  if (version !== header.format) throw Error("Database header and SQLite format disagree");
  return header;
}

export function databaseDigest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function createVerifiedBackup(
  coordinator: UpgradeCoordinator,
  db: Database,
  input: {
    environmentId: string;
    stateDirectory: string;
    commandId: CommandId;
    previousVersion: string;
  },
): Promise<UpgradeBackup> {
  const header = readDatabaseHeader(db);
  if (!header) throw Error("Cannot back up an uninitialized database");
  const bytes = db.serialize();
  // The image already holds every committed page. Its header still says WAL, and a read-only
  // connection cannot open a WAL database that has no side files, so mark it as rollback-journal.
  if (bytes[18] === 2 && bytes[19] === 2) bytes[18] = bytes[19] = 1;
  const path = await coordinator.backupPath(input.commandId);
  await atomicWrite(path, bytes);
  const saved = await readFile(path);
  const backup = v.parse(UpgradeBackupSchema, {
    environmentId: input.environmentId,
    stateDirectory: input.stateDirectory,
    commandId: input.commandId,
    version: input.previousVersion,
    path: join("upgrade", "backups", input.commandId + ".sqlite"),
    digest: databaseDigest(saved),
    header,
  });
  const copy = new Database(path, { readonly: true, strict: true });
  try {
    if (canonicalJson(readDatabaseHeader(copy)) !== canonicalJson(header))
      throw Error("Database backup header changed during verification");
  } finally {
    copy.close(true);
  }
  return backup;
}

export function backupFilePath(stateDirectory: string, backup: UpgradeBackup) {
  const root = resolve(stateDirectory);
  const path = resolve(root, backup.path);
  if (path !== root && !path.startsWith(root + sep)) throw Error("Invalid upgrade backup path");
  return path;
}

export async function restoreVerifiedBackup(stateDirectory: string, backup: UpgradeBackup) {
  const file = backupFilePath(stateDirectory, backup);
  const bytes = await readFile(file);
  if (databaseDigest(bytes) !== backup.digest) throw Error("Upgrade backup digest mismatch");
  const copy = new Database(file, { readonly: true, strict: true });
  try {
    if (canonicalJson(readDatabaseHeader(copy)) !== canonicalJson(backup.header))
      throw Error("Upgrade backup header mismatch");
  } finally {
    copy.close(true);
  }
  const database = join(stateDirectory, "environment.sqlite");
  const staged = database + ".restore-" + randomUUID();
  await atomicWrite(staged, bytes);
  await rm(database + "-wal", { force: true });
  await rm(database + "-shm", { force: true });
  const displaced = database + ".displaced-" + randomUUID();
  const hasDatabase = await lstat(database).then(
    () => true,
    (error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
      throw error;
    },
  );
  try {
    if (hasDatabase) await rename(database, displaced);
    await rename(staged, database);
  } catch (error) {
    if (hasDatabase && !(await Bun.file(database).exists())) await rename(displaced, database);
    throw error;
  }
  await rm(displaced, { force: true });
  return backup.digest;
}

export async function applyMigrationTransaction(
  db: Database,
  writer: DirectoryWriter,
  state: Extract<UpgradeState, { phase: "migrating" }>,
  observed: UpgradeObservation,
  id: Migration["id"],
  applyRows: (step: Migration, db: Database) => void,
  barriers: {
    beforeCommit?: () => Promise<void>;
    afterCommit?: () => Promise<void>;
  } = {},
) {
  const plan = planMigrationTransaction(writer, state, observed, id);
  if (plan.kind !== "transaction") throw Error("Migration plan no longer matches the database");
  db.exec("BEGIN IMMEDIATE");
  try {
    const current = readDatabaseHeader(db);
    if (canonicalJson(current) !== canonicalJson(plan.base))
      throw Error("Migration base header changed");
    applyRows(plan.step, db);
    db.query("UPDATE header SET data=? WHERE id=1").run(JSON.stringify(plan.after));
    db.exec("PRAGMA user_version=" + plan.after.format);
    await barriers.beforeCommit?.();
    db.exec("COMMIT");
  } catch (error) {
    if (db.inTransaction) db.exec("ROLLBACK");
    throw error;
  }
  await barriers.afterCommit?.();
  return plan;
}

export function validateBootReport(input: unknown) {
  return v.parse(BootReportSchema, input);
}

export type BootInstance = { instanceId: HostInstanceId; releaseVersion: string };
export function bootReportFor(
  boot: BootInstance,
  input: Omit<BootReport, "instanceId" | "activeReleaseVersion"> & {
    activeReleaseVersion?: string;
  },
) {
  return v.parse(BootReportSchema, {
    ...input,
    instanceId: boot.instanceId,
    activeReleaseVersion: input.activeReleaseVersion ?? boot.releaseVersion,
  });
}

export function stageReceipt(
  actorId: PrincipalId,
  commandId: CommandId,
  intent: string,
  receipt: CommandReceipt,
): AcceptedUpgradeRequest {
  return v.parse(acceptedRequestSchema, { actorId, commandId, intent, receipt });
}

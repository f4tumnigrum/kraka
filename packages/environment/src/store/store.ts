import { isTerminalRoundPhase } from "@kraka/protocol";
import { markStartupDetail } from "./writer-startup-timing";
import { WriterRecovery } from "./writer-recovery";
import { ThreadJournal } from "../thread/thread-journal";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import {
  type CommandId,
  type CheckpointCapture,
  CommandReceiptSchema,
  canonicalJson,
  type DeliveryId,
  DirectoryRecordSchema,
  MessageSchema,
  type PrincipalId,
  ProjectSchema,
  type Round,
  type RoundPhase,
  RoundSchema,
  type Thread,
  ThreadSchema,
} from "@kraka/protocol";
import * as v from "valibot";
import type { AdapterSessionBinding, DeliveryGuarantee } from "../executor/adapter-contract";
import type { FrozenDelivery } from "../executor/executor-records";
import {
  DatabaseHeaderSchema,
  ENVIRONMENT_MIGRATION_CATALOG,
  INPUT_ATTEMPTS_MIGRATION,
  type DirectoryWriter,
  inspectDatabase,
} from "./migrations";
import { physicalDirectory } from "../project/project-directory";
import { scratchDirectory } from "../project/project-registration";
import { directoryForThread } from "../worktree/worktrees";

import { readManaged } from "../worktree/worktree-storage";
import { managedView } from "../worktree/worktree-git";
const step = INPUT_ATTEMPTS_MIGRATION;
const catalog = ENVIRONMENT_MIGRATION_CATALOG;
const latestFormat = catalog.steps.at(-1)?.to ?? catalog.initial;
const upgradeDeliveries = `
ALTER TABLE deliveries RENAME TO first_deliveries;
DROP INDEX unfinished;
CREATE TABLE deliveries(id TEXT PRIMARY KEY, round TEXT NOT NULL, pending INTEGER NOT NULL, frozen TEXT);
INSERT INTO deliveries SELECT * FROM first_deliveries;
DROP TABLE first_deliveries;
`;
const queueIndexes = `
CREATE INDEX unfinished ON deliveries(round) WHERE pending=1;
CREATE INDEX round_thread ON rounds(json_extract(data,'$.threadId'));
CREATE INDEX unfinished_thread ON rounds(json_extract(data,'$.threadId')) WHERE json_extract(data,'$.attempt.phase.kind') NOT IN ('finished','endedEarly','notDelivered');
CREATE INDEX message_thread ON messages(json_extract(data,'$.threadId'));
`;
const queueTables = `
CREATE TABLE queues(thread TEXT PRIMARY KEY,version TEXT NOT NULL);
CREATE TABLE input_decisions(actor TEXT NOT NULL, command TEXT NOT NULL, thread TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(actor,command));
CREATE TABLE input_guarantees(delivery TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE turn_work(round TEXT NOT NULL,kind TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(round,kind));
`;
const ddl = `
CREATE TABLE header (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
CREATE TABLE receipts (position INTEGER PRIMARY KEY, actor TEXT NOT NULL, command TEXT NOT NULL, intent TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(actor, command));
CREATE TABLE projects (id TEXT PRIMARY KEY, environment TEXT NOT NULL, path TEXT NOT NULL, identity TEXT NOT NULL, data TEXT NOT NULL, directory TEXT NOT NULL, UNIQUE(environment,path));
CREATE TABLE threads (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE messages (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE rounds (id TEXT PRIMARY KEY, data TEXT NOT NULL, source TEXT NOT NULL);
CREATE TABLE deliveries (id TEXT PRIMARY KEY, round TEXT UNIQUE NOT NULL, pending INTEGER NOT NULL, frozen TEXT);
CREATE INDEX unfinished ON deliveries(round) WHERE pending=1;
`;
/** What a restarted writer may assume about the deliveries that were in flight. */
export type RecoveryScope = { binding: AdapterSessionBinding; input: DeliveryGuarantee };

/**
 * The services of an open store, by name. It is empty here on purpose: the store knows no
 * feature. Each feature adds the names it creates in its own file under store-features/, in a
 * `declare module "../store/store"` block, and that is where to look for a name's type.
 */
// biome-ignore lint/suspicious/noEmptyInterface: features add its members by declaration merging
export interface StoreServices {}

/**
 * One part of the store that the store itself does not know. Schema and initialization hooks
 * run inside the single transaction of openStoreWith. Each kind of hook runs in the order of
 * `order`; hooks of the same `order` run in the order the features were given.
 */
export interface StoreFeature {
  schema?: { order: number; afterJournal?: boolean; run(db: Database): void };
  services?: { order: number; create(store: EnvironmentStore): Partial<StoreServices> };
  initialize?: { order: number; run(store: EnvironmentStore, recovery?: RecoveryScope): void };
}

/** A feature that creates the services named K, and must create every one of them. */
export interface WithServices<K extends keyof StoreServices> extends StoreFeature {
  services: { order: number; create(store: EnvironmentStore): Pick<StoreServices, K> };
}

function hooks<K extends keyof StoreFeature>(features: readonly StoreFeature[], key: K) {
  return features
    .flatMap((feature) => {
      const hook = feature[key];
      return hook ? [hook] : [];
    })
    .sort((a, b) => a.order - b.order);
}

/**
 * Opens the store with the given features. Everything outside this file opens it through
 * openStore in store-features/composition.ts, which gives every registered feature.
 */
export function openStoreWith(
  writer: DirectoryWriter,
  features: readonly StoreFeature[],
  recovery?: RecoveryScope,
) {
  const schema = hooks(features, "schema");
  const db = new Database(join(writer.stateDirectory, "environment.sqlite"), {
    create: true,
    strict: true,
  });
  markStartupDetail("db.open");
  try {
    const tables = db
      .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type='table'")
      .all();
    const format = db
      .query<{ user_version: number }, []>("PRAGMA user_version")
      .get()?.user_version;
    const fresh = tables.length === 0 && format === 0;
    if (format === undefined || format > latestFormat) throw new Error("futureFormat");
    const header = fresh
      ? { format: 1, ledger: [] }
      : JSON.parse(
          db.query<{ data: string }, []>("SELECT data FROM header WHERE id=1").get()?.data ??
            "null",
        );
    const compatibility = inspectDatabase(catalog, v.parse(DatabaseHeaderSchema, header));
    if (compatibility.kind === "refuse") throw new Error(compatibility.reason);
    if (compatibility.kind === "migrationRequired" && compatibility.next.id !== step.id)
      throw new Error("migrationRequired");
    if (!fresh && header.format !== format) throw new Error("invalidLedger");
    markStartupDetail("db.inspect");
    db.run("PRAGMA journal_mode=WAL");
    markStartupDetail("db.wal");
    db.run("PRAGMA synchronous=FULL");
    markStartupDetail("db.synchronous");
    const store = db
      .transaction(() => {
        markStartupDetail("db.begin");
        if (fresh) {
          db.exec(ddl);
          markStartupDetail("db.base");
          db.run("PRAGMA user_version=1");
          db.run("INSERT INTO header VALUES(1,?)", [JSON.stringify(header)]);
        }
        markStartupDetail("db.header");
        if (compatibility.kind === "migrationRequired") {
          db.exec(upgradeDeliveries);
          markStartupDetail("db.deliveries");
          db.exec(queueIndexes);
          markStartupDetail("db.indexes");
          db.exec(queueTables);
          markStartupDetail("db.queuesSchema");
          db.run("UPDATE header SET data=? WHERE id=1", [
            JSON.stringify({ format: 2, ledger: [step] }),
          ]);
          db.run("PRAGMA user_version=2");
        }
        markStartupDetail("db.version");
        for (const hook of schema) if (!hook.afterJournal) hook.run(db);
        const journal = ThreadJournal.open(db, writer.environmentId);
        markStartupDetail("db.journalSeed");
        for (const hook of schema) if (hook.afterJournal) hook.run(db);
        const store = new EnvironmentStore(db, writer, journal, features);
        for (const hook of hooks(features, "initialize")) hook.run(store, recovery);
        return store;
      })
      .immediate();
    markStartupDetail("db.commit");
    return store;
  } catch (e) {
    db.close(true);
    throw e;
  }
}
export function openReceiptReader(stateDir: string) {
  return new Database(join(stateDir, "environment.sqlite"), { readonly: true, strict: true });
}
type Entity = "threads" | "rounds" | "messages" | "projects";
function readObject<S extends v.GenericSchema>(db: Database, table: Entity, id: string, schema: S) {
  const row = db.query<{ data: string }, [string]>(`SELECT data FROM ${table} WHERE id=?`).get(id);
  return row ? v.parse(schema, JSON.parse(row.data)) : null;
}
export const readThread = (db: Database, id: string) => readObject(db, "threads", id, ThreadSchema);
export const readMessage = (db: Database, id: string) =>
  readObject(db, "messages", id, MessageSchema);
export const readProject = (db: Database, id: string) =>
  readObject(db, "projects", id, ProjectSchema);
export function readRound(db: Database, id: string) {
  const round = readObject(db, "rounds", id, RoundSchema);
  const phase = round?.attempt.phase;
  if (phase && "endedAt" in phase && !phase.endTimeEvidence)
    phase.endTimeEvidence = {
      source: "unknown",
      executorEndedAt: null,
      environmentObservedAt: null,
    };
  if (round) {
    const history = round.attempts ?? [];
    round.attempts = [
      ...history.filter((a) => a.attemptId !== round.attempt.attemptId),
      {
        ...round.attempt,
        origin: history.find((a) => a.attemptId === round.attempt.attemptId)?.origin ?? {
          kind: "initial",
        },
      },
    ];
  }
  return round;
}
export function readReceipt(db: Database, actor: PrincipalId, command: CommandId) {
  const row = db
    .query<{ position: string; intent: string; data: string }, [string, string]>(
      "SELECT CAST(position AS TEXT) position,intent,data FROM receipts WHERE actor=? AND command=?",
    )
    .get(actor, command);
  return row
    ? {
        position: row.position,
        intent: row.intent,
        receipt: v.parse(CommandReceiptSchema, JSON.parse(row.data)),
      }
    : null;
}
export class EnvironmentStore {
  readonly recovery = new WriterRecovery();
  readonly services: StoreServices;
  get captures(): StoreServices["captures"] {
    return this.services.captures;
  }
  get todos(): StoreServices["todos"] {
    return this.services.todos;
  }
  get gitPaths(): StoreServices["gitPaths"] {
    return this.services.gitPaths;
  }
  get diffCleanup(): StoreServices["diffCleanup"] {
    return this.services.diffCleanup;
  }
  get diffReads(): StoreServices["diffReads"] {
    return this.services.diffReads;
  }
  onQueueChanged?: (thread: Thread["id"]) => void;
  beforeCommit?: (method: string) => void;
  constructor(
    readonly db: Database,
    readonly writer: DirectoryWriter,
    readonly sync: ThreadJournal,
    features: readonly StoreFeature[],
  ) {
    // A later feature that creates a name again replaces the earlier one. No two do:
    // store-open-order.test.ts holds that, and WithServices holds each feature to its names.
    this.services = Object.assign(
      {},
      ...hooks(features, "services").map((hook) => hook.create(this)),
    );
  }
  projectDirectory(id: string) {
    const row = this.db
      .query<{ path: string; identity: string }, [string, string]>(
        "SELECT path,identity FROM projects WHERE id=? AND environment=?",
      )
      .get(id, this.writer.environmentId);
    const physical = row ? physicalDirectory(row.path) : null;
    return physical && physical.identity === row?.identity && physical.realPath === row.path
      ? physical.realPath
      : null;
  }
  directory(thread: Thread) {
    const project = readProject(this.db, thread.projectId);
    if (thread.directory?.kind === "temporary")
      return project?.environmentId === this.writer.environmentId
        ? scratchDirectory(this.db, thread, project)
        : null;
    if (thread.worktreeId && project) {
      const managed = readManaged(this.db, thread.worktreeId);
      return managed
        ? directoryForThread(thread, project, managed.directory, managedView(managed))
        : null;
    }
    const saved = this.db
      .query<{ identity: string; directory: string }, [string]>(
        "SELECT identity,directory FROM projects WHERE id=?",
      )
      .get(thread.projectId);
    if (!project || !saved || project.environmentId !== this.writer.environmentId) return null;
    const record = v.parse(DirectoryRecordSchema, JSON.parse(saved.directory));
    const path = directoryForThread(thread, project, record, null);
    const physical = path ? physicalDirectory(path) : null;
    return physical?.identity === saved.identity && physical.realPath === path ? path : null;
  }
  setPhase(round: Round, phase: RoundPhase, capture?: CheckpointCapture) {
    if (phase.kind === "filed" && phase.gate === "eligible") {
      const thread = readThread(this.db, round.threadId);
      if (thread?.worktreeId) {
        const managed = readManaged(this.db, thread.worktreeId);
        if (
          !managed ||
          (managed.roundId === round.id && managed.claim.operationId !== managed.firstCommand) ||
          !this.directory(thread)
        )
          phase = { kind: "filed", gate: "held" };
      }
    }
    const updated = {
      ...round,
      version: String(BigInt(round.version) + 1n),
      attempt: { ...round.attempt, phase },
    };
    if (updated.attempts)
      updated.attempts = updated.attempts.map((a) =>
        a.attemptId === updated.attempt.attemptId ? { ...a, phase } : a,
      );
    const saved = v.parse(RoundSchema, updated);
    this.db.transaction(() => {
      this.sync.record(
        [
          { objectType: "round", value: saved },
          ...(capture ? [{ objectType: "checkpointCapture" as const, value: capture }] : []),
        ],
        { captureThread: round.threadId },
      );
      this.db.run("UPDATE rounds SET data=? WHERE id=?", [JSON.stringify(saved), round.id]);
      if (isTerminalRoundPhase(phase))
        this.db.run("DELETE FROM capture_intents WHERE round=? AND attempt=?", [
          round.id,
          saved.attempt.attemptId,
        ]);
      if (phase.kind !== "filed" || phase.gate !== "eligible")
        this.db.run("DELETE FROM ready_dispatch WHERE round=?", [round.id]);
      const pending =
        phase.kind === "armed" ||
        phase.kind === "handed" ||
        phase.kind === "working" ||
        phase.kind === "received" ||
        phase.kind === "recovering" ||
        (phase.kind === "filed" && phase.gate === "eligible");
      this.db.run("UPDATE deliveries SET pending=? WHERE id=?", [
        Number(pending),
        round.attempt.deliveryId,
      ]);
    })();
    this.sync.notify();
    return saved;
  }
  freeze(delivery: FrozenDelivery) {
    const bytes = canonicalJson(delivery);
    const row = this.db
      .query<{ frozen: string | null }, [string]>("SELECT frozen FROM deliveries WHERE id=?")
      .get(delivery.deliveryId);
    if (!row) throw new Error("Unknown delivery");
    if (row.frozen !== null) return row.frozen === bytes ? "unchanged" : "conflict";
    this.db.run("UPDATE deliveries SET frozen=? WHERE id=?", [bytes, delivery.deliveryId]);
    return "stored";
  }
  frozen(id: DeliveryId): unknown {
    const row = this.db
      .query<{ frozen: string | null }, [string]>("SELECT frozen FROM deliveries WHERE id=?")
      .get(id);
    return row?.frozen ? JSON.parse(row.frozen) : null;
  }
}

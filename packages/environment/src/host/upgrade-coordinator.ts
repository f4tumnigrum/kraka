import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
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
import { atomicWrite, safeDirectory } from "../store/atomic-write";
import type { DirectoryWriter } from "../store/migrations";
import {
  UpgradeEventSchema,
  UpgradeStateSchema,
  transitionUpgrade,
  type UpgradeEvent,
  type UpgradeObservation,
  type UpgradeState,
} from "./upgrade-state";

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

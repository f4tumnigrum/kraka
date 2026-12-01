import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as v from "valibot";
import {
  CommandIdSchema,
  EnvironmentIdSchema,
  HostInstanceIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  RoundAttemptSchema,
  TerminalAddressSchema,
  TerminalGenerationSchema,
  TerminalGridSchema,
  TerminalOffsetSchema,
} from "@kraka/protocol";
import {
  DatabaseHeaderSchema,
  MigrationSchema,
  ReleaseSchema,
  UpgradeBackupSchema,
  observeWriter,
  type DirectoryWriter,
} from "../store/migrations";
import { type UpgradeObservation, type UpgradeState } from "./upgrade-state";
import { bootReportFor } from "./upgrade-coordinator";
import { databaseDigest, readDatabaseHeader } from "../store/database-file";
import { applyMigrationTransaction } from "./upgrade-migration";
import { startTerminal, transitionTerminal } from "../terminal/terminal";
import { transitionRound } from "../thread/round";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});
async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "kraka-upgrade-"));
  directories.push(directory);
  return directory;
}

const environmentId = v.parse(EnvironmentIdSchema, "upgrade-environment");
const commandId = v.parse(CommandIdSchema, "upgrade-command");
const baseStep = v.parse(MigrationSchema, { id: "input-attempts", from: 1, to: 2 });
const previous = v.parse(ReleaseSchema, {
  version: "1.0.0",
  digest: "a".repeat(64),
  catalog: { initial: 1, steps: [baseStep] },
});
const first = v.parse(MigrationSchema, { id: "upgrade-fixture-first", from: 2, to: 3 });
const second = v.parse(MigrationSchema, { id: "upgrade-fixture-second", from: 3, to: 4 });
const target = v.parse(ReleaseSchema, {
  version: "2.0.0",
  digest: "b".repeat(64),
  catalog: { initial: 1, steps: [baseStep, first, second] },
});
const directory = { environmentId, stateDirectory: "state" };
const oldIdentity = {
  ...directory,
  version: previous.version,
  instanceId: v.parse(HostInstanceIdSchema, "old-writer"),
};
const targetIdentity = {
  ...directory,
  version: target.version,
  instanceId: v.parse(HostInstanceIdSchema, "target-writer"),
};
function writer(identity: typeof oldIdentity | typeof targetIdentity): DirectoryWriter {
  const observed = observeWriter(identity, { kind: "acquired", owner: identity });
  if (observed.kind !== "writer") throw Error("Expected a writer lease");
  return observed.lease;
}
const targetWriter = writer(targetIdentity);
const base = v.parse(DatabaseHeaderSchema, { format: 2, ledger: [baseStep] });
const acceptedObservation: UpgradeObservation = {
  activeVersion: previous.version,
  database: base,
  artifact: { kind: "verified", version: target.version, digest: target.digest },
  restoredBackupDigest: null,
  backup: null,
  health: "notStarted",
};

test("migration rows and ledger commit together", async () => {
  const path = join(await temporaryDirectory(), "environment.sqlite");
  const db = new Database(path, { create: true, strict: true });
  try {
    db.exec(`CREATE TABLE header(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL);
      CREATE TABLE upgrade_fixture_rows(id TEXT PRIMARY KEY,value TEXT NOT NULL);`);
    db.query("INSERT INTO header VALUES(1,?)").run(JSON.stringify(base));
    db.exec("PRAGMA user_version=2");
    db.query("INSERT INTO upgrade_fixture_rows VALUES('first','A')").run();
    const backup = v.parse(UpgradeBackupSchema, {
      ...directory,
      commandId,
      version: previous.version,
      path: "upgrade/backups/upgrade-command.sqlite",
      digest: "c".repeat(64),
      header: base,
    });
    const migrating: UpgradeState = {
      phase: "migrating",
      ...directory,
      commandId,
      previous,
      target,
      backup,
    };
    const observation = {
      ...acceptedObservation,
      activeVersion: target.version,
      backup,
    };
    const result = await applyMigrationTransaction(
      db,
      targetWriter,
      migrating,
      observation,
      first.id,
      (step, transaction) => {
        if (step.id !== first.id) throw Error("Unexpected migration");
        transaction.query("UPDATE upgrade_fixture_rows SET value='B' WHERE id='first'").run();
      },
    );
    expect(result.after).toEqual({ format: 3, ledger: [baseStep, first] });
    expect(db.query("SELECT value FROM upgrade_fixture_rows WHERE id='first'").get()).toEqual({
      value: "B",
    });
    expect(readDatabaseHeader(db)).toEqual(result.after);
    expect(databaseDigest(db.serialize())).toMatch(/^[0-9a-f]{64}$/);

    const address = v.parse(TerminalAddressSchema, {
      threadId: "upgrade-thread",
      terminalId: "upgrade-terminal",
      generation: v.parse(TerminalGenerationSchema, "0"),
    });
    const session = startTerminal(address, v.parse(TerminalGridSchema, { cols: 80, rows: 24 }));
    const lost = transitionTerminal(session, {
      kind: "processGone",
      generation: address.generation,
    });
    if (lost.kind !== "ok") throw Error("Terminal should become lost");
    const successor = transitionTerminal(lost.value, {
      kind: "replace",
      nextGeneration: v.parse(TerminalGenerationSchema, "1"),
      grid: v.parse(TerminalGridSchema, { cols: 80, rows: 24 }),
      generation: address.generation,
    });
    if (successor.kind !== "ok") throw Error("Terminal replacement should succeed");
    expect(successor.value.head).toBe(v.parse(TerminalOffsetSchema, "0"));
    expect(successor.value.previous?.generation).toBe(address.generation);

    const attempt = v.parse(RoundAttemptSchema, {
      attemptId: "upgrade-attempt",
      deliveryId: "upgrade-delivery",
      phase: {
        kind: "working",
        root: {
          sessionId: v.parse(NativeSessionIdSchema, "upgrade-session"),
          id: v.parse(NativeRootTurnIdSchema, "upgrade-root"),
          beganAt: 100,
        },
        receipt: null,
      },
    });
    if (attempt.phase.kind !== "working") throw Error("Expected active root");
    const ended = transitionRound(attempt, {
      kind: "rootEnded",
      attemptId: attempt.attemptId,
      deliveryId: attempt.deliveryId,
      root: attempt.phase.root,
      outcome: "failed",
      endedAt: 150,
      endTimeEvidence: {
        source: "executorReported",
        executorEndedAt: 150,
        environmentObservedAt: 152,
      },
    });
    expect(ended.kind).toBe("ok");
    if (ended.kind === "ok")
      expect(ended.value).toMatchObject({ kind: "endedEarly", endedAt: 150 });
    const report = bootReportFor(
      { instanceId: targetIdentity.instanceId, releaseVersion: target.version },
      {
        databaseFormat: result.after.format,
        serviceOwner: "service",
        writerStatus: "ready",
        recoveryOutcome: "migrated",
      },
    );
    expect(report).toMatchObject({
      activeReleaseVersion: target.version,
      databaseFormat: 3,
      serviceOwner: "service",
      recoveryOutcome: "migrated",
    });
  } finally {
    db.close(true);
  }
});

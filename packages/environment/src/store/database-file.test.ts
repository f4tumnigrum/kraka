import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as v from "valibot";
import { CommandIdSchema, EnvironmentIdSchema } from "@kraka/protocol";
import {
  DatabaseHeaderSchema,
  MigrationSchema,
  ReleaseSchema,
  inspectDatabase,
} from "./migrations";
import { UpgradeCoordinator } from "../host/upgrade-coordinator";
import { createVerifiedBackup, readDatabaseHeader, restoreVerifiedBackup } from "./database-file";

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
const base = v.parse(DatabaseHeaderSchema, { format: 2, ledger: [baseStep] });

test("a future database format is untouched", async () => {
  const path = join(await temporaryDirectory(), "environment.sqlite");
  const db = new Database(path, { create: true, strict: true });
  db.exec("CREATE TABLE header(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
  db.query("INSERT INTO header VALUES(1,?)").run(
    JSON.stringify({ format: 4, ledger: [previous.catalog.steps[0], first, second] }),
  );
  db.exec("PRAGMA user_version=4");
  db.close(true);
  const before = await readFile(path);
  const readOnly = new Database(path, { readonly: true, strict: true });
  try {
    const header = readDatabaseHeader(readOnly);
    expect(inspectDatabase(previous.catalog, header ?? { format: 0, ledger: [] })).toEqual({
      kind: "refuse",
      reason: "futureFormat",
    });
  } finally {
    readOnly.close(true);
  }
  expect(await readFile(path)).toEqual(before);
});

test("a verified backup restores the previous version", async () => {
  const stateDirectory = await temporaryDirectory();
  const databasePath = join(stateDirectory, "environment.sqlite");
  const db = new Database(databasePath, { create: true, strict: true });
  // The environment store runs in WAL mode; the backup must open without its side files.
  db.exec("PRAGMA journal_mode=WAL");
  db.exec(
    "CREATE TABLE header(id INTEGER PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE row_data(value TEXT NOT NULL)",
  );
  db.query("INSERT INTO header VALUES(1,?)").run(JSON.stringify(base));
  db.exec("PRAGMA user_version=2");
  db.query("INSERT INTO row_data VALUES('before')").run();
  const coordinator = new UpgradeCoordinator(stateDirectory);
  const backup = await createVerifiedBackup(coordinator, db, {
    environmentId,
    stateDirectory,
    commandId,
    previousVersion: previous.version,
  });
  expect(backup.digest).toMatch(/^[0-9a-f]{64}$/);
  db.query("UPDATE row_data SET value='changed'").run();
  db.close(true);
  expect(await restoreVerifiedBackup(stateDirectory, backup)).toBe(backup.digest);
  const restored = new Database(databasePath, { readonly: true, strict: true });
  try {
    expect(readDatabaseHeader(restored)).toEqual(base);
    expect(restored.query("SELECT value FROM row_data").get()).toEqual({ value: "before" });
  } finally {
    restored.close(true);
  }
});

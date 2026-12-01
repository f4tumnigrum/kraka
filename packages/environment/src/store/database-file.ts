import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, rename, rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { Database } from "bun:sqlite";
import * as v from "valibot";
import { canonicalJson, type CommandId } from "@kraka/protocol";
import type { UpgradeCoordinator } from "../host/upgrade-coordinator";
import { atomicWrite } from "./atomic-write";
import {
  DatabaseHeaderSchema,
  UpgradeBackupSchema,
  type DatabaseHeader,
  type UpgradeBackup,
} from "./migrations";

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

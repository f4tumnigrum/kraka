import type { Database } from "bun:sqlite";
import { canonicalJson } from "@kraka/protocol";
import { readDatabaseHeader } from "../store/database-file";
import type { DirectoryWriter, Migration } from "../store/migrations";
import {
  planMigrationTransaction,
  type UpgradeObservation,
  type UpgradeState,
} from "./upgrade-state";

/** Carries out one planned migration step: its rows, the header and the format marker in one transaction. */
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

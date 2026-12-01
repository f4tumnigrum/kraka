import { Database } from "bun:sqlite";
import type { EnvironmentStore, WithServices } from "../store/store";
import { UpgradeCoordinator } from "../host/upgrade-coordinator";

declare module "../store/store" {
  interface StoreServices {
    upgradeCoordinator: UpgradeCoordinator;
  }
}

declare const KRAKA_UPGRADE_FIXTURE: "A" | "B" | false;
const upgradeFixture = typeof KRAKA_UPGRADE_FIXTURE === "undefined" ? false : KRAKA_UPGRADE_FIXTURE;

export const upgrades: WithServices<"upgradeCoordinator"> = {
  schema: {
    order: 100,
    afterJournal: true,
    run(db: Database) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS upgrade_journal (
          singleton INTEGER PRIMARY KEY CHECK(singleton=1),
          data TEXT NOT NULL
        );
      `);
      if (!upgradeFixture) return;
      db.exec(`
        CREATE TABLE IF NOT EXISTS upgrade_fixture_rows (
          id TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
      `);
      db.query("INSERT OR IGNORE INTO upgrade_fixture_rows(id,value) VALUES(?,?)").run(
        "first",
        "A",
      );
      db.query("INSERT OR IGNORE INTO upgrade_fixture_rows(id,value) VALUES(?,?)").run(
        "second",
        "A",
      );
    },
  },
  services: {
    order: 100,
    create(store: EnvironmentStore) {
      return { upgradeCoordinator: new UpgradeCoordinator(store.writer.stateDirectory) };
    },
  },
};

import { markStartupDetail } from "../store/writer-startup-timing";
const sessionTables = `CREATE TABLE IF NOT EXISTS codex_bindings(thread TEXT NOT NULL,epoch INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(thread,epoch)); CREATE TABLE IF NOT EXISTS round_stops(thread TEXT NOT NULL,command TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(thread,command)); CREATE TABLE IF NOT EXISTS thread_session_changes(thread TEXT PRIMARY KEY,changed TEXT NOT NULL);`;
import type { StoreFeature } from "../store/store";
export const sessions = {
  schema: {
    order: 30,
    run(db) {
      db.exec(sessionTables);
      markStartupDetail("db.sessions");
    },
  },
} satisfies StoreFeature;

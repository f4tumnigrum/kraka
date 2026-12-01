import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { HostInstanceIdSchema } from "@kraka/protocol";
import { removeFixtureState } from "../../../../tools/fixtures/shared/replay-process";
import { openStore } from "../store-features/composition";
import { openWriter } from "./writer";
import * as registry from "../store-features/registry";

// What opening the store does with its features, written down as it is: which hooks run, in
// which order, on a fresh database, on one opened again, and on one still in the first format.

type Hook = {
  order: number;
  run?: (...args: never[]) => unknown;
  create?: (...args: never[]) => unknown;
};
type Feature = Partial<Record<"schema" | "services" | "initialize", Hook>>;

/** Records every hook call of every registered feature, and each service a feature creates, until `stop` is called. */
function recordHooks() {
  const calls: string[] = [];
  const created: string[] = [];
  const undo: (() => void)[] = [];
  for (const [name, feature] of Object.entries(registry) as [string, Feature][])
    for (const kind of ["schema", "services", "initialize"] as const) {
      const hook = feature[kind];
      if (!hook) continue;
      const method = kind === "services" ? "create" : "run";
      const original = hook[method] as (...args: unknown[]) => unknown;
      (hook as Record<string, unknown>)[method] = (...args: unknown[]) => {
        // The journal creates sync_meta: a schema hook that sees it ran after the journal opened.
        const journal =
          kind === "schema" &&
          (args[0] as Database).query("SELECT 1 FROM sqlite_master WHERE name='sync_meta'").get();
        calls.push(`${kind}${journal ? " after journal" : ""} ${name}`);
        const result = original.apply(hook, args);
        if (kind === "services") created.push(...Object.keys(result as object));
        return result;
      };
      undo.push(() => {
        (hook as Record<string, unknown>)[method] = original;
      });
    }
  return {
    calls,
    created,
    stop() {
      for (const restore of undo) restore();
    },
  };
}

const schemaBeforeJournal = [
  "workspaceMoves",
  "worktrees",
  "projects",
  "settings",
  "accountUsage",
  "sessions",
  "forceStops",
  "logins",
  "attachments",
  "children",
  "executorTools",
  "transitions",
  "delegation",
  "forgePulls",
  "nativeImports",
  "writing",
  "forgeIssues",
  "forgeReview",
  "workflows",
  "diff",
  "workspaceFiles",
  "rollbacks",
  "terminals",
  "publications",
  "forgeWatch",
];
const schemaAfterJournal = ["scheduledTasks", "todos", "search", "upgrades"];
const services = [
  "diff",
  "todos",
  "accountUsage",
  "captures",
  "forceStops",
  "logins",
  "attachments",
  "context",
  "children",
  "executorTools",
  "forge",
  "transitions",
  "delegation",
  "nativeImports",
  "workflows",
  "branches",
  "workspaceFiles",
  "forgePulls",
  "projects",
  "worktreeLifecycle",
  "forgeIssues",
  "forgeReview",
  "scheduledTasks",
  "workspaceMoves",
  "rollbacks",
  "terminals",
  "publications",
  "forgeWatch",
  "developmentPreviews",
  "search",
  "previewOperations",
  "upgrades",
];
const initialize = [
  "todos",
  "captures",
  "executors",
  "logins",
  "queues",
  "context",
  "workflows",
  "writing",
];
const serviceNames = [
  "gitPaths",
  "diffCleanup",
  "diffReads",
  "todos",
  "accountUsage",
  "quotaReads",
  "captures",
  "forceStops",
  "logins",
  "attachments",
  "context",
  "childTransfers",
  "executorTools",
  "forge",
  "transitionDriver",
  "transitionJobs",
  "delegation",
  "nativeImportHooks",
  "workflows",
  "branches",
  "workspaceFiles",
  "pulls",
  "projects",
  "worktreeLifecycle",
  "issues",
  "reviews",
  "scheduledTasks",
  "workspaceMoves",
  "rollbacks",
  "terminals",
  "publications",
  "pullEdits",
  "forgeWatch",
  "developmentPreviews",
  "search",
  "previewOperations",
  "upgradeCoordinator",
];
const freshOrder = [
  ...schemaBeforeJournal.map((name) => `schema ${name}`),
  ...schemaAfterJournal.map((name) => `schema after journal ${name}`),
  ...services.map((name) => `services ${name}`),
  ...initialize.map((name) => `initialize ${name}`),
];
// On a database opened before, the journal's tables already exist when the first hook runs.
const reopenedOrder = [
  ...[...schemaBeforeJournal, ...schemaAfterJournal].map((name) => `schema after journal ${name}`),
  ...services.map((name) => `services ${name}`),
  ...initialize.map((name) => `initialize ${name}`),
];

async function withState(run: (dir: string, open: () => ReturnType<typeof openStore>) => void) {
  const dir = mkdtempSync(join(tmpdir(), "kraka-store-order-"));
  try {
    const lock = await openWriter(
      dir,
      v.parse(HostInstanceIdSchema, crypto.randomUUID()),
      performance.now() + 1000,
    );
    if (lock.kind !== "writer") throw Error(lock.kind);
    try {
      run(dir, () => openStore(lock.lease));
    } finally {
      lock.close();
    }
  } finally {
    await removeFixtureState(dir);
  }
}
function opened(open: () => ReturnType<typeof openStore>) {
  const recorded = recordHooks();
  try {
    return { store: open(), calls: recorded.calls, created: recorded.created };
  } finally {
    recorded.stop();
  }
}
const header = (db: Database) =>
  JSON.parse(
    db.query<{ data: string }, []>("SELECT data FROM header WHERE id=1").get()?.data ?? "null",
  );
const tables = (db: Database) =>
  db
    .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all()
    .map((row) => row.name);

test("every registered feature has a place in the recorded order", () => {
  const hooked = (kind: "schema" | "services" | "initialize") =>
    Object.entries(registry as Record<string, Feature>)
      .filter(([, feature]) => feature[kind])
      .map(([name]) => name)
      .sort();
  expect(hooked("schema")).toEqual([...schemaBeforeJournal, ...schemaAfterJournal].sort());
  expect(hooked("services")).toEqual([...services].sort());
  expect(hooked("initialize")).toEqual([...initialize].sort());
  expect(Object.keys(registry)).toHaveLength(38);
}, 30000);

test(
  "a fresh open runs the schema hooks around the journal, then creates the services, then initializes",
  () =>
    withState((_dir, open) => {
      const { store, calls, created } = opened(open);
      try {
        expect(calls).toEqual(freshOrder);
        expect(Object.keys(store.services)).toEqual(serviceNames);
        // The services are merged by name, and a later one would replace an earlier one without a
        // word. No two features create the same name: every created name is one of the store's.
        expect(created).toEqual(serviceNames);
        expect(new Set(created).size).toBe(created.length);
        expect(store.captures).toBe(store.services.captures);
        expect(store.todos).toBe(store.services.todos);
        expect(store.gitPaths).toBe(store.services.gitPaths);
        expect(store.diffCleanup).toBe(store.services.diffCleanup);
        expect(store.diffReads).toBe(store.services.diffReads);
        expect(store.db.query("PRAGMA user_version").get()).toEqual({ user_version: 2 });
        expect(header(store.db)).toEqual({
          format: 2,
          ledger: [{ id: "input-attempts", from: 1, to: 2 }],
        });
      } finally {
        store.db.close(true);
      }
    }),
  60000,
);

test(
  "opening the same database again runs every hook again and changes neither the tables nor the header",
  () =>
    withState((_dir, open) => {
      const first = opened(open);
      const before = { tables: tables(first.store.db), header: header(first.store.db) };
      first.store.db.run("INSERT INTO queues VALUES('thread-kept','7')");
      first.store.db.close(true);
      const second = opened(open);
      try {
        expect(second.calls).toEqual(reopenedOrder);
        expect(Object.keys(second.store.services)).toEqual(serviceNames);
        expect(second.store.services.captures).not.toBe(first.store.services.captures);
        expect(tables(second.store.db)).toEqual(before.tables);
        expect(header(second.store.db)).toEqual(before.header);
        expect(second.store.db.query("PRAGMA user_version").get()).toEqual({ user_version: 2 });
        expect(
          second.store.db.query("SELECT version FROM queues WHERE thread='thread-kept'").get(),
        ).toEqual({
          version: "7",
        });
      } finally {
        second.store.db.close(true);
      }
    }),
  60000,
);

test(
  "a database in the first format is migrated in the open that finds it, and opens again unchanged",
  () =>
    withState((dir, open) => {
      // The first format, as openStore itself writes it before the input-attempts step.
      const old = new Database(join(dir, "environment.sqlite"), { create: true, strict: true });
      old.exec(`
CREATE TABLE header (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
CREATE TABLE receipts (position INTEGER PRIMARY KEY, actor TEXT NOT NULL, command TEXT NOT NULL, intent TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(actor, command));
CREATE TABLE projects (id TEXT PRIMARY KEY, environment TEXT NOT NULL, path TEXT NOT NULL, identity TEXT NOT NULL, data TEXT NOT NULL, directory TEXT NOT NULL, UNIQUE(environment,path));
CREATE TABLE threads (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE messages (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE rounds (id TEXT PRIMARY KEY, data TEXT NOT NULL, source TEXT NOT NULL);
CREATE TABLE deliveries (id TEXT PRIMARY KEY, round TEXT UNIQUE NOT NULL, pending INTEGER NOT NULL, frozen TEXT);
CREATE INDEX unfinished ON deliveries(round) WHERE pending=1;
`);
      old.run("PRAGMA user_version=1");
      old.run("INSERT INTO header VALUES(1,?)", [JSON.stringify({ format: 1, ledger: [] })]);
      old.run("INSERT INTO deliveries VALUES('delivery-kept','round-kept',0,NULL)");
      old.close(true);

      const migrated = opened(open);
      // The journal's tables are new in this open, so the hooks split around it as on a fresh one.
      expect(migrated.calls).toEqual(freshOrder);
      expect(migrated.store.db.query("PRAGMA user_version").get()).toEqual({ user_version: 2 });
      expect(header(migrated.store.db)).toEqual({
        format: 2,
        ledger: [{ id: "input-attempts", from: 1, to: 2 }],
      });
      // The step rebuilds the table without the UNIQUE on round, and keeps its rows.
      expect(migrated.store.db.query("SELECT * FROM deliveries").all()).toEqual([
        { id: "delivery-kept", round: "round-kept", pending: 0, frozen: null },
      ]);
      migrated.store.db.run("INSERT INTO deliveries VALUES('delivery-second','round-kept',0,NULL)");
      const after = { tables: tables(migrated.store.db), header: header(migrated.store.db) };
      expect(after.tables).toContain("queues");
      expect(after.tables).not.toContain("first_deliveries");
      migrated.store.db.close(true);

      const again = opened(open);
      try {
        expect(again.calls).toEqual(reopenedOrder);
        expect(tables(again.store.db)).toEqual(after.tables);
        expect(header(again.store.db)).toEqual(after.header);
        expect(again.store.db.query("SELECT count(*) AS n FROM deliveries").get()).toEqual({
          n: 2,
        });
      } finally {
        again.store.db.close(true);
      }
    }),
  60000,
);

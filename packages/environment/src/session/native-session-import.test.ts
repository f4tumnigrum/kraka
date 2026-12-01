import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  CommandIdSchema,
  ExecutorInstanceIdSchema,
  HostInstanceIdSchema,
  NativeSessionIdSchema,
  PrincipalIdSchema,
  type NativeSessionSource,
  type ProjectId,
} from "@kraka/protocol";
import type { NativeDiscoveredMessage, NativeDiscoveryPage } from "../executor/adapter-services";
import type { LocalActor } from "../store/command-receipts";
import { registerProject } from "../project/project-register-command";
import { type EnvironmentStore } from "../store/store";
import { openStore } from "../store-features/composition";
import {
  NativeSessionImports,
  nativeSourceKey,
  readNativeImportForThread,
  type NativeHistoryHost,
  type NativeHistoryInstance,
} from "./native-session-import";
import { planSession } from "./session-preview";
import { orderRows, visibleThreadRows } from "../thread/thread-pass";
import { readImportedSessionSource } from "./session-source";
import { openWriter } from "../store/writer";
import { settled } from "../../../../tools/fixtures/shared/settled";

const instanceId = v.parse(ExecutorInstanceIdSchema, "codex-main");
const command = (id: string) => v.parse(CommandIdSchema, id);
const native = (id: string) => v.parse(NativeSessionIdSchema, id);
const model = { id: "model-a", options: {} };
type Native = {
  id: string;
  directory: string;
  file: string;
  messages: NativeDiscoveredMessage[];
};
type Call = { kind: "list" | "load" | "new" | "resume" | "prompt"; account: string; id?: string };

async function withStore<T>(
  dir: string,
  run: (store: EnvironmentStore, actor: LocalActor) => Promise<T>,
) {
  const lease = await openWriter(
    dir,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 5000,
  );
  if (lease.kind !== "writer") throw Error("Missing fixture writer");
  try {
    const store = openStore(lease.lease);
    try {
      return await run(store, {
        id: v.parse(PrincipalIdSchema, "owner"),
        environmentId: store.writer.environmentId,
        allows: () => true,
      });
    } finally {
      store.db.close(true);
    }
  } finally {
    lease.close();
  }
}
async function withFixture<T>(run: (root: string, state: string) => Promise<T>) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-s40-")));
  try {
    const state = join(root, "state");
    mkdirSync(state);
    return await run(root, state);
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
}
function project(store: EnvironmentStore, actor: LocalActor, realPath: string): ProjectId {
  const receipt = registerProject({
    transaction: store,
    actor,
    commandId: command(`register-${realPath}`),
    environmentId: actor.environmentId,
    realPath,
  });
  if (receipt.kind !== "accepted" || receipt.result.kind !== "projectRegistered")
    throw Error("Missing fixture project");
  return receipt.result.project.id;
}
function fixtureHost(
  directory: string,
  sessions: Native[],
  options: {
    account?: () => string;
    history?: NativeHistoryInstance["history"];
    pageSize?: number;
    repeat?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  const account = options.account ?? (() => "account-a");
  const support = { kind: "native" } as const;
  const ready = { state: "yes", verifiedAt: 1 } as const;
  const size = options.pageSize ?? 50;
  const host: NativeHistoryHost = {
    async instance() {
      return {
        family: "codex",
        instanceId,
        displayName: "Fixture Codex",
        enabled: true,
        directory,
        history: options.history ?? support,
        resume: support,
        readiness: {
          configured: ready,
          installed: ready,
          authenticated: ready,
          model: ready,
          operation: ready,
        },
        permission: { ceiling: "edits", selected: "ask" },
        model,
        identity: { account: account(), continuationKey: "history-root" },
        startable: (mode) => (mode === "open" ? "modeOverCeiling" : "yes"),
        current: () => true,
        async discover({ cursor, session }) {
          const from = cursor === null ? 0 : Number(cursor);
          const counts = { account: account(), skipped: 0, scannedBytes: 64 };
          if (session === null) {
            calls.push({ kind: "list", account: account() });
            const page = sessions.slice(from, from + size);
            const value: NativeDiscoveryPage = {
              kind: "sessions",
              ...counts,
              sessions: page.map((s) => ({
                nativeSessionId: native(s.id),
                directory: s.directory,
                historySource: s.file,
                title: null,
                createdAt: 1_700_000_000_000,
                updatedAt: 1_700_000_100_000,
              })),
              next: options.repeat
                ? "0"
                : from + size < sessions.length
                  ? String(from + size)
                  : null,
            };
            return { kind: "ok", value };
          }
          calls.push({ kind: "load", account: account(), id: session });
          const found = sessions.find((s) => s.id === session);
          if (!found) return { kind: "rejected", reason: "notFound", message: null };
          return {
            kind: "ok",
            value: {
              kind: "messages",
              ...counts,
              session: {
                nativeSessionId: native(found.id),
                directory: found.directory,
                historySource: found.file,
                title: "Seeded conversation",
                createdAt: 1_700_000_000_000,
                updatedAt: 1_700_000_100_000,
              },
              messages: found.messages.slice(from, from + size),
              next: from + size < found.messages.length ? String(from + size) : null,
            },
          };
        },
      };
    },
  };
  return { host, calls };
}
const conversation: NativeDiscoveredMessage[] = [
  { id: "u-1", role: "user", text: "first question", at: 1_700_000_000_000 },
  { id: "a-1", role: "assistant", text: "first answer", at: 1_700_000_001_000 },
  { id: "u-2", role: "user", text: "second question", at: null },
];
function source(
  projectId: ProjectId,
  directory: string,
  file: string,
  account = "account-a",
): NativeSessionSource {
  return {
    projectId,
    instanceId,
    account,
    directory,
    historySource: file,
    nativeSessionId: native("session-1"),
  };
}
function accepted(receipt: { kind: string }) {
  const parsed = v.parse(
    v.object({ kind: v.literal("accepted"), result: v.object({ kind: v.string() }) }),
    receipt,
  );
  return parsed.result.kind;
}

test(
  "Two paths to one session import one thread",
  () =>
    withFixture(async (root, state) => {
      const directory = join(root, "project"),
        alias = join(root, "alias");
      mkdirSync(directory);
      symlinkSync(directory, alias, process.platform === "win32" ? "junction" : "dir");
      const file = join(root, "history.jsonl");
      await Bun.write(file, "seed");
      const seeded = [
        { id: "session-1", directory, file, messages: conversation },
        { id: "session-2", directory: join(root, "elsewhere"), file, messages: conversation },
      ];
      const outcome = await withStore(state, async (store, actor) => {
        const projectId = project(store, actor, directory);
        const { host } = fixtureHost(directory, seeded);
        const imports = new NativeSessionImports(store, host);
        const listed = await imports.listNativeSessions({
          principal: actor,
          commandId: command("list"),
          projectId,
          instanceId,
          cursor: null,
        });
        if (listed.kind !== "accepted" || listed.result.kind !== "nativeSessionsListed")
          throw Error("Missing listing");
        const listing = listed.result.listing;
        if (listing.kind !== "available") throw Error(listing.reason);
        // The other directory's record is never offered to this project.
        expect(listing.sessions.map((s) => String(s.source.nativeSessionId))).toEqual([
          "session-1",
        ]);
        expect(listing).toMatchObject({ coverage: "complete", skipped: 0, next: null });
        const arrived: string[] = [],
          committed: string[] = [];
        const both = Promise.withResolvers<void>();
        store.services.nativeImportHooks.beforeSourceInsert = async (_key, id) => {
          arrived.push(id);
          if (arrived.length === 2) both.resolve();
          await both.promise;
        };
        store.services.nativeImportHooks.committed = (key, threadId, version) => {
          committed.push(`${key}:${threadId}:${version}`);
        };
        const [canonical, aliased] = await Promise.all([
          imports.importNativeSession({
            principal: actor,
            commandId: command("import-canonical"),
            projectId,
            source: source(projectId, directory, file),
            expectedBinding: null,
          }),
          imports.importNativeSession({
            principal: actor,
            commandId: command("import-alias"),
            projectId,
            source: source(projectId, alias, file),
            expectedBinding: null,
          }),
        ]);
        expect(arrived.sort()).toEqual(["import-alias", "import-canonical"]);
        if (!canonical.imported || !aliased.imported) throw Error("Missing import result");
        expect(aliased.imported.threadId).toBe(canonical.imported.threadId);
        expect([canonical.imported.imported, aliased.imported.imported].sort()).toEqual([0, 3]);
        expect(aliased.imported.source).toEqual(canonical.imported.source);
        expect(committed).toHaveLength(2);
        expect(canonical.imported.continuation.choice).toEqual({
          kind: "nativeResume",
          nativeSessionId: native("session-1"),
        });
        // The same command with a changed payload is a conflict. The original replays unchanged.
        const changed = await imports.importNativeSession({
          principal: actor,
          commandId: command("import-canonical"),
          projectId,
          source: { ...source(projectId, directory, file), nativeSessionId: native("session-2") },
          expectedBinding: null,
        });
        expect(changed.receipt).toMatchObject({
          kind: "rejected",
          failure: { kind: "idConflict" },
        });
        const replayed = await imports.importNativeSession({
          principal: actor,
          commandId: command("import-canonical"),
          projectId,
          source: source(projectId, directory, file),
          expectedBinding: null,
        });
        expect(replayed.receipt).toEqual(canonical.receipt);
        return {
          threadId: canonical.imported.threadId,
          key: nativeSourceKey(canonical.imported.source),
        };
      });
      await withStore(state, async (store) => {
        const count = (table: string) =>
          store.db.query<{ n: number }, []>(`SELECT COUNT(*) n FROM ${table}`).get()?.n;
        expect(count("native_imports")).toBe(1);
        expect(count("threads")).toBe(1);
        expect(count("messages")).toBe(3);
        const saved = readNativeImportForThread(store, outcome.threadId);
        expect(saved?.key).toBe(outcome.key);
        expect(saved?.messages.map((m) => [m.nativeId, m.role, m.at])).toEqual([
          ["u-1", "user", 1_700_000_000_000],
          ["a-1", "assistant", 1_700_000_001_000],
          ["u-2", "user", null],
        ]);
        expect(saved?.source.directory).toBe(directory);
        // The thread shows the messages in the native order.
        const scope = {
          threadId: outcome.threadId,
          environmentId: store.writer.environmentId,
          canRead: () => true,
          timelineItems: false,
          protocolMinor: 1,
        };
        const shown = visibleThreadRows(scope, store.sync.read(scope, "test"))
          .rows.sort(orderRows)
          .flatMap(({ row }) => (row.objectType === "message" ? [row.value.text] : []));
        expect(shown).toEqual(conversation.map((m) => m.text));
      });
    }),
  30000,
);

test(
  "An account change invalidates a resume choice",
  () =>
    withFixture(async (root, state) => {
      const directory = join(root, "project");
      mkdirSync(directory);
      const file = join(root, "history.jsonl");
      await Bun.write(file, "seed");
      let account = "account-a";
      await withStore(state, async (store, actor) => {
        const projectId = project(store, actor, directory);
        const { host, calls } = fixtureHost(
          directory,
          [{ id: "session-1", directory, file, messages: conversation }],
          { account: () => account },
        );
        const imports = new NativeSessionImports(store, host);
        const first = await imports.importNativeSession({
          principal: actor,
          commandId: command("first"),
          projectId,
          source: source(projectId, directory, file),
          expectedBinding: null,
        });
        if (!first.imported) throw Error("Missing import");
        const threadId = first.imported.threadId;
        expect(first.imported.continuation.choice.kind).toBe("nativeResume");
        const saved = readImportedSessionSource(store, threadId);
        if (!saved) throw Error("Missing verified source");
        const preview = (identityAccount: string) =>
          planSession(
            store,
            actor,
            {
              threadId,
              sourceRoundId: null,
              targetInstanceId: instanceId,
              model,
              proposedInput: { text: "next", references: [], attachments: [] },
              expectedBinding: null,
            },
            {
              binding: null,
              source: { ...saved, live: false },
              target: {
                target: {
                  family: "codex",
                  instanceId,
                  account: identityAccount,
                  model,
                  configurationVersion: v.parse(v.pipe(v.string(), v.brand("ObjectVersion")), "1"),
                  capabilityVersion: 1,
                  catalogVersion: 1,
                  permission: { ceiling: "edits", selected: "ask" },
                },
                identity: {
                  family: "codex",
                  instanceId,
                  account: identityAccount,
                  continuationKey: "history-root",
                  checkout: directory,
                },
                canResume: true,
                modelChange: null,
                acceptsHandoff: false,
                acceptsInput: () => true,
                windowTokens: null,
              },
            },
            v.parse(v.pipe(v.string(), v.brand("SessionPreviewId")), "preview"),
          );
        expect(preview("account-a")).toMatchObject({
          kind: "resumeSession",
          nativeSessionId: "session-1",
        });
        // A second account prints the same session ID.
        account = "account-b";
        const before = calls.length;
        expect(preview("account-b")).toMatchObject({ kind: "reject", reason: "sourceUnavailable" });
        const again = await imports.importNativeSession({
          principal: actor,
          commandId: command("second"),
          projectId,
          source: source(projectId, directory, file),
          expectedBinding: null,
        });
        expect(again.imported).toMatchObject({
          threadId,
          imported: 0,
          continuation: { choice: { kind: "unavailable", reason: "identityChanged" } },
        });
        // The next message needs a newly authorized choice under the account that is signed in now.
        const fresh = await imports.importNativeSession({
          principal: actor,
          commandId: command("third"),
          projectId,
          source: source(projectId, directory, file, "account-b"),
          expectedBinding: null,
        });
        expect(fresh.imported?.threadId).not.toBe(threadId);
        expect(fresh.imported?.continuation.choice.kind).toBe("nativeResume");
        expect(calls.slice(before).some((c) => c.account === "account-a")).toBe(false);
        expect(
          calls.some((c) => c.kind === "resume" || c.kind === "prompt" || c.kind === "new"),
        ).toBe(false);
      });
    }),
  30000,
);

test(
  "A peer can resume without listing history",
  () =>
    withFixture(async (root, state) => {
      const directory = join(root, "project");
      mkdirSync(directory);
      await withStore(state, async (store, actor) => {
        const projectId = project(store, actor, directory);
        const reason =
          "The peer resumes sessions but advertises neither session/list nor session/load.";
        const { host, calls } = fixtureHost(directory, [], {
          history: { kind: "unsupported", reason },
        });
        const imports = new NativeSessionImports(store, host);
        const listed = await imports.listNativeSessions({
          principal: actor,
          commandId: command("list"),
          projectId,
          instanceId,
          cursor: null,
        });
        expect(accepted(listed)).toBe("nativeSessionsListed");
        expect(listed).toMatchObject({
          result: { listing: { kind: "unavailable", reason: "resumeOnly", detail: reason } },
        });
        const refused = await imports.importNativeSession({
          principal: actor,
          commandId: command("import"),
          projectId,
          source: source(projectId, directory, join(root, "absent.jsonl")),
          expectedBinding: null,
        });
        expect(refused.receipt).toMatchObject({
          kind: "rejected",
          failure: { kind: "invalidState" },
        });
        expect(calls).toEqual([]);
        expect(store.db.query("SELECT 1 FROM threads").get()).toBeNull();
      });
    }),
  30000,
);

test(
  "A scan stops at its bounds and at a repeated cursor",
  () =>
    withFixture(async (root, state) => {
      const directory = join(root, "project");
      mkdirSync(directory);
      const file = join(root, "history.jsonl");
      await Bun.write(file, "seed");
      const long = Array.from({ length: 206 }, (_, i) => ({
        id: `m-${i}`,
        role: i % 2 ? ("assistant" as const) : ("user" as const),
        // One reply is larger than a subscription page can carry.
        text: i === 205 ? "x".repeat(60_000) : `text ${i}`,
        at: i,
      }));
      const many = Array.from({ length: 130 }, (_, i) => ({
        id: i === 0 ? "session-1" : `bulk-${i}`,
        directory,
        file,
        messages: i === 0 ? long : conversation,
      }));
      await withStore(state, async (store, actor) => {
        const projectId = project(store, actor, directory);
        const imports = new NativeSessionImports(store, fixtureHost(directory, many).host);
        const list = async (cursor: string | null, host = imports) => {
          const receipt = await host.listNativeSessions({
            principal: actor,
            commandId: command(`list-${cursor}`),
            projectId,
            instanceId,
            cursor,
          });
          if (receipt.kind !== "accepted" || receipt.result.kind !== "nativeSessionsListed")
            throw Error("Missing listing");
          if (receipt.result.listing.kind !== "available") throw Error("Unavailable listing");
          return receipt.result.listing;
        };
        const first = await list(null);
        expect(first.sessions).toHaveLength(100);
        expect(first.coverage).toBe("partial");
        if (!first.next) throw Error("Missing continuation cursor");
        const rest = await list(first.next);
        expect(rest.sessions).toHaveLength(30);
        expect(rest).toMatchObject({ coverage: "complete", next: null });
        expect(
          await imports.listNativeSessions({
            principal: actor,
            commandId: command("foreign"),
            projectId,
            instanceId,
            cursor: "bm90LW1pbmU",
          }),
        ).toMatchObject({ kind: "rejected", failure: { kind: "cursorExpired" } });
        const looping = new NativeSessionImports(
          store,
          fixtureHost(directory, many, { repeat: true }).host,
        );
        expect(await list(null, looping)).toMatchObject({ coverage: "partial", next: null });
        const imported = await imports.importNativeSession({
          principal: actor,
          commandId: command("bounded"),
          projectId,
          source: source(projectId, directory, file),
          expectedBinding: null,
        });
        expect(imported.imported).toMatchObject({
          imported: 200,
          history: { coverage: "partial", omitted: 6 },
        });
        const saved =
          imported.imported && readNativeImportForThread(store, imported.imported.threadId);
        expect(saved?.messages[0]?.nativeId).toBe("m-5");
        expect(saved?.messages.at(-1)?.nativeId).toBe("m-204");
      });
    }),
  30000,
);

test(
  "A crash before the commit leaves no partial import",
  () =>
    withFixture(async (root, state) => {
      const directory = join(root, "project");
      mkdirSync(directory);
      const file = join(root, "history.jsonl");
      await Bun.write(file, "seed");
      const seeded = [{ id: "session-1", directory, file, messages: conversation }];
      const projectId = await withStore(state, async (store, actor) => {
        const id = project(store, actor, directory);
        const imports = new NativeSessionImports(store, fixtureHost(directory, seeded).host);
        store.beforeCommit = (method) => {
          if (method === "executor.importNativeSession") throw Error("crash before commit");
        };
        expect(
          await settled(
            imports.importNativeSession({
              principal: actor,
              commandId: command("crashed"),
              projectId: id,
              source: source(id, directory, file),
              expectedBinding: null,
            }),
          ),
        ).toThrow("crash before commit");
        return id;
      });
      await withStore(state, async (store, actor) => {
        for (const table of ["native_imports", "native_import_messages", "threads", "messages"])
          expect(store.db.query(`SELECT 1 FROM ${table}`).get()).toBeNull();
        const imports = new NativeSessionImports(store, fixtureHost(directory, seeded).host);
        const retried = await imports.importNativeSession({
          principal: actor,
          commandId: command("crashed"),
          projectId,
          source: source(projectId, directory, file),
          expectedBinding: null,
        });
        expect(retried.imported?.imported).toBe(3);
      });
      // After the commit, the original command replays its receipt from the reopened store.
      await withStore(state, async (store, actor) => {
        const { host, calls } = fixtureHost(directory, seeded);
        const replayed = await new NativeSessionImports(store, host).importNativeSession({
          principal: actor,
          commandId: command("crashed"),
          projectId,
          source: source(projectId, directory, file),
          expectedBinding: null,
        });
        expect(replayed.imported?.imported).toBe(3);
        expect(calls).toEqual([]);
        expect(store.db.query<{ n: number }, []>("SELECT COUNT(*) n FROM messages").get()?.n).toBe(
          3,
        );
      });
    }),
  30000,
);

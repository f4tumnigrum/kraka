import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EnvironmentStore } from "@kraka/environment";
import {
  EXECUTOR_ENABLE_MINOR,
  PROTOCOL_FEATURES,
  LINK_FACTS_MINOR,
  type CommandReceipt,
} from "@kraka/protocol";
import { openAccessHost } from "../connection/access";
import { deviceSocket, localOwnerState, ownerAccess } from "../../testing/local-writer";
import { replayScriptExecutor } from "../../testing/replay-scripts";
import { startWriter } from "../host/writer-host";

const limit = 60_000;
type Receipt = CommandReceipt | { kind: "closed"; code: number };
const content = (text: string) => ({ text, references: [], attachments: [] });

function accepted(receipt: Receipt) {
  if (receipt.kind !== "accepted")
    throw Error(`Expected acceptance, got ${JSON.stringify(receipt)}`);
  return receipt.result as Record<string, unknown> & { kind: string };
}

async function until<T>(read: () => T | null | undefined | false, what: string): Promise<T> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw Error(`Timed out waiting for ${what}`);
    await Bun.sleep(10);
  }
}

async function open(
  state: ReturnType<typeof localOwnerState>,
  replay: ReturnType<typeof replayScriptExecutor>,
  restart = false,
) {
  let store: EnvironmentStore | undefined;
  const host = restart
    ? await openAccessHost(state.directory, {
        present: async () => true,
        approve: async () => true,
      })
    : (await ownerAccess(state.directory, state.privateKey)).host;
  const writer = await startWriter(state.directory, null, {
    options: { families: [replay.family], accessHost: host },
    probe: {
      opened(opened) {
        store = opened;
      },
    },
  });
  if (writer.kind !== "ready" || !store) throw Error("Expected an owned writer");
  const origin = new URL(writer.instance.endpoint.replace(/^ws/, "http")).origin;
  const client = await deviceSocket(origin, state.privateKey, LINK_FACTS_MINOR, PROTOCOL_FEATURES);
  return {
    store,
    client,
    origin,
    async close() {
      client.close();
      try {
        await writer.close();
      } finally {
        host.close();
      }
    },
  };
}

test(
  "a replay-script executor drives tools, approvals, stops, conversations and a queue, then restarts on the same state",
  async () => {
    const state = localOwnerState();
    const projectDirectory = join(state.directory, "project");
    mkdirSync(projectDirectory);
    let replay = replayScriptExecutor({ paceMs: 0 });
    let run = await open(state, replay);
    try {
      let client = run.client;
      const projectId = (
        accepted(
          await client.send("project.register", {
            realPath: realpathSync.native(projectDirectory),
          }),
        ).project as { id: string }
      ).id;
      expect(accepted(await client.send("executor.configure", replay.configure())).kind).toBe(
        "executorConfigured",
      );
      const refreshed = accepted(
        await client.send("executor.refresh", { projectId, instanceId: replay.instanceId }),
      );
      expect((refreshed.models as { models: { id: string }[] }).models.map((m) => m.id)).toContain(
        "replay-approval",
      );

      const round = (roundId: string) => {
        const row = run.store.db
          .query<{ data: string }, [string]>("SELECT data FROM rounds WHERE id=?")
          .get(roundId);
        return row ? (JSON.parse(row.data) as { attempt: { phase: { kind: string } } }) : null;
      };
      const finished = (roundId: string) =>
        until(
          () => round(roundId)?.attempt.phase.kind === "finished",
          `round ${roundId} to finish`,
        );
      const said = (threadId: string, text: string) =>
        run.store.db
          .query<{ n: number }, [string, string]>(
            "SELECT count(*) AS n FROM messages WHERE json_extract(data,'$.threadId')=? AND json_extract(data,'$.text')=?",
          )
          .get(threadId, text)?.n ?? 0;
      const start = async (scenario: string, text = "go") => {
        const model = replay.models[scenario];
        if (!model) throw Error(`No model for ${scenario}`);
        const started = accepted(
          await client.send("thread.start", {
            projectId,
            worktreeId: null,
            instanceId: replay.instanceId,
            model: { id: model, options: {} },
            content: content(text),
          }),
        );
        return started as { threadId: string; roundId: string; attemptId: string } & typeof started;
      };
      const openTodo = (threadId: string) =>
        until(
          () =>
            run.store.db
              .query<{ id: string }, [string]>(
                "SELECT id FROM todo_requests WHERE json_extract(data,'$.threadId')=? AND json_extract(data,'$.state.kind')='open'",
              )
              .get(threadId)?.id,
          "an open request",
        );

      const tools = await start("tool-turn");
      await finished(tools.roundId);
      expect(said(tools.threadId, "The marker was amber.")).toBe(1);
      expect(
        run.store.db
          .query<{ item: string }, [string]>(
            "SELECT call_id AS item FROM tool_activity_sources WHERE thread_id=? ORDER BY call_id",
          )
          .all(tools.threadId)
          .map((row) => row.item),
      ).toEqual(["sample-check", "sample-command", "sample-edit"]);

      for (const decision of ["allow", "deny"] as const) {
        const asked = await start("approval-turn");
        const todoRequestId = await openTodo(asked.threadId);
        accepted(
          await client.send("todo.decide", {
            threadId: asked.threadId,
            todoRequestId,
            decision: { kind: "approval", choiceKey: decision, decision, scope: "once" },
          }),
        );
        await finished(asked.roundId);
        expect(
          said(
            asked.threadId,
            decision === "allow" ? "The marker was coral." : "The command was not run.",
          ),
        ).toBe(1);
      }

      const asking = await start("question-task");
      accepted(
        await client.send("todo.answer", {
          threadId: asking.threadId,
          todoRequestId: await openTodo(asking.threadId),
          answers: [{ questionKey: "color", answer: "green" }],
        }),
      );
      await finished(asking.roundId);
      expect(said(asking.threadId, "The helper wrote the label.")).toBe(1);

      const long = await start("long-turn");
      await until(
        () => round(long.roundId)?.attempt.phase.kind === "working",
        "the long turn to work",
      );
      accepted(
        await client.send("round.stop", { threadId: long.threadId, attemptId: long.attemptId }),
      );
      await until(
        () => round(long.roundId)?.attempt.phase.kind !== "working",
        "the long turn to stop",
      );
      expect(said(long.threadId, "Cobalt and sky follow.")).toBe(0);

      const talk = await start("conversation");
      await finished(talk.roundId);
      const second = accepted(
        await client.send("input.send", { threadId: talk.threadId, content: content("again") }),
      );
      await finished(second.roundId as string);
      expect(said(talk.threadId, "The flag was cobalt.")).toBe(1);

      const queue = await start("queued-input");
      await until(
        () => round(queue.roundId)?.attempt.phase.kind === "working",
        "the first turn to work",
      );
      const queued = accepted(
        await client.send("input.send", { threadId: queue.threadId, content: content("green") }),
      );
      expect(round(queued.roundId as string)?.attempt.phase.kind).toBe("filed");
      await until(() => replay.release() > 0, "the held turn");
      await finished(queue.roundId);
      await finished(queued.roundId as string);
      expect(said(queue.threadId, "Switched to a green label.")).toBe(1);

      await run.close();
      replay = replayScriptExecutor({ paceMs: 0, scripts: ["conversation", "tool-turn"] });
      run = await open(state, replay, true);
      client = run.client;
      accepted(await client.send("executor.refresh", { projectId, instanceId: replay.instanceId }));
      const resumed = accepted(
        await client.send("input.send", {
          threadId: talk.threadId,
          content: content("after restart"),
        }),
      );
      await finished(resumed.roundId as string);
      expect(said(talk.threadId, "Saved the flag color cobalt.")).toBe(2);
    } finally {
      await run.close();
      rmSync(state.directory, { recursive: true, force: true });
    }
  },
  limit,
);

test(
  "an executor refreshes without a project from protocol minor 11 in a private empty directory",
  async () => {
    const state = localOwnerState();
    const replay = replayScriptExecutor({ paceMs: 0, scripts: ["tool-turn"] });
    const run = await open(state, replay);
    const older = await deviceSocket(
      run.origin,
      state.privateKey,
      LINK_FACTS_MINOR - 1,
      PROTOCOL_FEATURES,
    );
    try {
      accepted(await run.client.send("executor.configure", replay.configure()));
      const refresh = { projectId: null, instanceId: replay.instanceId };
      expect(await older.send("executor.refresh", refresh)).toMatchObject({
        kind: "rejected",
        failure: { kind: "unsupported" },
      });
      const refreshed = accepted(await run.client.send("executor.refresh", refresh));
      expect(refreshed).toMatchObject({
        kind: "executorRefreshed",
        models: { models: [{ id: "replay-tools" }] },
      });
      expect(readdirSync(join(state.directory, "executor-probe"))).toEqual([]);
      expect(
        await run.client.send("executor.refresh", { ...refresh, instanceId: "missing" }),
      ).toMatchObject({
        kind: "rejected",
        failure: { kind: "notFound" },
      });
    } finally {
      older.close();
      await run.close();
      rmSync(state.directory, { recursive: true, force: true });
    }
  },
  limit,
);

test(
  "the owner turns an instance off from minor 17: new threads are refused with the reason, its running round finishes and it stays off",
  async () => {
    const state = localOwnerState();
    const projectDirectory = join(state.directory, "project");
    mkdirSync(projectDirectory);
    const replay = replayScriptExecutor({ paceMs: 0, scripts: ["queued-input", "conversation"] });
    const run = await open(state, replay);
    const current = await deviceSocket(
      run.origin,
      state.privateKey,
      EXECUTOR_ENABLE_MINOR,
      PROTOCOL_FEATURES,
    );
    try {
      const projectId = (
        accepted(
          await current.send("project.register", {
            realPath: realpathSync.native(projectDirectory),
          }),
        ).project as { id: string }
      ).id;
      const configured = accepted(await current.send("executor.configure", replay.configure()));
      accepted(
        await current.send("executor.refresh", { projectId, instanceId: replay.instanceId }),
      );
      const start = (client: typeof current, scenario: string) =>
        client.send("thread.start", {
          projectId,
          worktreeId: null,
          instanceId: replay.instanceId,
          model: { id: replay.models[scenario], options: {} },
          content: content("go"),
        });
      const running = accepted(await start(current, "queued-input")) as unknown as {
        threadId: string;
        roundId: string;
      };
      const phase = (roundId: unknown) =>
        (
          JSON.parse(
            run.store.db
              .query<{ data: string }, [string]>("SELECT data FROM rounds WHERE id=?")
              .get(String(roundId))?.data ?? "null",
          ) as { attempt: { phase: { kind: string } } } | null
        )?.attempt.phase.kind;
      await until(() => phase(running.roundId) === "working", "the first turn to work");
      const off = { instanceId: replay.instanceId, enabled: false };
      expect(
        await run.client.send("executor.setEnabled", {
          ...off,
          expectedVersion: configured.version,
        }),
      ).toMatchObject({ kind: "rejected", failure: { kind: "unsupported" } });
      expect(
        await current.send("executor.setEnabled", { ...off, expectedVersion: "99" }),
      ).toMatchObject({ kind: "rejected", failure: { kind: "idConflict" } });
      expect(
        await current.send("executor.setEnabled", {
          ...off,
          instanceId: "missing",
          expectedVersion: "1",
        }),
      ).toMatchObject({ kind: "rejected", failure: { kind: "notFound" } });
      const turnedOff = accepted(
        await current.send("executor.setEnabled", { ...off, expectedVersion: configured.version }),
      );
      expect(turnedOff).toMatchObject({
        kind: "executorConfigured",
        instanceId: replay.instanceId,
      });
      expect(turnedOff.version).not.toBe(configured.version);
      expect(
        accepted(
          await current.send("executor.setEnabled", { ...off, expectedVersion: turnedOff.version }),
        ).version,
      ).toBe(turnedOff.version);
      const listed = accepted(await current.send("executor.list", {})) as unknown as {
        executors: { instanceId: string; enabled: boolean }[];
      };
      expect(listed.executors.find((e) => e.instanceId === replay.instanceId)?.enabled).toBe(false);
      expect(await start(current, "conversation")).toMatchObject({
        kind: "rejected",
        failure: { kind: "executorDisabled", instanceId: replay.instanceId },
      });
      expect(await start(run.client, "conversation")).toMatchObject({
        kind: "rejected",
        failure: { kind: "invalidState" },
      });
      const queued = accepted(
        await current.send("input.send", { threadId: running.threadId, content: content("green") }),
      );
      await until(() => replay.release() > 0, "the held turn");
      await until(() => phase(running.roundId) === "finished", "the running turn to finish");
      await until(() => phase(queued.roundId) === "finished", "the queued turn to finish");
      expect(accepted(await current.send("executor.recheck", { instanceId: null })).kind).toBe(
        "executorRecheck",
      );
      expect(
        (
          accepted(await current.send("executor.list", {})) as unknown as {
            executors: { instanceId: string; enabled: boolean }[];
          }
        ).executors.find((e) => e.instanceId === replay.instanceId)?.enabled,
      ).toBe(false);
      accepted(
        await current.send("executor.setEnabled", {
          instanceId: replay.instanceId,
          enabled: true,
          expectedVersion: turnedOff.version,
        }),
      );
      accepted(await start(current, "conversation"));
    } finally {
      current.close();
      await run.close();
      rmSync(state.directory, { recursive: true, force: true });
    }
  },
  limit,
);

test(
  "a replay script reports token usage, cost and the context window of each turn",
  async () => {
    const state = localOwnerState();
    const projectDirectory = join(state.directory, "project");
    mkdirSync(projectDirectory);
    const replay = replayScriptExecutor({ paceMs: 0, scripts: ["usage-turn"] });
    const run = await open(state, replay);
    try {
      const client = run.client;
      const projectId = (
        accepted(
          await client.send("project.register", {
            realPath: realpathSync.native(projectDirectory),
          }),
        ).project as { id: string }
      ).id;
      accepted(await client.send("executor.configure", replay.configure()));
      const refreshed = accepted(
        await client.send("executor.refresh", { projectId, instanceId: replay.instanceId }),
      );
      expect(refreshed).toMatchObject({
        models: { models: [{ id: "replay-usage", contextWindowTokens: 200000 }] },
      });
      const started = accepted(
        await client.send("thread.start", {
          projectId,
          worktreeId: null,
          instanceId: replay.instanceId,
          model: { id: replay.models["usage-turn"], options: {} },
          content: content("Note the color saffron."),
        }),
      ) as unknown as { threadId: string; roundId: string };
      const context = () =>
        JSON.parse(
          run.store.db
            .query<{ data: string }, [string]>("SELECT data FROM thread_contexts WHERE thread=?")
            .get(started.threadId)?.data ?? "null",
        ) as { usedTokens: number | null; windowTokens: number | null } | null;
      await until(() => context()?.usedTokens === 1650, "the first context report");
      expect(context()?.windowTokens).toBe(200000);
      const usage = accepted(
        await client.send("thread.readUsage", { threadId: started.threadId }),
      ) as unknown as {
        buckets: {
          scope: { kind: string };
          counters: Record<string, number | null>;
          amount: number | null;
        }[];
      };
      const round = usage.buckets.find((bucket) => bucket.scope.kind === "round");
      expect(round?.counters).toMatchObject({
        uncachedInput: 1200,
        cacheRead: 300,
        output: 150,
        reasoning: 40,
        total: 1650,
      });
      expect(round?.amount).toBe(0.0123);
      await until(
        () =>
          JSON.parse(
            run.store.db
              .query<{ data: string }, [string]>("SELECT data FROM rounds WHERE id=?")
              .get(started.roundId)?.data ?? "null",
          )?.attempt.phase.kind === "finished",
        "the first turn to finish",
      );
      accepted(
        await client.send("input.send", {
          threadId: started.threadId,
          content: content("Which color did I note?"),
        }),
      );
      await until(() => context()?.usedTokens === 150000, "the second context report");
    } finally {
      await run.close();
      rmSync(state.directory, { recursive: true, force: true });
    }
  },
  limit,
);

test(
  "a stub executable flips from signed out to ready on a re-check and seeds the recent folders",
  async () => {
    const state = localOwnerState();
    const outside = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-recent-")));
    const alpha = join(outside, "alpha");
    const beta = join(outside, "beta");
    mkdirSync(alpha);
    mkdirSync(join(beta, ".git"), { recursive: true });
    const replay = replayScriptExecutor({
      paceMs: 0,
      scripts: ["conversation"],
      stub: {
        directory: join(state.directory, "stub"),
        history: [
          { cwd: alpha, lastUsedAt: Date.now() - 1000 },
          { cwd: beta, lastUsedAt: Date.now() - 60_000 },
        ],
      },
    });
    const stub = replay.stub;
    if (!stub) throw Error("Expected a stub");
    const host = (await ownerAccess(state.directory, state.privateKey)).host;
    const writer = await startWriter(state.directory, null, {
      options: { families: [replay.family], accessHost: host, recentFoldersTemporary: [] },
    });
    if (writer.kind !== "ready") throw Error("Expected an owned writer");
    const origin = new URL(writer.instance.endpoint.replace(/^ws/, "http")).origin;
    const connect = () =>
      deviceSocket(
        origin,
        state.privateKey,
        EXECUTOR_ENABLE_MINOR,
        PROTOCOL_FEATURES,
        "kraka.thread.v1",
      );
    const clients = [await connect()];
    try {
      const client = clients[0];
      if (!client) throw Error("Missing client");
      accepted(await client.send("executor.configure", stub.configure()));
      type Listing = {
        instanceId: string;
        readiness: { authenticated: { state: string } } | null;
        setup?: { nextStep: { kind: string; command?: string | null } };
      };
      const listing = async (asker = client) =>
        (
          accepted(await asker.send("executor.list", {})) as unknown as { executors: Listing[] }
        ).executors.find((e) => e.instanceId === stub.instanceId);
      const settled = async (kind: string) => {
        const deadline = Date.now() + 15_000;
        for (;;) {
          const seen = await listing();
          if (seen?.setup?.nextStep.kind === kind) return seen;
          if (Date.now() > deadline) throw Error(`Timed out waiting for ${kind}`);
          await Bun.sleep(50);
        }
      };
      accepted(await client.send("executor.recheck", { instanceId: stub.instanceId }));
      const signedOut = await settled("signIn");
      expect(signedOut.readiness?.authenticated.state).toBe("no");
      expect(signedOut.setup?.nextStep.command).toBe(`${stub.executable} login`);
      stub.signIn();
      const second = await connect();
      clients.push(second);
      expect(
        accepted(await second.send("executor.recheck", { instanceId: stub.instanceId })),
      ).toMatchObject({
        started: true,
      });
      const ready = await settled("none");
      expect(ready.readiness?.authenticated.state).toBe("yes");
      const folders = accepted(await client.send("host.recentFolders", {})) as unknown as {
        folders: { path: string; exists: boolean; git: boolean }[];
      };
      expect(folders.folders.map((folder) => [folder.path, folder.exists, folder.git])).toEqual([
        [alpha, true, false],
        [beta, true, true],
      ]);
    } finally {
      for (const client of clients) client.close();
      try {
        await writer.close();
      } finally {
        host.close();
        rmSync(state.directory, { recursive: true, force: true });
        rmSync(outside, { recursive: true, force: true });
      }
    }
  },
  limit,
);

test(
  "a refreshed stub probe reads the sign-in file again instead of reporting the replay's ready state",
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "kraka-stub-refresh-"));
    try {
      const replay = replayScriptExecutor({
        paceMs: 0,
        scripts: ["conversation"],
        stub: { directory },
      });
      const stub = replay.stub;
      if (!stub) throw Error("Expected a stub");
      const registration = {
        ...stub.configure().registration,
        version: "1",
      } as unknown as Parameters<typeof replay.family.probe>[0];
      const scope = { now: Date.now, authorize: () => true };
      const first = await replay.family.probe(registration, directory, {}, scope);
      expect(first.declaration.readiness.authenticated.state).toBe("no");
      const again = await first.refresh(scope);
      expect(again.declaration.readiness.authenticated.state).toBe("no");
      stub.signIn();
      const signedIn = await again.refresh(scope);
      expect(signedIn.declaration.readiness.authenticated.state).toBe("yes");
      stub.signOut();
      expect((await signedIn.refresh(scope)).declaration.readiness.authenticated.state).toBe("no");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
  limit,
);

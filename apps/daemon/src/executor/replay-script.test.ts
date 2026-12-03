import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { EnvironmentStore } from "@kraka/environment";
import { PROTOCOL_FEATURES, LINK_FACTS_MINOR, type CommandReceipt } from "@kraka/protocol";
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

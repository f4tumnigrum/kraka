import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  PROJECT_THREAD_COUNTS_MINOR,
  PROTOCOL_FEATURES,
  type CommandReceipt,
} from "@kraka/protocol";
import { listenBrowserDaemon } from "../connection/browser-daemon";
import { deviceSocket, localOwnerState, ownerAccess } from "../../testing/local-writer";
import { replayScriptExecutor } from "../../testing/replay-scripts";

const limit = 120_000;
const entry = join(import.meta.dir, "../../testing/foreground-replay.ts");
type Host = { origin: string; close(): Promise<void> };
type Answer = CommandReceipt | { kind: "closed"; code: number };

async function foregroundHost(directory: string): Promise<Host> {
  const child = Bun.spawn([process.execPath, entry, "--state-dir", directory], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const errors = new Response(child.stderr).text();
  const decoder = new TextDecoder();
  let printed = "";
  const expired = setTimeout(() => child.kill(), limit - 10_000);
  for await (const chunk of child.stdout) {
    printed += decoder.decode(chunk, { stream: true });
    if (printed.includes('"kind":"ready"')) break;
  }
  const ready = printed.split("\n").find((line) => line.includes('"kind":"ready"'));
  if (!ready) {
    clearTimeout(expired);
    throw Error(`The foreground host ended before it was ready: ${await errors}`);
  }
  const endpoint: string = JSON.parse(ready).publication.endpoint;
  return {
    origin: new URL(endpoint.replace(/^ws/, "http")).origin,
    async close() {
      clearTimeout(expired);
      child.stdin.write("stop-owned\n");
      await child.stdin.end();
      await child.exited;
    },
  };
}
async function browserDaemon(directory: string): Promise<Host> {
  const daemon = await listenBrowserDaemon(
    directory,
    { host: "127.0.0.1", port: 0 },
    { families: [replayScriptExecutor({ paceMs: 20 }).family] },
  );
  return { origin: daemon.ready.origin, close: daemon.shutdown };
}

const summary = (answer: Answer) =>
  answer.kind === "closed"
    ? `closed ${answer.code}`
    : answer.kind === "accepted"
      ? `accepted ${answer.result.kind}`
      : answer.kind === "rejected"
        ? `rejected ${answer.failure.kind}`
        : answer.kind;
const content = (text: string) => ({ text, references: [], attachments: [] });

async function until<T>(read: () => T | null | undefined, what: string): Promise<T> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw Error(`Timed out waiting for ${what}`);
    await Bun.sleep(25);
  }
}

async function webFlow(start: (directory: string) => Promise<Host>) {
  const state = localOwnerState();
  const project = join(state.directory, "project");
  mkdirSync(project);
  (await ownerAccess(state.directory, state.privateKey)).host.close();
  const host = await start(state.directory).catch((error) => {
    rmSync(state.directory, { recursive: true, force: true });
    throw error;
  });
  const replay = replayScriptExecutor();
  const db = new Database(join(state.directory, "environment.sqlite"), { readonly: true });
  const session = await deviceSocket(
    host.origin,
    state.privateKey,
    PROJECT_THREAD_COUNTS_MINOR,
    PROTOCOL_FEATURES,
    "kraka.thread.v1",
  );
  const seen: [string, string][] = [];
  async function send(method: string, payload: unknown) {
    const answer = (await session.send(method, payload)) as Answer;
    seen.push([method, summary(answer)]);
    return answer;
  }
  const result = <T>(answer: Answer) => {
    if (answer.kind !== "accepted") throw Error(`Refused: ${JSON.stringify(seen)}`);
    return answer.result as T;
  };
  const phase = (roundId: string) =>
    (
      JSON.parse(
        db.query<{ data: string }, [string]>("SELECT data FROM rounds WHERE id=?").get(roundId)
          ?.data ?? "null",
      ) as { attempt: { phase: { kind: string } } } | null
    )?.attempt.phase.kind;
  const finished = (roundId: string) =>
    until(() => phase(roundId) === "finished", `round ${roundId} to finish`);
  const openTodo = (threadId: string) =>
    until(
      () =>
        db
          .query<{ id: string }, [string]>(
            "SELECT id FROM todo_requests WHERE json_extract(data,'$.threadId')=? AND json_extract(data,'$.state.kind')='open'",
          )
          .get(threadId)?.id,
      "an open approval",
    );
  try {
    await send("project.list", {});
    const registered = result<{ project: { id: string } }>(
      await send("project.register", { realPath: realpathSync.native(project) }),
    );
    const projectId = registered.project.id;
    await send("executor.configure", replay.configure());
    await send("executor.list", {});
    await send("executor.refresh", { projectId, instanceId: replay.instanceId });
    const startThread = async (scenario: string, text: string) =>
      result<{ threadId: string; roundId: string; attemptId: string }>(
        await send("thread.start", {
          projectId,
          worktreeId: null,
          instanceId: replay.instanceId,
          requestedMode: "ask",
          model: { id: replay.models[scenario], options: {} },
          content: content(text),
        }),
      );
    const talk = await startThread("conversation", "Save the flag color cobalt.");
    await finished(talk.roundId);
    await send("thread.readUsage", { threadId: talk.threadId });
    const again = result<{ roundId: string }>(
      await send("input.send", {
        threadId: talk.threadId,
        content: content("Which flag color did we save?"),
      }),
    );
    await finished(again.roundId);
    await send("thread.rename", { threadId: talk.threadId, title: "Flag color" });
    const asked = await startThread("approval-turn", "Run the marker command after approval.");
    await send("todo.decide", {
      threadId: asked.threadId,
      todoRequestId: await openTodo(asked.threadId),
      decision: { kind: "approval", choiceKey: "allow", decision: "allow", scope: "once" },
    });
    await finished(asked.roundId);
    const long = await startThread("long-turn", "Describe three shades of blue.");
    await until(() => phase(long.roundId) === "working", "the long turn to work");
    await send("round.stop", { threadId: long.threadId, attemptId: long.attemptId });
    await until(() => phase(long.roundId) !== "working", "the long turn to stop");
    return seen;
  } finally {
    session.close();
    db.close();
    await host.close();
    rmSync(state.directory, { recursive: true, force: true });
  }
}

test(
  "the web's work requests get the same answers from the foreground host and the browser daemon",
  async () => {
    const foreground = await webFlow(foregroundHost);
    const browser = await webFlow(browserDaemon);
    expect(foreground).toEqual(browser);
    expect(foreground.map(([method]) => method)).toEqual([
      "project.list",
      "project.register",
      "executor.configure",
      "executor.list",
      "executor.refresh",
      "thread.start",
      "thread.readUsage",
      "input.send",
      "thread.rename",
      "thread.start",
      "todo.decide",
      "thread.start",
      "round.stop",
    ]);
    expect(foreground.filter(([, answer]) => !answer.startsWith("accepted "))).toEqual([]);
  },
  limit,
);

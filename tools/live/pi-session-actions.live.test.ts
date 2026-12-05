// Live cases 3; exact names [
//   "1. Model settings and imported branch (J-2.4, J-6.5)",
//   "2. Reopening a file cannot revive its approval (S-EXEC-024)",
//   "3. Manual compact and a fresh file (S-THREAD-029)"
// ]
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionBindings } from "@kraka/environment";
import type { ThreadId } from "@kraka/protocol";
import { commandId as command } from "../fixtures/shared/command-id";
import { buildPiPeer } from "@kraka/adapter-pi/testing";
import { openPiSessions, piModels, type PiSessions } from "../fixtures/pi/pi-session-daemon";
import { removeFixtureState } from "../fixtures/shared/replay-process";

let dir: string, peer: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "kraka-s46-peer-"));
  peer = await buildPiPeer(dir);
}, 120_000);
afterAll(async () => {
  if (dir) await removeFixtureState(dir);
}, 60_000);

const text = (value: string) => ({ text: value, attachments: [], references: [] });
type Watch = Awaited<ReturnType<PiSessions["watch"]>>;
const finished = (w: Watch, roundId: string, label: string) =>
  w.until(
    () => w.rounds().some((r) => r.id === roundId && r.attempt.phase.kind === "finished"),
    label,
  );
function round(w: Watch, roundId: string) {
  const found = w.rounds().find((r) => r.id === roundId);
  if (found?.attempt.phase.kind !== "finished") throw Error("Missing finished round");
  return { ...found, phase: found.attempt.phase };
}
const binding = (f: PiSessions, threadId: ThreadId) => {
  const saved = new SessionBindings(f.store, "").get(threadId);
  if (!saved?.nativeSessionId) throw Error("Missing session binding");
  return saved;
};

test("1. Model settings and imported branch (J-2.4, J-6.5)", async () => {
  const f = await openPiSessions(peer, ["forkRead"]);
  let ledger: Awaited<ReturnType<typeof f.close>> | undefined;
  try {
    const matrix = (
      await f.rpc(
        0,
        "executor.refresh",
        { projectId: f.projectId, instanceId: f.instances.first },
        "executorRefreshed",
      )
    ).snapshot?.matrix;
    expect(Object.keys(matrix ?? {})).toHaveLength(46);
    expect(matrix).toMatchObject({
      changeModel: { kind: "native" },
      setModelOptions: { kind: "native" },
      forkAtRound: { kind: "native" },
      rollbackRounds: {
        kind: "substitute",
        reason: expect.stringMatching(/forks before.*original branch and file are kept/),
      },
      startLogin: { kind: "unsupported" },
    });
    const listed = (instanceId: string) =>
      f.rpc(
        0,
        "executor.listNativeSessions",
        { projectId: f.projectId, instanceId, cursor: null },
        "nativeSessionsListed",
      );
    const other = (await listed(f.instances.second)).listing;
    expect(other).toMatchObject({ kind: "available", sessions: [] });
    const { listing } = await listed(f.instances.first);
    if (listing.kind !== "available") throw Error(listing.reason);
    const [row] = listing.sessions;
    if (!row) throw Error("Missing listed session");
    expect(String(row.source.nativeSessionId)).toBe(f.source.id);
    const imported = await f.rpc(
      0,
      "executor.importNativeSession",
      { projectId: f.projectId, source: row.source, expectedBinding: null },
      "nativeSessionImported",
    );
    expect(imported).toMatchObject({ imported: 6, skipped: 0 });
    expect(imported.continuation.choice).toEqual({
      kind: "nativeResume",
      nativeSessionId: row.source.nativeSessionId,
    });
    const threadId = imported.threadId;
    const texts = f.store.db
      .query<{ text: string }, [string]>(
        "SELECT json_extract(data,'$.text') text FROM messages WHERE json_extract(data,'$.threadId')=? ORDER BY rowid",
      )
      .all(threadId)
      .map((m) => m.text);
    expect(texts).toEqual([
      "first question",
      "first answer",
      "second question",
      "second answer",
      "third question",
      "third answer",
    ]);
    const w = await f.watch(threadId);
    const preview = async (model: { id: string; options: Record<string, string> }, input: string) =>
      (
        await f.rpc(
          0,
          "thread.previewSession",
          {
            threadId,
            sourceRoundId: null,
            targetInstanceId: f.instances.first,
            model,
            proposedInput: text(input),
            expectedBinding: new SessionBindings(f.store, "").get(threadId),
          },
          "sessionTransitionPreview",
        )
      ).preview;
    const transition = async (id: string) =>
      (
        await f.rpc(
          0,
          "thread.readSessionTransition",
          { threadId, operationId: command(id) },
          "sessionTransition",
        )
      ).transition;
    const switched = (id: string, previewId: string) =>
      f.rpc(0, "thread.switchSession", { previewId }, "sessionSwitchAccepted", command(id));
    const latest = () => {
      const last = w.rounds().at(-1);
      if (!last) throw Error("Missing round");
      return last;
    };

    const resume = await preview(piModels.chat, "turn Resumed answer.");
    if (resume.kind !== "resumeSession") throw Error(JSON.stringify(resume));
    await switched("resume", resume.id);
    await w.until(() => w.rounds().length === 1, "the resumed round");
    const first = latest();
    await finished(w, first.id, "the resumed round to finish");
    const resumed = round(w, first.id);
    expect(String(resumed.phase.root.sessionId)).toBe(f.source.id);
    const launches = () => f.rows().filter((r) => r.event === "launch" && r.args?.includes("rpc"));
    expect(launches().at(-1)?.args).toEqual(expect.arrayContaining(["--session", f.source.id]));
    const entry = (id: string | undefined) =>
      f.entries(f.source.file).find((e) => e.id !== undefined && e.id === id);
    const receipt = resumed.phase.receipt;
    if (!receipt) throw Error("Missing input receipt");
    expect(entry(receipt.itemId)).toMatchObject({ type: "message", parentId: "a3" });
    expect(await transition("resume")).toMatchObject({
      kind: "resumeSession",
      priorBinding: null,
      currentBinding: { nativeSessionId: f.source.id, epoch: 1 },
    });

    const reasoner = { id: piModels.reasoner, options: { thinkingLevel: "high" } };
    const change = await preview(reasoner, "turn Reasoned answer.");
    expect(change).toMatchObject({ kind: "changeModel", effectiveAt: "now" });
    const before = binding(f, threadId);
    await switched("model", change.id);
    await w.until(() => w.rounds().length === 2, "the round on the new model");
    const second = latest();
    await finished(w, second.id, "the round on the new model to finish");
    expect(await transition("model")).toEqual({
      kind: "changeModel",
      effectiveAt: "now",
      threadId,
      operationId: command("model"),
      target: expect.objectContaining({ model: reasoner }),
      priorBinding: before,
      currentBinding: { ...before, epoch: before.epoch + 1, attemptId: second.attempt.attemptId },
    });
    expect(f.frames("set_model")).toMatchObject([
      { provider: "other-provider", modelId: "sample-reasoner" },
    ]);
    expect(f.frames("set_thinking_level")).toMatchObject([{ level: "high" }]);
    expect(f.entries(f.source.file).filter((e) => e.type === "model_change")).toHaveLength(1);

    const unavailable = { id: piModels.reasoner, options: { thinkingLevel: "medium" } };
    const partial = await preview(unavailable, "turn Never sent.");
    expect(partial).toMatchObject({ kind: "changeModel" });
    const held = binding(f, threadId);
    const since = f.signals.items.length;
    await switched("level", partial.id);
    await f.step("stdinClosed", since);
    expect(await transition("level")).toMatchObject({
      kind: "changeModel",
      priorBinding: held,
      currentBinding: held,
      partial: {
        actual: { id: piModels.reasoner, options: { thinkingLevel: "off" } },
        reason: expect.stringContaining("thinking level"),
      },
    });
    expect(binding(f, threadId)).toEqual(held);
    expect(w.rounds()).toHaveLength(2);
    expect(f.frames("set_thinking_level").some((frame) => frame.level === "medium")).toBe(false);
    expect(f.frames("prompt").map((frame) => frame.message)).toEqual([
      "turn Resumed answer.",
      "turn Reasoned answer.",
    ]);

    const usage = await f.rpc(0, "thread.readUsage", { threadId }, "threadUsage");
    expect(usage.buckets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: { kind: "step", roundId: second.id, stepId: expect.any(String) },
          model: piModels.reasoner,
          counters: expect.objectContaining({ uncachedInput: 18, output: 5, total: 23 }),
          amount: 0.0004,
          currency: "USD",
          priceSource: "providerEstimated",
        }),
        expect.objectContaining({ scope: { kind: "session" }, priceSource: "providerEstimated" }),
      ]),
    );

    const secondEntry = round(w, second.id).phase.receipt?.itemId;
    const { fork: forked } = await f.rpc(
      0,
      "thread.fork",
      { sourceThreadId: threadId, sourceRoundId: first.id },
      "threadForked",
    );
    const child = await f.watch(forked.targetThreadId, 1);
    const forkedAt = f.signals.items.length;
    const input = await f.rpc(
      0,
      "input.send",
      { threadId: forked.targetThreadId, content: text("turn In the fork.") },
      "inputScheduled",
    );
    expect(input.roundId).toBe(forked.firstRoundId);
    expect(await f.step("forkRead", forkedAt)).toMatchObject({
      session: f.source.id,
      file: f.source.file,
      entry: secondEntry,
    });
    f.release("forkRead");
    await finished(child, input.roundId, "the forked round to finish");
    const childSession = binding(f, forked.targetThreadId).nativeSessionId;
    expect(childSession).not.toBe(held.nativeSessionId);
    const childEntries = f
      .entries(f.sessionFile(f.roots.first.sessions, String(childSession)))
      .map((e) => e.id);
    expect(childEntries).toContain(receipt.itemId);
    expect(childEntries).not.toContain(secondEntry);
    expect(childEntries).toContain(round(child, input.roundId).phase.receipt?.itemId);
    expect(binding(f, threadId)).toEqual(held);

    const root = f.store.db
      .query<{ directory: string; generation: string }, [string]>(
        "SELECT json_extract(data,'$.directory.directoryId') directory, json_extract(data,'$.directory.generation') generation FROM threads WHERE id=?",
      )
      .get(threadId);
    const settledSecond = round(w, second.id);
    const target = {
      threadId,
      directoryId: root?.directory,
      generation: root?.generation,
      roundId: second.id,
      attemptId: second.attempt.attemptId,
      captureId: settledSecond.phase.captureId,
      boundary: "before",
    };
    expect(
      await f.rpc(0, "checkpoint.previewRollback", { target, mode: "dialogue" }, "rollbackPreview"),
    ).toEqual({
      kind: "rollbackPreview",
      rewind: "verified",
      restoreFiles: false,
      maySubmit: true,
    });
    const sourceBytes = readFileSync(f.source.file, "utf8");
    const leaf = f.entries(f.source.file).at(-1)?.id;
    const forkAt = f.signals.items.length;
    await f.rpc(0, "checkpoint.rollbackDialogue", target, "checkpointRollback", command("rewind"));
    const fork = await f.step("forkRead", forkAt);
    expect(fork).toMatchObject({
      session: f.source.id,
      file: f.source.file,
      leaf,
      entry: settledSecond.phase.receipt?.itemId,
    });
    f.release("forkRead");
    await w.until(
      () => w.rollback(command("rewind"))?.dialogue.kind === "succeeded",
      "the rewind to settle",
    );
    const progress = async (part: "dialogue" | "files") =>
      (
        await f.rpc(
          0,
          "checkpoint.readRollbackPart",
          { threadId, operationId: command("rewind"), part },
          "checkpointRollback",
        )
      ).progress;
    expect((await progress("dialogue")).dialogue).toMatchObject({ kind: "succeeded" });
    expect((await progress("files")).files).toEqual({ kind: "notRequested" });
    const moved = binding(f, threadId);
    expect(moved.nativeSessionId).not.toBe(held.nativeSessionId);
    expect(f.frames("fork")).toMatchObject([{ entryId: secondEntry }, { entryId: secondEntry }]);
    expect(readFileSync(f.source.file, "utf8")).toBe(sourceBytes);
    expect(f.entries(f.source.file).map((e) => e.id)).toEqual(
      expect.arrayContaining(["x1", "x2", receipt.itemId, settledSecond.phase.receipt?.itemId]),
    );
    const branch = f.entries(f.sessionFile(f.roots.first.sessions, String(moved.nativeSessionId)));
    expect(branch.map((e) => e.id)).toContain(receipt.itemId);
    expect(branch.map((e) => e.id)).not.toContain(settledSecond.phase.receipt?.itemId);
    expect(branch.map((e) => e.id)).not.toContain("x1");
  } finally {
    ledger = await f.close();
  }
  expect(ledger.filter((r) => r.event === "nativeWrite")).toMatchObject([
    { action: "fork", count: 1 },
    { action: "fork", count: 1 },
  ]);
}, 180_000);

test("2. Reopening a file cannot revive its approval (S-EXEC-024)", async () => {
  const f = await openPiSessions(peer);
  let ledger: Awaited<ReturnType<typeof f.close>> | undefined;
  try {
    const started = await f.rpc(
      0,
      "thread.start",
      {
        projectId: f.projectId,
        worktreeId: null,
        instanceId: f.instances.first,
        model: piModels.chat,
        content: text("policy"),
      },
      "threadStarted",
    );
    const { threadId } = started;
    let w = await f.watch(threadId);
    const open = () => w.todos().find((t) => t.state.kind === "open");
    await w.until(() => !!open(), "the pending approval");
    const cached = open();
    if (!cached || cached.state.kind !== "open") throw Error("Missing approval");
    expect(cached.state.route).toMatchObject({ kind: "live", subject: "approval" });
    const old = binding(f, threadId);
    const [child] = f.rows().filter((r) => r.event === "uiRequest");
    if (!child) throw Error("Missing native approval");

    await f.restart();
    w = await f.watch(threadId, 1);
    await w.until(
      () =>
        w.rounds().some((r) => r.id === started.roundId && r.attempt.phase.kind === "endedEarly"),
      "the interrupted round to settle",
    );
    expect(w.rounds()[0]?.attempt.phase).toMatchObject({
      kind: "endedEarly",
      reason: "unknown",
      root: { sessionId: old.nativeSessionId, id: `weak:pi:1:${started.attemptId}` },
    });

    const next = await f.rpc(
      0,
      "input.send",
      { threadId, content: text("turn After the restart.") },
      "inputScheduled",
    );
    await finished(w, next.roundId, "the round after the restart");
    const reopened = binding(f, threadId);
    expect(reopened.nativeSessionId).toBe(old.nativeSessionId);
    expect(reopened.epoch).toBeGreaterThan(old.epoch);
    const launches = f.rows().filter((r) => r.event === "launch" && r.args?.includes("rpc"));
    expect(launches.at(-1)?.args).toEqual(
      expect.arrayContaining(["--session", String(old.nativeSessionId)]),
    );
    expect(launches.at(-1)?.pid).not.toBe(child.pid);

    const late = await f.receipt(0, "todo.decide", {
      threadId,
      todoRequestId: cached.id,
      decision: { kind: "approval", choiceKey: "allow", scope: "once", decision: "allow" },
    });
    expect(late).toMatchObject({
      kind: "rejected",
      failure: { kind: "todoChanged", current: { id: cached.id, state: { kind: "expired" } } },
    });
    expect(w.todos().filter((t) => t.state.kind === "open")).toEqual([]);
  } finally {
    ledger = await f.close();
  }
  expect(ledger.filter((r) => r.frame?.type === "extension_ui_response")).toEqual([]);
  expect(ledger.filter((r) => r.frame?.type === "prompt")).toHaveLength(2);
}, 180_000);

test("3. Manual compact and a fresh file (S-THREAD-029)", async () => {
  const f = await openPiSessions(peer, ["turnHeld", "compactEvent", "compactReply"]);
  let ledger: Awaited<ReturnType<typeof f.close>> | undefined;
  try {
    const started = await f.rpc(
      0,
      "thread.start",
      {
        projectId: f.projectId,
        worktreeId: null,
        instanceId: f.instances.first,
        model: piModels.chat,
        content: text("hold The ribbon color is jade."),
      },
      "threadStarted",
    );
    const { threadId } = started;
    const w = await f.watch(threadId),
      second = await f.watch(threadId, 1);
    await f.step("turnHeld");
    const original = binding(f, threadId);

    const sent = {
      threadId,
      instructions: "Retain the agreed ribbon color.",
    };
    const receipt = await f.receipt(0, "thread.compact", sent, command("compact"));
    if (receipt.kind !== "accepted" || receipt.result.kind !== "contextOperation")
      throw Error(JSON.stringify(receipt));
    const compact = receipt.result.operation;
    expect(compact).toMatchObject({
      action: "compact",
      threadId,
      version: "1",
      state: { kind: "accepted" },
    });
    const seen = (deliveryId: string, kind: string) =>
      second.until(
        () => second.operation(deliveryId)?.state.kind === kind,
        `operation ${kind}`,
        60_000,
      );
    await Promise.all([f.step("compactEvent"), f.step("compactReply")]);
    expect(f.frames("compact")).toMatchObject([
      { customInstructions: "Retain the agreed ribbon color." },
    ]);
    await seen(compact.deliveryId, "unknown");
    expect(second.operation(compact.deliveryId)).toMatchObject({
      version: "2",
      state: { kind: "unknown", acceptedAt: compact.state.acceptedAt },
    });
    f.release("compactReply", { times: 2 });
    await seen(compact.deliveryId, "completed");
    const completed = second.operation(compact.deliveryId);
    expect<unknown>(completed).toEqual({
      action: "compact",
      threadId,
      deliveryId: compact.deliveryId,
      version: "3",
      state: {
        kind: "completed",
        acceptedAt: compact.state.acceptedAt,
        completedAt: expect.any(Number),
        summary: "The ribbon color is jade.",
        firstKeptEntryId: "face0001",
      },
    });
    f.release("compactEvent", { automatic: true });
    await f.step("compactEventWritten");
    f.release("turnHeld");
    await finished(w, started.roundId, "the first round to finish");
    await finished(second, started.roundId, "the first round on the second client");
    expect(second.operation(compact.deliveryId)).toEqual(completed);
    expect(w.operation(compact.deliveryId)).toEqual(completed);
    expect(await f.receipt(0, "thread.compact", sent, command("compact"))).toEqual(receipt);
    expect(f.frames("compact")).toHaveLength(1);

    const reached = Promise.withResolvers<string>(),
      gate = Promise.withResolvers<void>();
    f.store.services.context.bindingCommitHeld = async (deliveryId) => {
      reached.resolve(deliveryId);
      await gate.promise;
    };
    const cleared = await f.rpc(0, "thread.clear", { threadId }, "contextOperation");
    const clear = cleared.operation;
    expect(clear).toMatchObject({ action: "clear", version: "1", state: { kind: "accepted" } });
    expect(clear.deliveryId).not.toBe(compact.deliveryId);
    expect(await reached.promise).toBe(clear.deliveryId);
    const [reset] = f.rows().filter((r) => r.event === "sessionSwitched");
    if (!reset) throw Error("Missing native reset");
    expect(reset).toMatchObject({ leaf: null });
    expect(reset.session).not.toBe(original.nativeSessionId);
    expect(f.frames("new_session")).toHaveLength(1);
    await seen(clear.deliveryId, "accepted");
    expect(second.operation(clear.deliveryId)).toMatchObject({ version: "1" });
    expect(binding(f, threadId)).toEqual(original);
    gate.resolve();
    await seen(clear.deliveryId, "completed");
    expect(second.operation(clear.deliveryId)).toMatchObject({
      version: "2",
      state: { acceptedAt: clear.state.acceptedAt, nativeSessionId: reset.session },
    });
    const fresh = binding(f, threadId);
    expect(String(fresh.nativeSessionId)).toBe(String(reset.session));
    expect(fresh.epoch).toBe(original.epoch + 1);

    const next = await f.rpc(
      0,
      "input.send",
      { threadId, content: text("turn Which color?") },
      "inputScheduled",
    );
    await finished(w, next.roundId, "the fresh-context round");
    const fresher = round(w, next.roundId);
    expect(fresher.freshContext).toBe(true);
    expect(String(fresher.phase.root.sessionId)).toBe(String(reset.session));
    const launches = f.rows().filter((r) => r.event === "launch" && r.args?.includes("rpc"));
    expect(launches.at(-1)).toMatchObject({
      cwd: f.project,
      args: expect.arrayContaining(["--session", String(reset.session)]),
    });
    const file = (id: unknown) => f.sessionFile(f.roots.first.sessions, String(id));
    expect(f.entries(file(reset.session)).map((e) => e.type)).toEqual(["message", "message"]);
    expect(readFileSync(file(reset.session), "utf8")).not.toContain("jade");
    expect(readFileSync(file(original.nativeSessionId), "utf8")).toContain("jade");
    expect(w.rounds().map((r) => r.id)).toEqual([started.roundId, next.roundId]);
    expect(readFileSync(file(reset.session), "utf8")).not.toContain("jade");

    const call = crypto.randomUUID();
    const toolAt = f.signals.items.length;
    const tooled = await f.rpc(
      0,
      "input.send",
      {
        threadId,
        content: text(
          `tool ${JSON.stringify({ tool: "inspectCheckout", commandId: call, payload: { threadId } })}`,
        ),
      },
      "inputScheduled",
    );
    const answered = await f.step("toolResult", toolAt);
    expect(answered).toMatchObject({ tool: "kraka_tool" });
    expect(JSON.parse(String(answered.text))).toMatchObject({ kind: "accepted", commandId: call });
    await finished(w, tooled.roundId, "the round that called a tool");
    const messages = f.store.db
      .query<{ text: string }, [string]>(
        "SELECT json_extract(data,'$.text') text FROM messages WHERE json_extract(data,'$.threadId')=? ORDER BY rowid",
      )
      .all(threadId)
      .map((m) => m.text);
    expect(messages).toEqual(
      expect.arrayContaining(["hold The ribbon color is jade.", "turn Which color?"]),
    );
  } finally {
    ledger = await f.close();
  }
  const writes = ledger.filter((r) => r.event === "nativeWrite");
  expect(writes).toMatchObject([
    { action: "compact", count: 1 },
    { action: "clear", count: 1 },
  ]);
}, 180_000);

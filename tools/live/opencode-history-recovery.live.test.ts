// Live cases 4; exact names [
//   "1. Recover the attached service (J-2.4, J-6.5)",
//   "2. Recover an owned service",
//   "3. History can promote an old observation",
//   "4. Recover a compact result and clear (S-THREAD-029)"
// ]
// Live junit opencode-history-recovery.xml
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nativeItem } from "@kraka/adapter-opencode/testing";
import {
  buildOpenCodePeer,
  models,
  openOpenCodeRecovery,
  type RecoveryFixture,
} from "../fixtures/opencode/opencode-recovery-daemon";
import { removeFixtureState } from "../fixtures/shared/replay-process";

let root: string, peer: string;
beforeAll(async () => {
  expect(Bun.version).toBe("1.4.5");
  root = await mkdtemp(join(tmpdir(), "kraka-s45-peer-"));
  peer = await buildOpenCodePeer(root);
}, 120_000);
afterAll(async () => {
  if (root) await removeFixtureState(root);
}, 60_000);

/** Each case gets its own state directory, project, peer and signed clients. */
async function run(owned: boolean, body: (f: RecoveryFixture) => Promise<void>) {
  const f = await openOpenCodeRecovery(peer, owned);
  try {
    await body(f);
  } finally {
    await f.close();
  }
}
/** A thread whose first round the service has received, with the native IDs the adapter froze. */
async function received(f: RecoveryFixture, text: string) {
  const t = await f.start(text);
  const { round, phase } = await f.round(0, t.roundId, "received");
  return {
    ...t,
    session: String(phase.proof.sessionId),
    item: String(phase.proof.itemId),
    deliveryId: round.attempt.deliveryId,
  };
}
/** The same thread once native history has named the execution that answers its input. */
async function working(f: RecoveryFixture, text: string, rootId: string) {
  const t = await received(f, text);
  expect(t.item).toBe(nativeItem(t.deliveryId));
  await f.execution("started", t.session, t.item, rootId);
  await f.round(0, t.roundId, "working");
  return t;
}
const notes = (f: RecoveryFixture, kind: string, session?: string) =>
  f.control.journal.items.filter(
    (n) => n.kind === kind && (session === undefined || n.sessionID === session),
  );
const reply = (id: string, parent: string, text?: string) => ({
  id,
  type: "assistant",
  parentID: parent,
  ...(text !== undefined && {
    parts: [{ type: "text", ordinal: 0, text }],
    time: { completed: Date.now() },
  }),
});
/** Ends the stream with a history page held, and returns once the adapter has resubscribed. */
async function interrupt(f: RecoveryFixture, session: string) {
  const attached = f.control.journal.items.length;
  const page = f.control.hold((n) => n.kind === "history" && n.sessionID === session);
  await f.peer.control("drop-streams", {});
  // The subscription is open again before the adapter asks for any history.
  const subscribed = await f.control.journal.until((n) => n.kind === "sseAttached", attached);
  const index = f.control.journal.items.indexOf(subscribed);
  // Every history read of this recovery comes after that subscription, and the first is held.
  await f.control.journal.until((n) => n.kind === "history" && n.sessionID === session, index);
  expect(
    f.control.journal.items
      .slice(attached, index)
      .some((n) => n.kind === "history" && n.sessionID === session),
  ).toBe(false);
  return page;
}

test(
  "1. Recover the attached service (J-2.4, J-6.5)",
  () =>
    run(false, async (f) => {
      const final = "The label is seed.";
      const t = await working(f, "Print seed and confirm the label.", "root-A");
      // The session was set to the instance default before its first prompt was sent.
      const journal = f.control.journal.items;
      const applied = journal.findIndex(
        (n) => n.kind === "modelApplied" && n.sessionID === t.session,
      );
      expect(journal[applied]?.id).toBe("model-a");
      expect(applied).toBeLessThan(journal.findIndex((n) => n.kind === "postSeen"));

      // Streaming starts, then the stream ends with the history page held.
      await f.peer.set({
        messages: { sessionID: t.session, append: true, rows: [reply("msg_sample_final", t.item)] },
      });
      const part = { assistantMessageID: "msg_sample_final", ordinal: 0 };
      await f.peer.emit("session.text.delta", t.session, { ...part, delta: "The label" });
      await f.wait(0, () => f.bodies(0, t.threadId).some((m) => m.text === "The label"), "delta");
      const page = await interrupt(f, t.session);
      // The final body arrives on both paths: the persisted record and the new stream.
      const state = await f.peer.state();
      await f.peer.set({
        messages: {
          sessionID: t.session,
          rows: (state.messages[t.session] ?? []).map((row) =>
            row.id === "msg_sample_final" ? reply("msg_sample_final", t.item, final) : row,
          ),
        },
      });
      await f.peer.emit("session.text.ended", t.session, { ...part, text: final });
      page.release();
      for (const index of [0, 1] as const) {
        await f.wait(
          index,
          () => f.bodies(index, t.threadId).some((m) => m.text === final),
          "recovered body",
        );
        await f.wait(
          index,
          () => f.observations(index).some((o) => o.category === "history"),
          "transient gap",
        );
        expect(f.bodies(index, t.threadId).map((m) => m.text)).toEqual([final]);
        const gaps = f.observations(index).filter((o) => o.category === "history");
        expect(gaps).toHaveLength(1);
        expect(gaps[0]).toMatchObject({
          assignment: { kind: "session" },
          redactedSummary: expect.stringContaining("streamed progress was missed"),
        });
      }

      // A tool of this round asks for approval. The request waits in the service's memory.
      const request = {
        id: "per_sample_shell",
        action: "shell",
        resources: ["printf seed"],
        source: { type: "tool", messageID: "msg_sample_final", id: "sample-call-seed" },
      };
      await f.peer.set({ permission: { ...request, sessionID: t.session } });
      await f.peer.emit("permission.asked", t.session, request);
      const open = (index: 0 | 1) =>
        f.todos(index).find((todo) => todo.threadId === t.threadId && todo.state.kind === "open");
      for (const index of [0, 1] as const) await f.wait(index, () => !!open(index), "request");
      const asked = open(0);
      if (!asked) throw Error("Missing live request");
      expect(asked).toMatchObject({
        body: { kind: "approval", tool: "command" },
        state: { route: { kind: "live", requestId: "per_sample_shell", sessionId: t.session } },
      });

      // The daemon restarts. The external service keeps running under the same identity.
      const before = f.binding(t.threadId);
      const service = journal.find((n) => n.kind === "ready");
      await f.restartWriter(t.threadId);
      expect(await (await fetch(f.peer.url + "/api/info")).json()).toMatchObject({
        pid: service?.pid,
        paths: { tmp: service?.service },
      });
      // The same attempt is taken back on that service. Nothing is dispatched or written again.
      const back = await f.round(0, t.roundId, "working");
      expect(back.round.attempt).toMatchObject({
        attemptId: t.attemptId,
        deliveryId: t.deliveryId,
        phase: { root: { id: "root-A" } },
      });
      expect(f.binding(t.threadId)?.epoch).toBeGreaterThan(before?.epoch ?? 0);
      expect((await f.peer.ledger()).map((row) => row.id)).toEqual([t.item]);
      // Both devices still read the one request they read before, and one of them answers it.
      for (const index of [0, 1] as const) expect(open(index)).toEqual(asked);
      const decision = { kind: "approval", choiceKey: "once", decision: "allow", scope: "once" };
      await f.rpc(
        1,
        "todo.decide",
        { threadId: t.threadId, todoRequestId: asked.id, decision },
        "todoAnswerStored",
      );
      for (const index of [0, 1] as const) {
        const answered = () => f.todos(index).find((todo) => todo.id === asked.id);
        await f.wait(
          index,
          () => {
            const state = answered()?.state;
            return state?.kind === "answered" && state.arrival.kind === "received";
          },
          "answer received",
        );
        expect(answered()?.state).toMatchObject({
          arrival: { proof: { sessionId: t.session, requestId: "per_sample_shell" } },
        });
      }
      // The service took this decision once. A second decision for the same request is refused.
      const replies = [
        {
          kind: "permission",
          id: "per_sample_shell",
          sessionID: t.session,
          verb: "reply",
          body: { decision: "once" },
        },
      ];
      expect((await f.peer.state()).replies).toEqual(replies);
      expect(
        await f.receipt(1, "todo.decide", {
          threadId: t.threadId,
          todoRequestId: asked.id,
          decision: { ...decision, choiceKey: "reject", decision: "deny" },
        }),
      ).toMatchObject({ kind: "rejected" });
      expect((await f.peer.state()).replies).toEqual(replies);
      expect(f.todos(0).filter((todo) => todo.threadId === t.threadId)).toHaveLength(1);

      // A second restart finds no request waiting, so the round is left for history to settle.
      await f.restartWriter(t.threadId);
      // The execution finished while nobody was listening. Only history says so.
      await f.execution("succeeded", t.session, t.item, "root-A", false);
      const next = await f.send(t.threadId, "Name a label for this saved orchard.");
      const ended = await f.round(0, t.roundId, "finished");
      expect(ended.round.attempt.phase).toMatchObject({ root: { id: "root-A" } });
      const second = await f.round(0, next.roundId, "received");
      expect(String(second.phase.proof.sessionId)).toBe(t.session);
      const resumed = f.binding(t.threadId);
      expect(resumed).toMatchObject({ nativeSessionId: t.session, family: "opencode" });
      expect(resumed?.epoch).toBeGreaterThan(before?.epoch ?? 0);
      expect(f.bodies(0, t.threadId).map((m) => m.text)).toEqual([final]);
      expect((await f.peer.ledger()).map((row) => [row.sessionID, row.payload.text])).toEqual([
        [t.session, "Print seed and confirm the label."],
        [t.session, "Name a label for this saved orchard."],
      ]);

      // The model-A request is in flight when the instance default becomes model B.
      const secondItem = String(second.phase.proof.itemId);
      await f.execution("started", t.session, secondItem, "root-B");
      await f.round(0, next.roundId, "working");
      await f.rpc(
        0,
        "executor.configure",
        { expectedVersion: "1", registration: f.registration(models.b) },
        "executorConfigured",
      );
      const other = await received(f, "Start a fresh orchard list.");
      const sessions = (await f.peer.state()).sessions;
      expect(sessions[t.session]).toMatchObject({ model: { id: "model-a", variant: null } });
      expect(sessions[other.session]).toMatchObject({ model: { id: "model-b", variant: "high" } });
      expect(notes(f, "modelApplied", t.session).map((n) => n.id)).toEqual(["model-a"]);
      expect(notes(f, "modelApplied", other.session).map((n) => n.id)).toEqual(["model-b#high"]);
      // Each prompt records the model its session had when the service took it.
      const taken = (await f.peer.state()).messages;
      const sent = (session: string) =>
        (taken[session] ?? []).filter((row) => row.type === "user").map((row) => row.model);
      expect(sent(t.session)).toEqual([
        { id: "model-a", variant: null },
        { id: "model-a", variant: null },
      ]);
      expect(sent(other.session)).toEqual([{ id: "model-b", variant: "high" }]);
      await f.execution("succeeded", t.session, secondItem, "root-B");
      await f.round(0, next.roundId, "finished");

      // The same address now serves another database. The thread cannot continue there.
      await f.execution("started", other.session, other.item, "root-C");
      await f.execution("succeeded", other.session, other.item, "root-C");
      await f.round(0, other.roundId, "finished");
      await f.restartPeer({ OPENCODE_DB: join(f.dir, "another.db.json") });
      await f.rpc(
        0,
        "executor.refresh",
        { projectId: f.projectId, instanceId: f.instanceId, force: true },
        "executorRefreshed",
      );
      const { preview } = await f.rpc(
        0,
        "thread.previewSession",
        {
          threadId: other.threadId,
          sourceRoundId: null,
          targetInstanceId: f.instanceId,
          model: models.b,
          proposedInput: f.content("Continue the list."),
          expectedBinding: f.binding(other.threadId),
        },
        "sessionTransitionPreview",
      );
      expect(preview).toMatchObject({ kind: "reject", reason: "sourceUnavailable" });
      expect((await f.peer.state()).sessions).toEqual({});
    }),
  180_000,
);

test(
  "2. Recover an owned service",
  () =>
    run(true, async (f) => {
      const old = "Amber.";
      const t = await working(f, "Name a label for this saved orchard.", "root-A");
      const first = f.control.journal.items.find((n) => n.kind === "ready");
      if (!first) throw Error("The owned service never reported");
      // A tool of this round asks for approval. The request lives in the service's memory.
      await f.peer.set({
        messages: { sessionID: t.session, append: true, rows: [reply("msg_sample_reply", t.item)] },
      });
      const request = {
        id: "per_sample_shell",
        sessionID: t.session,
        action: "shell",
        resources: ["printf seed"],
        source: { type: "tool", messageID: "msg_sample_reply", id: "sample-call-seed" },
      };
      await f.peer.set({ permission: request });
      const { sessionID: _, ...asked } = request;
      await f.peer.emit("permission.asked", t.session, asked);
      await f.wait(1, () => f.todos(1).some((todo) => todo.state.kind === "open"), "live request");
      const todo = f.todos(1).find((item) => item.state.kind === "open");
      expect(todo).toMatchObject({
        body: { kind: "approval", tool: "command" },
        state: { route: { kind: "live", requestId: "per_sample_shell", sessionId: t.session } },
      });
      // The service finishes and persists the reply. Nothing of it reaches the stream.
      const state = await f.peer.state();
      await f.peer.set({
        messages: {
          sessionID: t.session,
          rows: (state.messages[t.session] ?? []).map((row) =>
            row.id === "msg_sample_reply" ? reply("msg_sample_reply", t.item, old) : row,
          ),
        },
      });
      await f.execution("succeeded", t.session, t.item, "root-A", false);
      expect(f.bodies(0, t.threadId)).toEqual([]);

      const observeExit =
        process.platform === "win32"
          ? (await import("../fixtures/common/terminal-exit")).observeExit(first.pid, 20_000)
          : null;
      const since = f.control.journal.items.length;
      await f.restartWriter(t.threadId);
      // The original process is gone before anything is read again.
      if (observeExit) observeExit();
      else {
        await f.control.journal.until((n) => n.kind === "exit" && n.pid === first.pid);
        expect(() => process.kill(first.pid, 0)).toThrow();
      }
      const next = await f.send(t.threadId, "Start a fresh orchard list.");
      const second = await f.control.journal.until((n) => n.kind === "ready", since);
      expect(second.pid).not.toBe(first.pid);
      expect(second.service).not.toBe(first.service);
      expect(second.database).toBe(first.database ?? "");
      for (const index of [0, 1] as const) {
        await f.round(index, t.roundId, "finished");
        await f.wait(index, () => f.bodies(index, t.threadId).length > 0, "old text");
        expect(f.bodies(index, t.threadId).map((m) => m.text)).toEqual([old]);
        // The callback of the vanished process cannot be answered any more.
        await f.wait(
          index,
          () =>
            f.todos(index).some((item) => item.id === todo?.id && item.state.kind === "expired"),
          "expired callback",
        );
        expect(f.todos(index).find((item) => item.id === todo?.id)?.state).toEqual({
          kind: "expired",
          reason: "native session closed: not resumable",
        });
      }
      const resumed = await f.round(0, next.roundId, "received");
      expect(String(resumed.phase.proof.sessionId)).toBe(t.session);
      expect((await f.peer.ledger()).map((row) => row.payload.text)).toEqual([
        "Name a label for this saved orchard.",
        "Start a fresh orchard list.",
      ]);
      expect((await f.peer.state()).replies).toEqual([]);
    }),
  180_000,
);

test(
  "3. History can promote an old observation",
  () =>
    run(false, async (f) => {
      const text = "Amber orchard.";
      const t = await received(f, "Choose a short label for the orchard.");
      const part = { assistantMessageID: "msg_sample_reply_steer", ordinal: 0 };
      // History does not yet say whose message this is, so the final stays with the session.
      const event = await f.peer.emit("session.text.ended", t.session, { ...part, text });
      const find = (index: 0 | 1) =>
        f.observations(index).find((o) => o.source.sourceId === part.assistantMessageID);
      for (const index of [0, 1] as const) await f.wait(index, () => !!find(index), "session row");
      const before = find(0);
      if (!before) throw Error("Missing session row");
      expect(before).toMatchObject({
        version: "1",
        category: "content",
        assignment: { kind: "session" },
      });
      expect(f.bodies(0, t.threadId)).toEqual([]);

      const page = await interrupt(f, t.session);
      expect(find(0)).toEqual(before);
      // History now names the user item that message answers. The same event is delivered again.
      await f.peer.set({
        messages: {
          sessionID: t.session,
          append: true,
          rows: [reply(part.assistantMessageID, t.item, text)],
        },
      });
      await f.peer.emit("session.text.ended", t.session, { ...part, text }, event);
      page.release();
      for (const index of [0, 1] as const) {
        await f.wait(index, () => find(index)?.version === "2", "promoted row");
        expect<unknown>(find(index)).toEqual({
          ...before,
          version: "2",
          assignment: {
            kind: "attempt",
            attemptId: t.attemptId,
            relationship: { kind: "item", nativeItemId: part.assistantMessageID },
          },
        });
        expect(
          f.observations(index).filter((o) => o.source.sourceId === part.assistantMessageID),
        ).toHaveLength(1);
        await f.wait(index, () => f.bodies(index, t.threadId).length > 0, "recovered body");
        expect(f.bodies(index, t.threadId).map((m) => m.text)).toEqual([text]);
      }
      // Another writer's summary names only the session. It closes nothing.
      const summary = await f.peer.emit("session.compaction.ended", t.session, {
        reason: "manual",
        text: "A summary written for someone else.",
      });
      const foreign = (index: 0 | 1) =>
        f.observations(index).find((o) => o.source.sourceId === summary);
      for (const index of [0, 1] as const) {
        await f.wait(index, () => !!foreign(index), "unassigned summary");
        expect(foreign(index)).toMatchObject({ version: "1", assignment: { kind: "session" } });
      }
      expect(f.rounds(0).find((r) => r.id === t.roundId)?.attempt.phase.kind).toBe("received");
      expect<unknown>(find(0)?.version).toBe("2");
    }),
  120_000,
);

test(
  "4. Recover a compact result and clear (S-THREAD-029)",
  () =>
    run(false, async (f) => {
      const t = await working(f, "Name a label for this saved orchard.", "root-A");
      const compact = await f.rpc(
        0,
        "thread.compact",
        { threadId: t.threadId, instructions: null },
        "contextOperation",
      );
      expect(compact.operation).toMatchObject({
        action: "compact",
        version: "1",
        state: { kind: "accepted" },
      });
      const compactId = compact.operation.deliveryId,
        inputId = nativeItem(compactId),
        acceptedAt = compact.operation.state.acceptedAt;
      // The HTTP 200 names the queued native item, and the start names the same input.
      await f.control.journal.until((n) => n.kind === "compactSeen" && n.id === inputId);
      expect((await f.peer.state()).compactions).toEqual([{ id: inputId, sessionID: t.session }]);
      await f.peer.emit("session.compaction.started", t.session, {
        reason: "manual",
        inputID: inputId,
      });
      // A summary from another writer and an automatic one arrive. Neither names this input.
      const manual = await f.peer.emit("session.compaction.ended", t.session, {
        reason: "manual",
        text: "A summary written for someone else.",
      });
      const automatic = await f.peer.emit("session.compaction.ended", t.session, {
        reason: "auto",
        text: "An automatic summary.",
      });
      for (const index of [0, 1] as const)
        for (const source of [manual, automatic])
          await f.wait(
            index,
            () => f.observations(index).some((o) => o.source.sourceId === source),
            "summary as session activity",
          );
      // Observation is interrupted. The accepted delivery has no proof either way.
      const page = await interrupt(f, t.session);
      page.release();
      for (const index of [0, 1] as const)
        expect(
          await f.operation(
            index,
            compactId,
            (op) => op.state.kind === "unknown",
            "compact unknown",
          ),
        ).toMatchObject({ version: "2", state: { acceptedAt } });
      // History proves the original item finished. Reading it again changes nothing.
      await f.peer.set({
        messages: {
          sessionID: t.session,
          append: true,
          rows: [
            {
              id: inputId,
              type: "compaction",
              summary: "The orchard label is amber.",
              firstKeptID: t.item,
              time: { completed: Date.now() + 1000 },
            },
          ],
        },
      });
      await f.peer.emit("session.usage.updated", t.session, {});
      for (const index of [0, 1] as const)
        expect(
          await f.operation(index, compactId, (op) => op.state.kind === "completed", "compacted"),
        ).toMatchObject({
          version: "3",
          state: { summary: "The orchard label is amber.", firstKeptEntryId: t.item, acceptedAt },
        });
      const replay = await f.peer.emit("session.usage.updated", t.session, {});
      await f.wait(0, () => f.observations(0).some((o) => o.source.sourceId === replay), "replay");
      expect(
        Object.values(f.replica(0).cache.read().contextOperations ?? {}).filter(
          (op) => op.deliveryId === compactId,
        ),
      ).toMatchObject([{ version: "3", state: { kind: "completed" } }]);
      expect((await f.peer.state()).writes["compact:" + t.session]).toBe(1);

      // Clear needs a quiet thread.
      await f.execution("succeeded", t.session, t.item, "root-A");
      await f.round(0, t.roundId, "finished");
      const held = Promise.withResolvers<void>(),
        reached = Promise.withResolvers<string>();
      f.store.services.context.bindingCommitHeld = async (deliveryId) => {
        reached.resolve(deliveryId);
        await held.promise;
      };
      try {
        const clear = await f.rpc(0, "thread.clear", { threadId: t.threadId }, "contextOperation");
        const clearId = clear.operation.deliveryId,
          fresh = "ses_" + clearId.replaceAll("-", "");
        expect(await reached.promise).toBe(clearId);
        // One POST created the session under the ID allocated for this delivery.
        const created = await f.peer.state();
        expect(created.writes["session:" + fresh]).toBe(1);
        expect(created.sessions[fresh]).toMatchObject({ location: { directory: f.project } });
        expect(
          await f.operation(1, clearId, (op) => op.version === "1", "clear accepted"),
        ).toMatchObject({ action: "clear", state: { kind: "accepted" } });
        expect(f.binding(t.threadId)?.nativeSessionId).toBe(t.session as never);
        const prior = f.binding(t.threadId)?.epoch ?? 0;
        held.resolve();
        for (const index of [0, 1] as const)
          expect(
            await f.operation(index, clearId, (op) => op.state.kind === "completed", "cleared"),
          ).toMatchObject({ version: "2", state: { nativeSessionId: fresh } });
        expect(f.binding(t.threadId)).toMatchObject({ nativeSessionId: fresh, epoch: prior + 1 });

        const next = await f.send(t.threadId, "Start a fresh orchard list.");
        const round = await f.round(1, next.roundId, "received");
        expect(round.round.freshContext).toBe(true);
        expect(String(round.phase.proof.sessionId)).toBe(fresh);
        // A late event of the old session reaches nobody's new round.
        await f.peer.emit("session.execution.succeeded", t.session, {});
        const marker = await f.peer.emit("session.usage.updated", fresh, {});
        await f.wait(
          0,
          () => f.observations(0).some((o) => o.source.sourceId === marker),
          "marker",
        );
        expect(f.rounds(0).find((r) => r.id === next.roundId)?.attempt.phase.kind).toBe("received");
        const after = await f.peer.state();
        expect((after.messages[fresh] ?? []).map((row) => row.text)).toEqual([
          "Start a fresh orchard list.",
        ]);
        expect((after.messages[t.session] ?? []).some((row) => row.id === inputId)).toBe(true);
        expect(after.writes["session:" + fresh]).toBe(1);
        expect((await f.peer.ledger()).map((row) => [row.sessionID, row.payload.text])).toEqual([
          [t.session, "Name a label for this saved orchard."],
          [fresh, "Start a fresh orchard list."],
        ]);
      } finally {
        held.resolve();
        f.store.services.context.bindingCommitHeld = null;
      }
    }),
  180_000,
);

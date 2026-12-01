// Live cases 4; required groups ["1.", "2.", "3.", "4."]
import { expect, test } from "bun:test";
import type { ThreadId } from "@kraka/protocol";
import { accepted } from "../fixtures/common/writer-fixture";
import { runForceCase, type ForceCase } from "../fixtures/executor/force-stop";
import { settled } from "../fixtures/shared/settled";
import { dispatchObservationMs } from "../fixtures/common/observation";

type Client = ForceCase["client"];
type Started = Awaited<ReturnType<ForceCase["start"]>>;
const readStop = async (client: Client, threadId: ThreadId, stopCommandId: string) =>
  accepted(
    (await client.send("round.readStop", { threadId, stopCommandId })).receipt,
    "stopResult",
  );
const readForce = async (client: Client, threadId: ThreadId, forceCommandId: string) =>
  accepted(
    (await client.send("round.forceStopStatus", { threadId, forceCommandId })).receipt,
    "forceStop",
  );
const phase = async (client: Client, round: Started | { threadId: ThreadId; roundId: string }) => {
  const rows = (await client.readInputHistory(round.threadId, round.roundId)).rounds;
  if (!rows[0]) throw Error("Missing round " + round.roundId);
  return rows[0].attempt.phase;
};
/** Ask for an ordinary stop, see the native interrupt arrive, and wait for the writer to publish the timeout. */
async function unconfirmedStop(s: ForceCase, round: Started, stopCommandId: string) {
  const since = s.events.items.length;
  accepted(
    (
      await s.client.send(
        "round.stop",
        { threadId: round.threadId, attemptId: round.attemptId },
        stopCommandId,
      )
    ).receipt,
    "actionAccepted",
  );
  const hit = await s.event("interrupt-received", since, (e) => e.session === round.turn.session);
  expect(hit).toMatchObject({ handle: round.turn.handle, root: round.turn.root });
  await s.timedOut(stopCommandId);
  const stop = await readStop(s.client, round.threadId, stopCommandId);
  expect(stop).toMatchObject({
    disposition: "unconfirmed",
    stopCommandId,
    roundId: round.roundId,
    attemptId: round.attemptId,
    sessionId: round.turn.session,
    rootId: round.turn.root,
  });
  expect(stop.timedOutAt).toBeNumber();
  return stop;
}
const target = (round: Started, stopCommandId: string) => ({
  threadId: round.threadId,
  roundId: round.roundId,
  attemptId: round.attemptId,
  stopCommandId,
});
const ended = (s: ForceCase, round: { attemptId: string }) =>
  s.updates.until(
    (e) => e.kind === "round.ended" && e.attemptId === round.attemptId,
    0,
    dispatchObservationMs,
  );

test(
  "1. S-STATE-016 the real stop deadline leaves the round running, its stop unconfirmed and nothing forced",
  () =>
    runForceCase({ rate: 1, mode: "codex" }, async (s) => {
      const r = await s.start("interrupt");
      const stop = await unconfirmedStop(s, r, "stop-r");
      // The writer waited its real 15,000 ms deadline before it published the timeout.
      expect((stop.timedOutAt ?? 0) - (stop.dispatchedAt ?? 0)).toBeGreaterThanOrEqual(15000);
      expect(stop.reachedAt).toBeNull();
      const ledger = s.ledger();
      expect(ledger.forces).toEqual([]);
      expect(
        ledger.peer.filter((row) => row.handle === r.turn.handle).map((row) => row.event),
      ).not.toContain("exit");
      expect(s.exited(r.turn.handle)).toBe(false);
      expect(await phase(s.client, r)).toMatchObject({
        kind: "working",
        root: { id: stop.rootId },
      });
      // A second session finds the same outstanding stop and no force operation under its ID.
      const other = await s.connect();
      expect(await readStop(other, r.threadId, "stop-r")).toEqual(stop);
      expect(
        (
          await other.send("round.forceStopStatus", {
            threadId: r.threadId,
            forceCommandId: "stop-r",
          })
        ).receipt,
      ).toMatchObject({ kind: "rejected", failure: { kind: "notFound" } });
    }),
  45000,
);

test(
  "2. S-STATE-026 a finished round refuses a force with its saved identity while the next round runs untouched",
  () =>
    runForceCase({ rate: 100, mode: "codex" }, async (s) => {
      const a = await s.start("interrupt");
      const stop = await unconfirmedStop(s, a, "stop-a");
      s.action(a.turn.handle, "finish");
      expect(await ended(s, a)).toMatchObject({ outcome: "completed" });
      const since = s.events.items.length;
      const b = accepted((await s.input(a.threadId, "interrupt")).receipt, "inputScheduled");
      const turn = await s.event("turn", since);
      expect(turn.instance).not.toBe(a.turn.instance);
      await s.updates.until(
        (e) => e.kind === "round.started" && e.attemptId === b.attemptId,
        0,
        dispatchObservationMs,
      );

      const refused = (await s.client.send("round.forceStop", target(a, "stop-a"), "force-a"))
        .receipt;
      expect(refused).toMatchObject({ kind: "rejected", failure: { kind: "invalidState" } });
      const other = await s.connect();
      expect((await other.send("round.forceStop", target(a, "stop-a"), "force-a")).receipt).toEqual(
        refused,
      );
      // A keeps the outcome and the end time its executor reported.
      const settled = await phase(other, a);
      expect(["closing", "finished"]).toContain(settled.kind);
      expect(settled).toMatchObject({
        root: { id: stop.rootId },
        endedAt: 1767225603000,
        endTimeEvidence: { source: "executorReported", executorEndedAt: 1767225603000 },
      });
      expect(await readStop(other, a.threadId, "stop-a")).toMatchObject({
        disposition: "alreadyEnded",
        timedOutAt: stop.timedOutAt,
      });
      // B answers on its own process. It saw no interrupt, no signal and no force record.
      expect(s.exited(turn.handle)).toBe(false);
      expect(await phase(other, { threadId: a.threadId, roundId: b.roundId })).toMatchObject({
        kind: "working",
        root: { id: turn.root },
      });
      s.action(turn.handle, "finish");
      expect(await ended(s, b)).toMatchObject({ outcome: "completed" });
      const ledger = s.ledger();
      expect(ledger.forces).toEqual([]);
      expect(
        ledger.peer.filter((row) => row.handle === turn.handle).map((row) => row.event),
      ).not.toContain("turn/interrupt");
    }),
  45000,
);

test(
  "3. S-STATE-047 a child that serves another thread answers shared, names that thread and keeps serving it",
  () =>
    runForceCase({ rate: 100, mode: "shared" }, async (s) => {
      const r = await s.start("held"),
        neighbor = await s.start("neighbor");
      expect(neighbor.turn.handle).toBe(r.turn.handle);
      await unconfirmedStop(s, r, "stop-r");
      const caller = await s.connect();
      const first = (await caller.send("round.forceStop", target(r, "stop-r"), "force-r")).receipt;
      expect(accepted(first, "forceStop")).toMatchObject({
        forceCommandId: "force-r",
        stopCommandId: "stop-r",
        attemptId: r.attemptId,
        rootId: r.turn.root,
        dispatchedAt: null,
        outcome: null,
      });
      const view = await readForce(caller, r.threadId, "force-r");
      expect(view.dispatchedAt).toBeNumber();
      expect(view.outcome).toEqual({ kind: "shared", sharedWithThreadIds: [neighbor.threadId] });
      // A new session meets the same intent: the first receipt and the same progress.
      const again = await s.connect();
      expect((await again.send("round.forceStop", target(r, "stop-r"), "force-r")).receipt).toEqual(
        first,
      );
      expect(await readForce(again, r.threadId, "force-r")).toEqual(view);

      // The neighbor still gets a live answer from the shared process, then R does too.
      s.action(r.turn.handle, "finish " + neighbor.turn.session);
      expect(await ended(s, neighbor)).toMatchObject({ outcome: "completed" });
      expect(s.exited(r.turn.handle)).toBe(false);
      expect(await phase(again, r)).toMatchObject({ kind: "working" });
      s.action(r.turn.handle, "stop " + r.turn.session);
      expect(await ended(s, r)).toMatchObject({ outcome: "stopped" });
      expect((await phase(again, neighbor)).kind).not.toBe("interrupted");
      expect(await phase(again, r)).toMatchObject({ kind: "endedEarly", reason: "stopped" });

      const ledger = s.ledger();
      expect(ledger.forces).toMatchObject([
        {
          view: { forceCommandId: "force-r", outcome: { kind: "shared" } },
          process: { pid: r.turn.handle },
        },
      ]);
      expect(await readForce(again, r.threadId, "force-r")).toEqual(view);
    }),
  45000,
);

test(
  "4. An exclusive child is ended once; a lost force reply is recovered by the same command",
  () =>
    runForceCase({ rate: 100, mode: "lost-reply" }, async (s) => {
      const r = await s.start("interrupt");
      const stop = await unconfirmedStop(s, r, "stop-r");
      // The writer commits the command and drops the connection in place of the reply.
      expect(
        await settled(s.client.send("round.forceStop", target(r, "stop-r"), "force-r")),
      ).toThrow();
      await s.exit(r.turn.handle);
      const again = await s.connect();
      const first = (await again.send("round.forceStop", target(r, "stop-r"), "force-r")).receipt;
      expect(accepted(first, "forceStop")).toMatchObject({
        forceCommandId: "force-r",
        stopCommandId: "stop-r",
        rootId: r.turn.root,
        dispatchedAt: null,
        outcome: null,
      });
      // The peer's socket closed with its process. The writer records the exit a moment later.
      let view = await readForce(again, r.threadId, "force-r");
      for (
        const deadline = performance.now() + 5000;
        view.outcome?.kind !== "killed" && performance.now() < deadline;
      )
        view = await readForce(again, r.threadId, "force-r");
      expect(view.dispatchedAt).toBeNumber();
      if (view.outcome?.kind !== "killed") throw Error("Expected a confirmed exit");
      const { exitedAt } = view.outcome;
      expect((await again.send("round.forceStop", target(r, "stop-r"), "force-r")).receipt).toEqual(
        first,
      );

      // One saved dispatch names the process the test saw start and exit.
      const ledger = s.ledger();
      expect(ledger.forces).toHaveLength(1);
      expect(ledger.forces[0]).toMatchObject({
        view: { forceCommandId: "force-r", outcome: view.outcome },
        process: { pid: r.turn.handle },
      });
      const native = ledger.peer.filter((row) => row.handle === r.turn.handle).map((e) => e.event);
      expect(native.filter((name) => name === "turn/interrupt")).toHaveLength(1);
      expect(native).not.toContain("exit");

      // The exit is recorded as this attempt's interruption. No native end time is invented.
      const interrupted = await phase(again, r);
      expect(interrupted).toMatchObject({
        kind: "interrupted",
        root: { id: r.turn.root },
        observedAt: exitedAt,
        failure: { kind: "unexpectedExit" },
      });
      expect(interrupted).not.toHaveProperty("endedAt");
      expect(await readStop(again, r.threadId, "stop-r")).toEqual(stop);
      expect(view.requestedAt).toBeGreaterThanOrEqual(stop.timedOutAt ?? Infinity);
      expect(exitedAt).toBeGreaterThanOrEqual(view.dispatchedAt ?? Infinity);
    }),
  45000,
);

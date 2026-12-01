import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CaptureIdSchema,
  CommandIdSchema,
  ExecutorInstanceIdSchema,
  HostInstanceIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  PrincipalIdSchema,
  RoundSchema,
  canonicalJson,
  type CommandReceipt,
  type ThreadId,
} from "@kraka/protocol";
import { expect, test } from "bun:test";
import * as v from "valibot";
import { openWriter } from "../store/writer";
import { replaceBinding, savedBinding } from "../executor/executor-bindings";
import { readRound, type EnvironmentStore } from "../store/store";
import { openStore } from "../store-features/composition";
import { ForceStops, type ForceReservation, type ProcessOwner } from "./force-stop";
import { recordInputEvidence } from "./input-store";
import { OrdinaryStops } from "./ordinary-stop";
import { OwnedChild, type ChildBinding } from "../executor/executor-child";

const instanceId = v.parse(ExecutorInstanceIdSchema, "instance");
function fakeChild(pid: number) {
  const exited = Promise.withResolvers<number>();
  const child = {
    pid,
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
    exited: exited.promise,
    signals: [] as (string | undefined)[],
    kill(signal?: NodeJS.Signals) {
      child.signals.push(signal);
    },
    exit(code: number | null, signal: NodeJS.Signals | null) {
      child.exitCode = code;
      child.signalCode = signal;
      exited.resolve(code ?? 1);
    },
  };
  return child;
}
function seed(store: EnvironmentStore, name: string, epoch: number) {
  const target = {
    family: "codex" as const,
    instanceId,
    epoch,
    nativeSessionId: v.parse(NativeSessionIdSchema, "session-" + name),
  };
  const root = {
    id: v.parse(NativeRootTurnIdSchema, "turn-" + name),
    sessionId: target.nativeSessionId,
    beganAt: 100,
  };
  const round = v.parse(RoundSchema, {
    id: "round-" + name,
    threadId: "thread-" + name,
    messageId: "message-" + name,
    place: "1",
    version: "1",
    attempt: {
      attemptId: "attempt-" + name,
      deliveryId: "delivery-" + name,
      phase: { kind: "working", root, receipt: null },
    },
  });
  store.db.run("INSERT INTO rounds VALUES(?,?,'person')", [round.id, JSON.stringify(round)]);
  store.db.run("INSERT INTO deliveries VALUES(?,?,1,?)", [
    round.attempt.deliveryId,
    round.id,
    JSON.stringify({
      target,
      attemptId: round.attempt.attemptId,
      deliveryId: round.attempt.deliveryId,
      messageVersion: "1",
      input: { id: round.messageId, text: name, references: [], attachments: [] },
    }),
  ]);
  const saved = {
    ...target,
    attemptId: round.attempt.attemptId,
    threadId: round.threadId,
    context: "context",
  };
  store.db.run("INSERT INTO codex_bindings VALUES(?,?,?)", [
    round.threadId,
    epoch,
    canonicalJson(saved),
  ]);
  const binding: ChildBinding = {
    sessionId: target.nativeSessionId,
    attemptId: round.attempt.attemptId,
  };
  return { round, root, target, binding, saved };
}
type Seeded = ReturnType<typeof seed>;
async function scene(run: (s: Awaited<ReturnType<typeof open>>) => Promise<void>) {
  const s = await open();
  try {
    await run(s);
  } finally {
    await s.close();
  }
}
async function open() {
  const dir = await mkdtemp(join(tmpdir(), "kraka-force-stop-"));
  const lock = await openWriter(
    dir,
    v.parse(HostInstanceIdSchema, "host"),
    performance.now() + 1000,
  );
  if (lock.kind !== "writer") throw Error("Expected writer");
  let store = openStore(lock.lease);
  // Each time below is injected, so no two observations share a value by accident.
  const time = { wall: 100000, tick: 0 };
  let fire = () => {};
  const clock = {
    now: () => time.wall + time.tick,
    monotonic: () => time.tick,
    after: (_: number, fn: () => void) => {
      fire = fn;
      return () => {};
    },
  };
  let stops = new OrdinaryStops(store, clock);
  const hidden = new Set<ThreadId>();
  const actor = {
    environmentId: lock.lease.environmentId,
    id: v.parse(PrincipalIdSchema, "device"),
    allows: (_: unknown, target: { kind: string; threadId?: ThreadId }) =>
      !(target.kind === "thread" && target.threadId && hidden.has(target.threadId)),
  };
  const context = (id: string) => ({
    actor,
    transaction: store,
    commandId: v.parse(CommandIdSchema, id),
  });
  const result = (receipt: CommandReceipt) => {
    if (receipt.kind !== "accepted") throw Error("Rejected: " + JSON.stringify(receipt));
    return receipt.result;
  };
  return {
    time,
    now: () => time.wall + time.tick,
    hidden,
    get store() {
      return store;
    },
    /** Send an ordinary stop that the executor never acknowledges, then let its deadline pass. */
    timeOut(target: Seeded, id: string) {
      stops.endpoints.set(target.round.attempt.attemptId, {
        root: target.root.id,
        interrupt: () => new Promise<boolean>(() => {}),
        inspect: async () => {},
      });
      const payload = {
        threadId: target.round.threadId,
        attemptId: target.round.attempt.attemptId,
      };
      result(
        stops.command(context(id), {
          method: "round.stop",
          payload,
          commandId: context(id).commandId,
        }),
      );
      time.tick += 15000;
      fire();
    },
    stopRecord(target: Seeded, id: string) {
      return result(
        stops.command(context("read-" + id), {
          method: "round.readStop",
          commandId: context("read-" + id).commandId,
          payload: { threadId: target.round.threadId, stopCommandId: context(id).commandId },
        }),
      );
    },
    ended: (target: Seeded) => stops.ended(target.round.attempt.attemptId),
    force(forces: ForceStops, target: Seeded, id: string, stop: string, patch: object = {}) {
      return forces.command(context(id), {
        method: "round.forceStop",
        commandId: context(id).commandId,
        payload: {
          threadId: target.round.threadId,
          roundId: target.round.id,
          attemptId: target.round.attempt.attemptId,
          stopCommandId: context(stop).commandId,
          ...patch,
        },
      });
    },
    status(forces: ForceStops, target: Seeded, id: string) {
      const view = result(
        forces.command(context("status-" + id), {
          method: "round.forceStopStatus",
          commandId: context("status-" + id).commandId,
          payload: { threadId: target.round.threadId, forceCommandId: context(id).commandId },
        }),
      );
      if (view.kind !== "forceStop") throw Error("Expected a force view");
      return view;
    },
    phase: (target: Seeded) => readRound(store.db, target.round.id)?.attempt.phase,
    /** The writer exits without settling anything and a new one opens the same directory. */
    crash() {
      stops.close();
      store.db.close(true);
      store = openStore(lock.lease);
      stops = new OrdinaryStops(store, clock);
      stops.resumePending();
    },
    async close() {
      stops.close();
      store.db.close(true);
      lock.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
function owner(child: OwnedChild, target: Seeded, acts: ForceReservation[]): ProcessOwner {
  return {
    root: target.root.id,
    identity: () => child.identity,
    async act(reservation) {
      acts.push(reservation);
      return child.force({
        process: reservation.process,
        binding: target.binding,
        dispatchId: reservation.dispatchId,
      });
    },
  };
}
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

test(
  "a timeout starts nothing; one force command signals the reserved child once and reports only its confirmed exit",
  () =>
    scene(async (s) => {
      const target = seed(s.store, "target", 3),
        peer = seed(s.store, "peer", 1);
      const child = fakeChild(4101),
        peerChild = fakeChild(4102),
        acts: ForceReservation[] = [];
      const owned = new OwnedChild(child, 3, s.now);
      owned.bind(target.binding);
      const forces = new ForceStops(s.store, s.now);
      forces.live.set(target.round.attempt.attemptId, owner(owned, target, acts));
      const peerOwned = new OwnedChild(peerChild, 1, s.now);
      peerOwned.bind(peer.binding);
      forces.live.set(peer.round.attempt.attemptId, owner(peerOwned, peer, acts));

      // No stop exists yet, so there is nothing to force.
      expect(s.force(forces, target, "early", "stop")).toMatchObject({
        kind: "rejected",
        failure: { kind: "invalidState" },
      });
      s.timeOut(target, "stop");
      expect(s.stopRecord(target, "stop")).toMatchObject({
        disposition: "unconfirmed",
        timedOutAt: 115000,
        stopCommandId: "stop",
      });
      expect(acts).toEqual([]);
      expect(child.signals).toEqual([]);
      expect(
        s.store.db.query<{ n: number }, []>("SELECT count(*) n FROM round_force_stops").get()?.n,
      ).toBe(0);
      expect(s.phase(target)?.kind).toBe("working");

      for (const [id, patch] of Object.entries({
        "wrong-round": { roundId: peer.round.id },
        "wrong-attempt": { attemptId: peer.round.attempt.attemptId },
        "wrong-stop": { stopCommandId: v.parse(CommandIdSchema, "another-stop") },
      }))
        expect(s.force(forces, target, id, "stop", patch)).toMatchObject({
          kind: "rejected",
          failure: { kind: "invalidState" },
        });
      expect(acts).toEqual([]);

      s.time.tick = 20000;
      const first = s.force(forces, target, "force", "stop");
      expect(first).toMatchObject({
        kind: "accepted",
        result: {
          kind: "forceStop",
          forceCommandId: "force",
          stopCommandId: "stop",
          roundId: target.round.id,
          attemptId: target.round.attempt.attemptId,
          instanceId,
          epoch: 3,
          sessionId: target.target.nativeSessionId,
          rootId: target.root.id,
          requestedAt: 120000,
          dispatchedAt: null,
          outcome: null,
        },
      });
      expect(acts).toMatchObject([
        {
          attemptId: target.round.attempt.attemptId,
          root: target.root.id,
          process: { pid: 4101, startedAt: 100000, generation: 3 },
        },
      ]);
      expect(child.signals).toEqual(["SIGKILL"]);
      await settled();
      expect(s.status(forces, target, "force")).toMatchObject({
        dispatchedAt: 120000,
        outcome: { kind: "releasing" },
      });

      // The same key returns the first receipt. A changed payload under it is a conflict.
      s.time.tick = 21000;
      expect(s.force(forces, target, "force", "stop")).toEqual(first);
      expect(s.force(forces, target, "force", "stop", { roundId: peer.round.id })).toMatchObject({
        kind: "rejected",
        failure: { kind: "idConflict" },
      });
      // Another command for the same target observes the reservation already in flight.
      expect(s.force(forces, target, "force-again", "stop")).toMatchObject({
        kind: "accepted",
        result: { forceCommandId: "force-again", requestedAt: 121000, dispatchedAt: 120000 },
      });
      expect(acts).toHaveLength(1);
      expect(child.signals).toEqual(["SIGKILL"]);
      expect(s.phase(target)?.kind).toBe("working");

      s.time.tick = 30000;
      child.exit(null, "SIGKILL");
      await settled();
      for (const id of ["force", "force-again"])
        expect(s.status(forces, target, id)).toMatchObject({
          dispatchedAt: 120000,
          outcome: { kind: "killed", exitedAt: 130000 },
        });
      // The exit is stop evidence for the reserved attempt only.
      expect(s.phase(target)).toEqual({
        kind: "interrupted",
        root: target.root,
        receipt: null,
        observedAt: 130000,
        failure: { kind: "unexpectedExit", code: null, signal: "SIGKILL" },
      });
      expect(s.stopRecord(target, "stop")).toMatchObject({
        disposition: "unconfirmed",
        timedOutAt: 115000,
        reachedAt: null,
      });
      expect(s.phase(peer)).toEqual(peer.round.attempt.phase);
      expect(peerChild.signals).toEqual([]);
      // The finished target cannot be forced again.
      expect(s.force(forces, target, "late", "stop")).toMatchObject({
        kind: "rejected",
        failure: { kind: "invalidState" },
      });
      expect(acts).toHaveLength(1);
      expect(s.force(forces, target, "force", "stop")).toEqual(first);
    }),
  30000,
);

test(
  "a native end that wins the race keeps its own times; a legacy end gains none from the stop or the exit",
  () =>
    scene(async (s) => {
      const forces = new ForceStops(s.store, s.now);
      const run = (name: string, pid: number) => {
        const target = seed(s.store, name, 2),
          child = fakeChild(pid),
          owned = new OwnedChild(child, 2, s.now);
        owned.bind(target.binding);
        forces.live.set(target.round.attempt.attemptId, owner(owned, target, []));
        s.timeOut(target, "stop-" + name);
        expect(s.force(forces, target, "force-" + name, "stop-" + name).kind).toBe("accepted");
        expect(child.signals).toEqual(["SIGKILL"]);
        return { target, child };
      };
      const modern = run("modern", 4201);
      const legacy = run("legacy", 4202);
      const evidence = {
        source: "executorReported" as const,
        executorEndedAt: 125000,
        environmentObservedAt: 126000,
      };
      for (const { target } of [modern, legacy]) {
        const end = recordInputEvidence(s.store, target.target, {
          kind: "rootEnded",
          ...target.round.attempt,
          root: target.root,
          outcome: "completed",
          captureId: v.parse(CaptureIdSchema, "capture-" + target.round.id),
          endedAt: 125000,
          endTimeEvidence: evidence,
          nativeReason: "completed",
        });
        expect(end.kind).toBe("ok");
        s.ended(target);
      }
      // An older record has an end time but no source for it.
      s.store.db.run(
        "UPDATE rounds SET data=json_remove(data,'$.attempt.phase.endTimeEvidence') WHERE id=?",
        [legacy.target.round.id],
      );
      s.time.tick = 30000;
      modern.child.exit(null, "SIGKILL");
      legacy.child.exit(137, null);
      await settled();
      for (const name of ["modern", "legacy"] as const) {
        const { target } = name === "modern" ? modern : legacy;
        expect(s.status(forces, target, "force-" + name).outcome).toEqual({
          kind: "killed",
          exitedAt: 130000,
        });
        expect(s.stopRecord(target, "stop-" + name)).toMatchObject({
          disposition: "alreadyEnded",
          timedOutAt: expect.any(Number),
        });
      }
      expect(s.phase(modern.target)).toEqual({
        kind: "closing",
        root: modern.target.root,
        receipt: null,
        endedAt: 125000,
        endTimeEvidence: evidence,
        nativeReason: "completed",
        captureId: v.parse(CaptureIdSchema, "capture-" + modern.target.round.id),
      });
      expect(s.phase(legacy.target)).toEqual({
        kind: "closing",
        root: legacy.target.root,
        receipt: null,
        endedAt: 125000,
        endTimeEvidence: { source: "unknown", executorEndedAt: null, environmentObservedAt: null },
        nativeReason: "completed",
        captureId: v.parse(CaptureIdSchema, "capture-" + legacy.target.round.id),
      });
    }),
  30000,
);

test(
  "a child that serves another thread keeps running and names only the peers its reader may view",
  () =>
    scene(async (s) => {
      const target = seed(s.store, "target", 1),
        peer = seed(s.store, "peer", 1),
        child = fakeChild(4301),
        acts: ForceReservation[] = [];
      const owned = new OwnedChild(child, 1, s.now);
      owned.bind(target.binding);
      const leave = owned.bind(peer.binding);
      const forces = new ForceStops(s.store, s.now);
      forces.live.set(target.round.attempt.attemptId, owner(owned, target, acts));
      forces.live.set(peer.round.attempt.attemptId, owner(owned, peer, acts));
      s.timeOut(target, "stop");
      expect(s.force(forces, target, "force", "stop").kind).toBe("accepted");
      await settled();
      expect(s.status(forces, target, "force").outcome).toEqual({
        kind: "shared",
        sharedWithThreadIds: [peer.round.threadId],
      });
      s.hidden.add(peer.round.threadId);
      expect(s.status(forces, target, "force").outcome).toEqual({
        kind: "shared",
        sharedWithThreadIds: [],
      });
      s.hidden.clear();
      expect(child.signals).toEqual([]);
      expect(acts).toHaveLength(1);
      // Neither attempt gains interruption or process-loss evidence from a shared answer.
      expect(s.phase(target)).toEqual(target.round.attempt.phase);
      expect(s.phase(peer)).toEqual(peer.round.attempt.phase);

      // Once the neighbor has left, a new command takes its own claim on the now exclusive child.
      leave();
      expect(s.force(forces, target, "force-alone", "stop").kind).toBe("accepted");
      expect(child.signals).toEqual(["SIGKILL"]);
      s.time.tick = 40000;
      child.exit(null, "SIGKILL");
      await settled();
      expect(s.status(forces, target, "force-alone").outcome).toEqual({
        kind: "killed",
        exitedAt: 140000,
      });
      expect(s.status(forces, target, "force").outcome).toMatchObject({ kind: "shared" });
      expect(s.phase(peer)).toEqual(peer.round.attempt.phase);
    }),
  30000,
);

test(
  "a changed generation is refused and a restarted writer never signals a replacement child",
  () =>
    scene(async (s) => {
      const target = seed(s.store, "target", 3),
        peer = seed(s.store, "peer", 1),
        swapped = seed(s.store, "swapped", 5);
      let forces = new ForceStops(s.store, s.now, () => true);

      // The child is replaced between the reservation and the conditional action.
      const reservedChild = fakeChild(4401),
        replacementChild = fakeChild(4402);
      const reserved = new OwnedChild(reservedChild, 5, s.now),
        replacement = new OwnedChild(replacementChild, 6, s.now);
      replacement.bind(swapped.binding);
      forces.live.set(swapped.round.attempt.attemptId, {
        ...owner(replacement, swapped, []),
        identity: () => reserved.identity,
      });
      s.timeOut(swapped, "stop-swapped");
      expect(s.force(forces, swapped, "force-swapped", "stop-swapped").kind).toBe("accepted");
      await settled();
      expect(s.status(forces, swapped, "force-swapped")).toMatchObject({
        dispatchedAt: expect.any(Number),
        outcome: null,
      });
      expect(reservedChild.signals).toEqual([]);
      expect(replacementChild.signals).toEqual([]);

      // The writer stops after the signal left and before any exit was observed.
      // The store opens its own service with the real liveness probe, so this PID must exist.
      const child = fakeChild(process.pid),
        owned = new OwnedChild(child, 3, s.now),
        acts: ForceReservation[] = [];
      owned.bind(target.binding);
      forces.live.set(target.round.attempt.attemptId, owner(owned, target, acts));
      s.timeOut(target, "stop");
      s.time.tick = 35000;
      const first = s.force(forces, target, "force", "stop");
      await settled();
      const dispatched = s.status(forces, target, "force");
      expect(dispatched).toMatchObject({ dispatchedAt: 135000, outcome: { kind: "releasing" } });
      expect(child.signals).toEqual(["SIGKILL"]);
      s.crash();

      let alive = true;
      s.time.tick = 50000;
      forces = new ForceStops(s.store, s.now, () => alive);
      // The new writer reopened the session, so the saved binding moved to the next epoch.
      const prior = savedBinding(s.store, target.round.threadId);
      expect(prior && replaceBinding(s.store, prior, { ...prior, epoch: prior.epoch + 1 })).toBe(
        true,
      );
      const next = fakeChild(process.pid),
        nextOwned = new OwnedChild(next, 4, s.now),
        later: ForceReservation[] = [];
      nextOwned.bind(target.binding);
      forces.live.set(target.round.attempt.attemptId, owner(nextOwned, target, later));

      expect(s.status(forces, target, "force")).toEqual(dispatched);
      expect(s.force(forces, target, "force", "stop")).toEqual(first);
      expect(s.force(forces, target, "force-after-restart", "stop")).toMatchObject({
        kind: "rejected",
        failure: { kind: "invalidState" },
      });
      await settled();
      expect(later).toEqual([]);
      expect(next.signals).toEqual([]);
      // Reopening marks both live roots as no longer observed. Neither one gains an interruption.
      const unobserved = (seen: Seeded) => ({
        kind: "unobserved" as const,
        next: "inspectRoot" as const,
        seen: { kind: "root" as const, root: seen.root, receipt: null },
      });
      expect(s.phase(target)).toEqual(unobserved(target));
      expect(s.phase(peer)).toEqual(unobserved(peer));
      expect(s.stopRecord(target, "stop")).toMatchObject({
        disposition: "unconfirmed",
        timedOutAt: 130000,
      });

      // The original PID is gone. That proves release, and it cannot prove this command killed it.
      alive = false;
      s.time.tick = 60000;
      expect(s.status(forces, target, "force").outcome).toEqual({
        kind: "released",
        releasedAt: 160000,
      });
      expect(s.phase(target)).toEqual(unobserved(target));
      expect(next.signals).toEqual([]);
    }),
  30000,
);

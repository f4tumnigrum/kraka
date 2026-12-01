import * as v from "valibot";
import {
  REQUEST_METHODS,
  DeliveryIdSchema,
  ForceStopViewSchema,
  StopResultSchema,
  ThreadIdSchema,
  type AttemptId,
  type CommandId,
  type CommandReceipt,
  type DeliveryId,
  type ForceStopOutcome,
  type ForceStopView,
  type NativeRootTurnId,
  type SignedRequest,
  type StopResult,
  type ThreadId,
} from "@kraka/protocol";
import { recordCommand, type FirstSendContext, type LocalActor } from "../store/command-receipts";
import { savedBinding, type ExecutorBinding } from "../executor/executor-bindings";
import { readRound, type FirstSendStore } from "../store/first-send-store";
import { frozenInput, recordInputEvidence } from "./input-store";
import type { ChildIdentity, ForceAction, ForceDisposition } from "../executor/process-owner";

type ForceRequest = Extract<SignedRequest, { method: "round.forceStop" | "round.forceStopStatus" }>;
export type ForceStopCommand = {
  [M in ForceRequest["method"]]: Pick<
    Extract<ForceRequest, { method: M }>,
    "method" | "payload" | "commandId"
  >;
}[ForceRequest["method"]];
export type ForceReservation = {
  attemptId: AttemptId;
  root: NativeRootTurnId;
  /** Chosen once with the intent. The process owner acts at most once for it. */
  dispatchId: DeliveryId;
  process: ChildIdentity;
};
/** The adapter side of one live attempt. Only it knows whether the native child is exclusive. */
export type ProcessOwner = {
  root: NativeRootTurnId;
  /** Null when the provider has no safe targeted operation. */
  identity(): ChildIdentity | null;
  /** Null when the live handle no longer matches the reservation. */
  act(reservation: ForceReservation): Promise<ForceAction | null>;
};
export const forceStopTables =
  "CREATE TABLE IF NOT EXISTS round_force_stops(thread TEXT NOT NULL,command TEXT NOT NULL,dispatch TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(thread,command)); CREATE INDEX IF NOT EXISTS round_force_stops_dispatch ON round_force_stops(dispatch);";
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const recordSchema = v.strictObject({
  /** A shared outcome lists every peer thread here. Each read filters the list for its reader. */
  view: ForceStopViewSchema,
  dispatchId: DeliveryIdSchema,
  process: v.strictObject({ pid: count, startedAt: count, generation: count }),
});
type ForceRecord = v.InferOutput<typeof recordSchema>;
type Refusal = { kind: "rejected"; reason: "missingPermission" | "invalidState" | "unsupported" };

/** Verify the timed-out stop against the current binding, then reserve the exact live child. */
export function forceStop(input: {
  actor: LocalActor;
  request: Extract<ForceStopCommand, { method: "round.forceStop" }>;
  currentBinding: ExecutorBinding | null;
  stopRecord: StopResult | null;
  processOwner: ProcessOwner | null;
}): Refusal | { kind: "reserved"; stop: StopResult; process: ChildIdentity } {
  const { actor, request, currentBinding: binding, stopRecord: stop, processOwner } = input;
  const { threadId, roundId, attemptId, stopCommandId } = request.payload;
  if (!actor.allows(REQUEST_METHODS.forceStopRound.permission, { kind: "thread", threadId }))
    return { kind: "rejected", reason: "missingPermission" };
  if (
    !stop ||
    stop.disposition !== "unconfirmed" ||
    stop.timedOutAt === null ||
    stop.stopCommandId !== stopCommandId ||
    stop.threadId !== threadId ||
    stop.roundId !== roundId ||
    stop.attemptId !== attemptId ||
    !binding ||
    binding.threadId !== threadId ||
    binding.attemptId !== attemptId ||
    binding.instanceId !== stop.instanceId ||
    binding.nativeSessionId !== stop.sessionId ||
    binding.epoch !== stop.epoch ||
    !processOwner ||
    processOwner.root !== stop.rootId
  )
    return { kind: "rejected", reason: "invalidState" };
  const process = processOwner.identity();
  return process
    ? { kind: "reserved", stop, process }
    : { kind: "rejected", reason: "unsupported" };
}
function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(error && typeof error === "object" && "code" in error && error.code === "ESRCH");
  }
}
export class ForceStops {
  /** Live process owners by attempt. The dispatcher adds one when a root starts and removes it when the turn ends. */
  readonly live = new Map<AttemptId, ProcessOwner>();
  private readonly active = new Map<DeliveryId, Promise<void>>();
  constructor(
    private readonly store: FirstSendStore,
    private readonly now: () => number = Date.now,
    private readonly alive: (pid: number) => boolean = processAlive,
  ) {
    for (const row of store.db
      .query<{ data: string }, []>(
        "SELECT data FROM round_force_stops WHERE json_extract(data,'$.view.outcome.kind') IS NULL OR json_extract(data,'$.view.outcome.kind')='releasing'",
      )
      .all())
      this.reconcile(v.parse(recordSchema, JSON.parse(row.data)));
  }
  /** Force operations still waiting for their process owner. */
  draining() {
    return this.active.values();
  }
  private read(thread: ThreadId, command: CommandId) {
    const row = this.store.db
      .query<{ data: string }, [string, string]>(
        "SELECT data FROM round_force_stops WHERE thread=? AND command=?",
      )
      .get(thread, command);
    return row ? v.parse(recordSchema, JSON.parse(row.data)) : null;
  }
  private advance(dispatchId: DeliveryId, patch: Partial<ForceStopView>) {
    const rows = this.store.db
      .query<{ data: string }, [string]>("SELECT data FROM round_force_stops WHERE dispatch=?")
      .all(dispatchId);
    for (const row of rows) {
      const record = v.parse(recordSchema, JSON.parse(row.data));
      this.store.db.run("UPDATE round_force_stops SET data=? WHERE thread=? AND command=?", [
        JSON.stringify({ ...record, view: { ...record.view, ...patch } }),
        record.view.threadId,
        record.view.forceCommandId,
      ]);
    }
  }
  /** A saved intent whose owner is gone never acts again. A missing child proves release, never a kill. */
  private reconcile(record: ForceRecord) {
    const kind = record.view.outcome?.kind;
    if (
      (kind !== undefined && kind !== "releasing") ||
      this.active.has(record.dispatchId) ||
      this.alive(record.process.pid)
    )
      return record;
    const outcome = { kind: "released" as const, releasedAt: this.now() };
    this.advance(record.dispatchId, { outcome });
    return { ...record, view: { ...record.view, outcome } };
  }
  private peerThreads(own: ThreadId, disposition: Extract<ForceDisposition, { kind: "shared" }>) {
    const threads = new Set<ThreadId>();
    for (const peer of disposition.peers) {
      const rows = this.store.db
        .query<{ thread: string }, [string, string]>(
          "SELECT thread FROM codex_bindings WHERE json_extract(data,'$.attemptId')=? AND json_extract(data,'$.nativeSessionId')=?",
        )
        .all(peer.attemptId, peer.sessionId);
      for (const row of rows) threads.add(v.parse(ThreadIdSchema, row.thread));
    }
    threads.delete(own);
    return [...threads].sort();
  }
  private settle(record: ForceRecord, disposition: ForceDisposition) {
    const { view } = record;
    let outcome: ForceStopOutcome;
    if (disposition.kind === "shared")
      outcome = {
        kind: "shared",
        sharedWithThreadIds: this.peerThreads(view.threadId, disposition),
      };
    else if (disposition.kind === "killed")
      outcome = { kind: "killed", exitedAt: disposition.exitedAt };
    else outcome = disposition;
    this.store.db.transaction(() => {
      this.advance(record.dispatchId, { outcome });
      if (disposition.kind !== "killed") return;
      // The confirmed exit is stop evidence for this attempt alone. A natural end recorded first stays.
      const round = readRound(this.store.db, view.roundId);
      const target = round && frozenInput(this.store, round.attempt.deliveryId)?.target;
      if (round?.attempt.attemptId === view.attemptId && target)
        recordInputEvidence(this.store, target, {
          kind: "sessionLost",
          attemptId: round.attempt.attemptId,
          deliveryId: round.attempt.deliveryId,
          at: disposition.exitedAt,
          failure: { kind: "unexpectedExit", code: disposition.code, signal: disposition.signal },
        });
    })();
    this.store.sync.notify();
  }
  private dispatch(record: ForceRecord, owner: ProcessOwner) {
    const { dispatchId, view } = record;
    const saved = this.read(view.threadId, view.forceCommandId);
    // Only one worker may claim a saved intent, and only before its first dispatch.
    if (this.active.has(dispatchId) || !saved || saved.view.dispatchedAt !== null) return;
    const work = (async () => {
      this.advance(dispatchId, { dispatchedAt: this.now() });
      const action = await owner
        .act({ attemptId: view.attemptId, root: view.rootId, dispatchId, process: record.process })
        .catch(() => null);
      // A refused comparison leaves the progress unconfirmed. Nothing is signalled again.
      if (!action) return;
      this.settle(record, action.disposition);
      if (action.settled) this.settle(record, await action.settled);
    })();
    this.active.set(dispatchId, work);
    void work.catch(() => {}).finally(() => this.active.delete(dispatchId));
  }
  command(ctx: FirstSendContext, cmd: ForceStopCommand): CommandReceipt {
    const { threadId } = cmd.payload,
      target = { kind: "thread" as const, threadId };
    const reject = (
      kind: "invalidState" | "notFound" | "unsupported" | "idConflict",
    ): CommandReceipt => ({ kind: "rejected", commandId: cmd.commandId, failure: { kind } });
    if (cmd.method === "round.forceStopStatus") {
      if (
        ctx.actor.environmentId !== this.store.writer.environmentId ||
        !ctx.actor.allows("thread.view", target)
      )
        return {
          kind: "rejected",
          commandId: cmd.commandId,
          failure: { kind: "missingPermission", target, permission: "thread.view" },
        };
      const saved = this.read(threadId, cmd.payload.forceCommandId);
      if (!saved) return reject("notFound");
      const { view } = this.reconcile(saved);
      const outcome =
        view.outcome?.kind === "shared"
          ? {
              ...view.outcome,
              sharedWithThreadIds: view.outcome.sharedWithThreadIds.filter((peer) =>
                ctx.actor.allows("thread.view", { kind: "thread", threadId: peer }),
              ),
            }
          : view.outcome;
      return { kind: "accepted", commandId: cmd.commandId, result: { ...view, outcome } };
    }
    const started: { record: ForceRecord; owner: ProcessOwner }[] = [];
    const receipt = recordCommand(ctx, REQUEST_METHODS.forceStopRound, cmd.payload, target, () => {
      if (this.read(threadId, cmd.commandId)) return reject("idConflict");
      const row = this.store.db
        .query<{ data: string }, [string, string]>(
          "SELECT data FROM round_stops WHERE thread=? AND command=?",
        )
        .get(threadId, cmd.payload.stopCommandId);
      const stopRecord = row ? v.parse(StopResultSchema, JSON.parse(row.data)) : null;
      const owner = this.live.get(cmd.payload.attemptId) ?? null;
      const reserved = forceStop({
        actor: ctx.actor,
        request: cmd,
        currentBinding: savedBinding(this.store, threadId),
        stopRecord,
        processOwner: owner,
      });
      if (reserved.kind === "rejected")
        return reserved.reason === "missingPermission"
          ? {
              kind: "rejected",
              commandId: cmd.commandId,
              failure: {
                kind: "missingPermission",
                target,
                permission: REQUEST_METHODS.forceStopRound.permission,
              },
            }
          : reject(reserved.reason);
      const { stop } = reserved;
      const attempt = readRound(this.store.db, stop.roundId)?.attempt;
      if (
        !owner ||
        attempt?.attemptId !== stop.attemptId ||
        attempt.phase.kind !== "working" ||
        attempt.phase.root.id !== stop.rootId ||
        attempt.phase.root.sessionId !== stop.sessionId
      )
        return reject("invalidState");
      // A second command for the same target joins the reservation already in flight.
      const joined = this.store.db
        .query<{ data: string }, [string, string]>(
          "SELECT data FROM round_force_stops WHERE thread=? AND json_extract(data,'$.view.stopCommandId')=?",
        )
        .all(threadId, stop.stopCommandId)
        .map((other) => v.parse(recordSchema, JSON.parse(other.data)))
        .find((other) => this.active.has(other.dispatchId));
      const record: ForceRecord = {
        view: {
          kind: "forceStop",
          forceCommandId: cmd.commandId,
          stopCommandId: stop.stopCommandId,
          threadId,
          roundId: stop.roundId,
          attemptId: stop.attemptId,
          instanceId: stop.instanceId,
          epoch: stop.epoch,
          sessionId: stop.sessionId,
          rootId: stop.rootId,
          requestedAt: this.now(),
          dispatchedAt: joined?.view.dispatchedAt ?? null,
          outcome: joined?.view.outcome ?? null,
        },
        dispatchId: joined?.dispatchId ?? v.parse(DeliveryIdSchema, crypto.randomUUID()),
        process: joined?.process ?? reserved.process,
      };
      this.store.db.run("INSERT INTO round_force_stops VALUES(?,?,?,?)", [
        threadId,
        cmd.commandId,
        record.dispatchId,
        JSON.stringify(record),
      ]);
      if (!joined) started.push({ record, owner });
      // The first receipt shows the saved intent. Progress is read with round.forceStopStatus.
      return {
        ...record.view,
        outcome:
          record.view.outcome?.kind === "shared"
            ? { kind: "shared" as const, sharedWithThreadIds: [] }
            : record.view.outcome,
      };
    });
    // The intent commits before the process owner is called.
    const send = () => {
      for (const { record, owner } of started) this.dispatch(record, owner);
    };
    if (this.store.db.inTransaction) queueMicrotask(send);
    else send();
    return receipt;
  }
}

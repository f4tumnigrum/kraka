import {
  isTerminalRoundPhase,
  RoundSchema,
  type CheckpointCapture,
  type Round,
  type RoundPhase,
} from "@kraka/protocol";
import * as v from "valibot";
import { readThread, type EnvironmentStore } from "../store/store";
import { threadDirectory } from "../worktree/thread-directory";
import { readManaged } from "../worktree/worktree-storage";

/**
 * Saves the round with a new phase, in one transaction with its journal entry, and returns the
 * round as saved. The whole round is saved, not the phase alone, so a caller may change other
 * fields of it in the same step.
 *
 * A round that would become eligible for dispatch is held instead while its thread's worktree
 * is not prepared or its directory is gone. With the round go the rows that follow its phase:
 * its capture intent ends with a terminal phase, its place in the ready list with any phase but
 * eligible, and its delivery is pending exactly while the round can still run.
 */
export function setRoundPhase(
  store: Pick<EnvironmentStore, "db" | "sync" | "writer">,
  round: Round,
  phase: RoundPhase,
  capture?: CheckpointCapture,
): Round {
  if (phase.kind === "filed" && phase.gate === "eligible") {
    const thread = readThread(store.db, round.threadId);
    if (thread?.worktreeId) {
      const managed = readManaged(store.db, thread.worktreeId);
      if (
        !managed ||
        (managed.roundId === round.id && managed.claim.operationId !== managed.firstCommand) ||
        !threadDirectory(store, thread)
      )
        phase = { kind: "filed", gate: "held" };
    }
  }
  const updated = {
    ...round,
    version: String(BigInt(round.version) + 1n),
    attempt: { ...round.attempt, phase },
  };
  if (updated.attempts)
    updated.attempts = updated.attempts.map((a) =>
      a.attemptId === updated.attempt.attemptId ? { ...a, phase } : a,
    );
  const saved = v.parse(RoundSchema, updated);
  store.db.transaction(() => {
    store.sync.record(
      [
        { objectType: "round", value: saved },
        ...(capture ? [{ objectType: "checkpointCapture" as const, value: capture }] : []),
      ],
      { captureThread: round.threadId },
    );
    store.db.run("UPDATE rounds SET data=? WHERE id=?", [JSON.stringify(saved), round.id]);
    if (isTerminalRoundPhase(phase))
      store.db.run("DELETE FROM capture_intents WHERE round=? AND attempt=?", [
        round.id,
        saved.attempt.attemptId,
      ]);
    if (phase.kind !== "filed" || phase.gate !== "eligible")
      store.db.run("DELETE FROM ready_dispatch WHERE round=?", [round.id]);
    const pending =
      phase.kind === "armed" ||
      phase.kind === "handed" ||
      phase.kind === "working" ||
      phase.kind === "received" ||
      phase.kind === "recovering" ||
      (phase.kind === "filed" && phase.gate === "eligible");
    store.db.run("UPDATE deliveries SET pending=? WHERE id=?", [
      Number(pending),
      round.attempt.deliveryId,
    ]);
  })();
  store.sync.notify();
  return saved;
}

import * as v from "valibot";
import {
  isTerminalRoundPhase,
  ObjectVersionSchema,
  REQUEST_METHODS,
  ThreadSchema,
  type AttemptId,
  type CommandReceipt,
  type RoundId,
  type SignedRequest,
  type WorktreeId,
} from "@kraka/protocol";
import { recordCommand, reject, type CommandContext } from "../store/command-receipts";
import { readRound, readThread } from "../store/store";
import { advanceQueue, threadRounds } from "./input-store";
import {
  readManaged,
  saveManaged,
  touchWorktree,
  worktreeUsers,
  type Managed,
} from "../worktree/worktree-storage";
import { setRoundPhase } from "./round-phase";

type Delete = Extract<SignedRequest, { method: "thread.delete" }>["payload"];
export type ThreadDeletion = {
  receipt: CommandReceipt;
  /** Attempts an executor may still be running. The caller asks each to stop. */
  stopping: AttemptId[];
  /** A setup command that prepared the checkout only for this thread. */
  setup: NonNullable<Managed["active"]> | null;
  /** The released checkout has no other user. The caller starts its cleanup. */
  cleanup: WorktreeId | null;
};
/** Deletion commits with the cancelled rounds and the released binding. Messages, rounds and the claim stay readable. */
export function deleteThread(ctx: CommandContext, p: Delete): ThreadDeletion {
  const { transaction: store, commandId } = ctx,
    { db } = store,
    { threadId } = p;
  const effects: Omit<ThreadDeletion, "receipt"> = { stopping: [], setup: null, cleanup: null };
  const receipt = recordCommand(
    ctx,
    REQUEST_METHODS.deleteThread,
    p,
    { kind: "thread", threadId },
    () => {
      const thread = readThread(db, threadId);
      if (!thread) return reject(commandId, "notFound");
      if (thread.deletedAt !== undefined) return reject(commandId, "invalidState");
      if (thread.version !== p.baseVersion)
        return {
          kind: "rejected",
          commandId,
          failure: { kind: "threadVersionConflict", threadId, currentVersion: thread.version },
        };
      const cancelledRounds: RoundId[] = [],
        stoppingRounds: RoundId[] = [];
      for (const row of threadRounds(store, threadId)) {
        const phase = row.attempt.phase;
        if (isTerminalRoundPhase(phase) || phase.kind === "closing") continue;
        const round = phase.kind === "filed" ? readRound(db, row.id) : null;
        if (round) {
          // Nothing was handed to an executor. The round ends here.
          setRoundPhase(store, round, {
            kind: "notDelivered",
            reason: "threadDeleted",
            lateReceipt: null,
          });
          cancelledRounds.push(row.id);
        } else {
          stoppingRounds.push(row.id);
          effects.stopping.push(row.attempt.attemptId);
        }
      }
      if (cancelledRounds.length) advanceQueue(store, threadId);
      const { directory: binding, ...kept } = thread;
      const deleted = v.parse(ThreadSchema, {
        ...kept,
        deletedAt: Date.now(),
        version: v.parse(ObjectVersionSchema, String(BigInt(thread.version) + 1n)),
      });
      db.run("UPDATE threads SET data=? WHERE id=?", [JSON.stringify(deleted), threadId]);
      store.sync.record([{ objectType: "thread", value: deleted }]);
      let worktree: Extract<
        Extract<CommandReceipt, { kind: "accepted" }>["result"],
        { kind: "threadDeleted" }
      >["worktree"] = null;
      const m = binding?.kind === "managedWorktree" ? readManaged(db, binding.worktreeId) : null;
      if (m && m.claim.phase.kind !== "absent") {
        // The binding is already released. Only threads that still use the checkout remain.
        if (worktreeUsers(db, m.claim.worktreeId).length)
          m.cleanup = { kind: "retained", reason: { kind: "occupied" } };
        else if (m.claim.phase.kind === "ready" && !m.active) {
          m.cleanup = { kind: "pending" };
          m.cleanupFor = threadId;
          db.run("INSERT OR REPLACE INTO worktree_cleanups VALUES(?,?,?)", [
            m.claim.worktreeId,
            m.claim.generation,
            commandId,
          ]);
          effects.cleanup = m.claim.worktreeId;
        } else {
          m.cleanup = { kind: "retained", reason: { kind: m.active ? "occupied" : "uncertain" } };
          if (m.active?.kind === "setup") effects.setup = m.active;
        }
        saveManaged(db, m);
        touchWorktree(store, m.claim.worktreeId);
        worktree = {
          worktreeId: m.claim.worktreeId,
          generation: m.claim.generation,
          cleanup: m.cleanup,
        };
      }
      return {
        kind: "threadDeleted",
        threadId,
        version: deleted.version,
        deletedAt: deleted.deletedAt ?? 0,
        cancelledRounds,
        stoppingRounds,
        worktree,
      };
    },
  );
  return { receipt, ...effects };
}

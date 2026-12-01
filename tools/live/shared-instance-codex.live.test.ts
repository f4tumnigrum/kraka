// Live cases 1; required groups ["1."]
// Live shell bash
import { expect, test } from "bun:test";
import { accepted } from "../fixtures/common/writer-fixture";
import { patchCase } from "../fixtures/worktree/round-patch";
import { dispatchObservationMs } from "../fixtures/common/observation";

test(
  "1. Codex threads in the shared checkout and in a worktree start together on one instance",
  () =>
    patchCase(async (s, b) => {
      // Each thread stops inside its dispatch, after the instance was selected for its directory
      // and just before its input would be delivered.
      b.hold = "sealed";
      b.holdBoundary = "before";
      const start = async (worktreeId: string | null) => {
        const thread = accepted(
          (
            await s.client.send("thread.start", {
              ...s.f.payload,
              worktreeId,
              content: { ...s.f.payload.content, text: "command" },
            })
          ).receipt,
          "threadStarted",
        );
        const held = await b.events.until(
          (e) => e.stage === "sealed" && e.boundary === "before" && e.thread === thread.threadId,
          0,
          dispatchObservationMs,
        );
        return { ...thread, held };
      };
      const shared = await start(null),
        own = await start(crypto.randomUUID());
      b.hold = null;
      for (const thread of [shared, own]) b.release(thread.held.token);

      for (const thread of [shared, own]) {
        const outcome = await s.updates.until(
          (e) =>
            (e.kind === "round.started" || e.kind === "executor.failed") &&
            e.attemptId === thread.attemptId,
          0,
          dispatchObservationMs,
        );
        expect(outcome).toMatchObject({ kind: "round.started", attemptId: thread.attemptId });
      }
      // Two native sessions run at once, one per directory. Each ends its own round.
      const turns = s.events.items.filter((e) => e.event === "turn");
      expect(new Set(turns.map((turn) => turn.session)).size).toBe(2);
      for (const turn of turns) s.action(turn.handle, "finish");
      for (const thread of [shared, own]) {
        const ended = await s.updates.until(
          (e) => e.kind === "round.ended" && e.attemptId === thread.attemptId,
          0,
          dispatchObservationMs,
        );
        expect(ended).toMatchObject({ outcome: "completed" });
      }
    }),
  120000,
);

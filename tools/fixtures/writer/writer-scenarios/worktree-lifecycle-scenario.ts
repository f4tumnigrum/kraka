import type { Scenario } from "./writer-scenario";
import { faults } from "./faults-scenario";
import * as v from "valibot";

const control = v.variant("op", [
  v.object({ op: v.literal("hold"), key: v.string() }),
  v.object({ op: v.literal("release"), key: v.string() }),
]);
/** Reports every preparation point over IPC. The test can hold a claim or a dispatch without blocking the writer. */
export const worktreeLifecycle: Scenario = (options) => {
  // The "peer" wrappers record each real delivery with its working directory and attempt.
  const base = faults({ ...options, point: "peer" }).setup.probe ?? {};
  const holds = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
  process.on("message", (raw) => {
    const message = v.safeParse(control, raw);
    if (!message.success) return;
    const { op, key } = message.output;
    if (op === "hold") holds.set(key, Promise.withResolvers());
    else holds.get(key)?.resolve();
    process.send?.({ event: "control", op, key });
  });
  return {
    setup: {
      probe: {
        ...base,
        preparation(point, managed) {
          const worktreeId = managed.claim.worktreeId;
          process.send?.({
            event: "preparation",
            point,
            worktreeId,
            phase: managed.claim.phase.kind,
          });
          if (point === "claimed") return holds.get(`claimed:${worktreeId}`)?.promise;
        },
        async beforeDispatch(threadId) {
          process.send?.({ event: "dispatch", threadId });
          await holds.get(`dispatch:${threadId}`)?.promise;
        },
        update(event) {
          base.update?.(event);
          if (event.kind === "round.started" || event.kind === "round.ended")
            process.send?.({ event: event.kind, roundId: event.roundId });
        },
      },
    },
  };
};

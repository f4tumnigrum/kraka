import * as v from "valibot";
import {
  PlanHistoryItemSchema,
  TimelineItemIdSchema,
  canonicalJson,
  type AttemptId,
  type PlanHistoryItem,
  type RoundId,
  type ThreadId,
} from "@kraka/protocol";
import type { EnvironmentStore } from "../store/store";

export function planItemId(attemptId: AttemptId) {
  return v.parse(TimelineItemIdSchema, `plan-${attemptId}`);
}

export function recordPlan(
  store: Pick<EnvironmentStore, "db" | "sync">,
  plan: {
    threadId: ThreadId;
    roundId: RoundId;
    attemptId: AttemptId;
    steps: PlanHistoryItem["steps"] | readonly PlanHistoryItem["steps"][number][];
  },
  now: () => number = Date.now,
): PlanHistoryItem {
  let changed = false;
  const item = store.db
    .transaction(() => {
      const id = planItemId(plan.attemptId);
      const saved = store.sync.timelineItem(plan.threadId, id);
      const prior = saved?.kind === "plan" ? saved : null;
      if (prior && canonicalJson(prior.steps) === canonicalJson(plan.steps)) return prior;
      const at = now();
      const next = v.parse(PlanHistoryItemSchema, {
        kind: "plan",
        id,
        threadId: plan.threadId,
        roundId: plan.roundId,
        attemptId: plan.attemptId,
        steps: plan.steps,
        createdAt: prior?.createdAt ?? at,
        updatedAt: at,
        createdPosition: prior?.createdPosition ?? store.sync.nextPosition(),
        version: String(BigInt(prior?.version ?? 0) + 1n),
      });
      store.sync.record([{ objectType: "timelineItem", value: next }]);
      changed = true;
      return next;
    })
    .immediate();
  if (changed) store.sync.notify();
  return item;
}

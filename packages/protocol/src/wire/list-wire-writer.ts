// Writes a subscription page in the list wire shapes of list-wire.ts, which leave out every
// field that holds its default. transport.ts builds the page schema from those shapes, so the
// writers, which take a page, cannot live in the same file as the shapes.
import type * as v from "valibot";
import type { AttentionFacts } from "../attention";
import type { RoundPhase } from "../lifecycle";
import type { ThreadSummary } from "../thread-list";
import type { listSource, listSummary, phase } from "./list-wire";
import type { SubscriptionPage } from "./transport";

function writeSummary(row: ThreadSummary): v.InferInput<typeof listSummary> {
  const { state, archivedAt } = row.lifecycle;
  const order =
    state.kind === "active"
      ? {
          kind: state.kind,
          pinnedAt: state.pinnedAt ?? undefined,
          pinPosition: state.pinPosition ?? undefined,
          manualPosition: state.manualPosition ?? undefined,
          snoozedUntil: state.snoozedUntil ?? undefined,
        }
      : state;
  const ordinary =
    state.kind === "active" &&
    state.pinnedAt === null &&
    state.pinPosition === null &&
    state.manualPosition === null &&
    state.snoozedUntil === null;
  return {
    ...row,
    lastActivityAt: row.lastActivityAt === row.createdAt ? undefined : row.lastActivityAt,
    parentThreadId: row.parentThreadId ?? undefined,
    openTodos: row.openTodos || undefined,
    activeRounds: row.activeRounds || undefined,
    lifecycle: { archivedAt: archivedAt ?? undefined, state: ordinary ? undefined : order },
  };
}
function writeObserved<
  T extends Pick<Extract<RoundPhase, { kind: "working" }>, "root" | "receipt">,
>(value: T) {
  return {
    ...value,
    root: { ...value.root, beganAt: value.root.beganAt ?? undefined },
    receipt: value.receipt ?? undefined,
  };
}
function writePhase(value: RoundPhase): v.InferInput<typeof phase> {
  switch (value.kind) {
    case "working":
    case "closing":
    case "finished":
    case "endedEarly":
      return writeObserved(value);
    case "unobserved":
      return value.seen.kind === "root" ? { ...value, seen: writeObserved(value.seen) } : value;
    case "notDelivered":
      return { ...value, lateReceipt: value.lateReceipt ?? undefined };
    default:
      return value;
  }
}
function writeSource(value: AttentionFacts["root"]): v.InferInput<typeof listSource> {
  return {
    ...value,
    grouping: value.grouping === "ordinary" ? undefined : value.grouping,
    readThrough: value.readThrough ?? undefined,
    requests: value.requests.length ? value.requests : undefined,
    rounds: value.rounds.length
      ? value.rounds.map((f) => ({
          ...f,
          round: {
            ...f.round,
            attempt: { ...f.round.attempt, phase: writePhase(f.round.attempt.phase) },
          },
          quota: f.quota ? { resetAt: f.quota.resetAt ?? undefined } : undefined,
          review: f.review
            ? {
                kind: f.review.kind === "work" ? undefined : f.review.kind,
                deferredAtEnd: f.review.deferredAtEnd || undefined,
              }
            : undefined,
        }))
      : undefined,
  };
}
export function listWireChange(change: SubscriptionPage["changes"][number]) {
  switch (change.kind) {
    case "window.enter":
    case "window.leave":
      return change.key.objectType === "thread"
        ? { kind: change.kind, key: { id: change.key.id } }
        : change;
    case "thread.summary":
      return { kind: change.kind, summary: writeSummary(change.summary) };
    case "list.counts": {
      const c = change.counts;
      return {
        kind: change.kind,
        counts: {
          active: c.active || undefined,
          pinned: c.pinned || undefined,
          snoozed: c.snoozed || undefined,
          settled: c.settled || undefined,
          archived: c.archived || undefined,
        },
      };
    }
    case "attention.facts": {
      const f = change.facts;
      return {
        kind: change.kind,
        facts: {
          ...f,
          root: writeSource(f.root),
          descendants: f.descendants.length ? f.descendants.map(writeSource) : undefined,
        },
      };
    }
    default:
      return change;
  }
}
export function subscriptionWirePage(page: SubscriptionPage) {
  return page.through.shapeVersion === 2 && page.through.scope.kind === "list"
    ? { ...page, changes: page.changes.map(listWireChange) }
    : page;
}

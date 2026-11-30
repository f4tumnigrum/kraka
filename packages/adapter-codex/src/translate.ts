import type { AdapterEventPayload, PermissionEffectiveAt, RoundEnd } from "@kraka/environment";
import type {
  AttemptId,
  DeliveryId,
  NativeItemId,
  NativeRootTurnId,
  NativeSessionId,
} from "@kraka/protocol";
import type { CodexNativeFrame } from "./native";
type TokenReport = Extract<CodexNativeFrame, { method: "thread/tokenUsage/updated" }>["last"];
const categories = [
  "uncachedInput",
  "cacheRead",
  "cacheWrite",
  "output",
  "reasoning",
  "total",
] as const;
export type CodexTurnState = {
  usage?: { round: TokenReport; total: TokenReport; last: TokenReport };
  sessionId: NativeSessionId;
  root: NativeRootTurnId;
  attemptId: AttemptId;
  deliveryId: DeliveryId;
  startedAt: number | null;
  ended: boolean;
  received: boolean;
  finals: ReadonlySet<string>;
  tools: ReadonlySet<string>;
  terminal: { observedAt: number | null; outcome: RoundEnd } | null;
  /** Reasoning items whose published summary has started. Their raw text is then not shown twice. */
  summaries?: ReadonlySet<string>;
  /** The last plan as received, so a repeated notification is not a second replacement. */
  plan?: string;
  /** Native child threads named by this root, with the child root once that thread proves one. */
  children?: ReadonlyMap<string, { root: NativeRootTurnId | null; state: ChildState | null }>;
};
type ChildState = Extract<AdapterEventPayload, { kind: "childChanged" }>["state"];
const planStates = { pending: "pending", inProgress: "active", completed: "complete" } as const;
function milliseconds(raw: unknown) {
  if (typeof raw !== "number") return null;
  const ms = raw * 1000;
  return Number.isSafeInteger(ms) && ms >= 0 ? ms : null;
}
export function translateCodexFrame(
  frame: CodexNativeFrame,
  state: CodexTurnState,
  observedAt: number | null = null,
) {
  const events: AdapterEventPayload[] = [];
  let next = state;
  let lookup = false;
  const { attemptId, root } = state;
  const child = state.children?.get(frame.threadId);
  if (child && "turn" in frame && frame.threadId !== state.sessionId && !state.ended) {
    // A child is registered by its own thread's root. The parent's tool item alone proves no root.
    const { turn } = frame;
    const started = frame.method === "turn/started" || turn.status === "inProgress";
    // A repeated start of the same root says nothing new.
    if (started && child.root !== null) return { state, events, lookup };
    const reported: ChildState = started
      ? "started"
      : turn.status === "completed"
        ? "completed"
        : turn.status === "interrupted"
          ? "stopped"
          : "failed";
    const settled =
      child.state === "completed" || child.state === "failed" || child.state === "stopped";
    if (settled || (child.root !== null && child.root !== turn.id) || child.state === reported)
      return { state, events, lookup };
    events.push({
      kind: "childChanged",
      attemptId,
      childId: turn.id,
      parentId: root,
      origin: "nativeTask",
      state: reported,
      run: frame.threadId,
    });
    const children = new Map(state.children).set(frame.threadId, {
      root: turn.id,
      state: reported,
    });
    return { state: { ...state, children }, events, lookup };
  }
  if (frame.threadId !== state.sessionId || state.ended) return { state, events, lookup };
  if (frame.method === "serverRequest/resolved" || frame.method === "callback")
    return { state, events, lookup };
  if ("turn" in frame) {
    const { turn } = frame;
    if (
      (frame.method === "turn/completed" && turn.status === "inProgress") ||
      turn.id !== root ||
      (turn.rootTurnId != null && turn.rootTurnId !== root)
    )
      return { state, events, lookup };
    if (frame.method === "turn/started") {
      const at = milliseconds(turn.startedAt);
      if (at !== null && state.startedAt === null && !state.terminal) {
        next = { ...state, startedAt: at };
        events.push({ kind: "roundStarted", attemptId, nativeRootTurnId: root, at });
      }
    } else {
      const terminal = state.terminal ?? { observedAt, outcome: turn.outcome };
      const endedAt = milliseconds(turn.completedAt);
      if (endedAt === null || endedAt < (state.startedAt ?? 0)) {
        lookup = state.terminal === null;
        next = { ...state, terminal };
      } else {
        next = { ...state, terminal, ended: true };
        events.push({
          kind: "roundEnded",
          attemptId,
          nativeRootTurnId: root,
          endedAt,
          outcome: terminal.outcome,
          endTimeEvidence: {
            source: "executorReported",
            executorEndedAt: endedAt,
            environmentObservedAt: terminal.observedAt,
          },
        });
      }
    }
  } else if (frame.turnId === root && !state.terminal) {
    if (frame.method === "thread/tokenUsage/updated") {
      const before = state.usage;
      if (
        before &&
        categories.every(
          (key) => frame.total[key] === before.total[key] && frame.last[key] === before.last[key],
        )
      )
        return { state, events, lookup };
      const round = { ...frame.last };
      if (before) {
        for (const key of categories) {
          const from = before.total[key],
            through = frame.total[key],
            prior = before.round[key];
          round[key] =
            from !== null &&
            through !== null &&
            prior !== null &&
            through >= from &&
            Number.isSafeInteger(prior + through - from)
              ? prior + (through - from)
              : null;
        }
      }
      next = { ...state, usage: { round, total: frame.total, last: frame.last } };
      for (const [scope, counters] of [
        ["round", round],
        ["session", frame.total],
      ] as const) {
        events.push({
          kind: "usageUpdated",
          attemptId,
          scope,
          counters,
          sourceId: scope === "session" ? state.sessionId : root,
          cost: null,
          currency: null,
          priceSource: "unknown",
        });
      }
    } else if (frame.method === "turn/plan/updated") {
      const items = frame.plan.map((step, i) => ({
        id: String(i + 1),
        text: step.step,
        state:
          step.status === "inProgress" || step.status === "completed"
            ? planStates[step.status]
            : planStates.pending,
      }));
      const plan = JSON.stringify(items);
      if (plan !== state.plan) {
        next = { ...state, plan };
        events.push({ kind: "planChanged", attemptId, items });
      }
    } else if (frame.method === "item/reasoning/summaryPartAdded") {
      // Parts keep their order. A later part starts a new paragraph of the same item.
      if (frame.summaryIndex > 0 && !state.finals.has(frame.itemId))
        events.push({
          kind: "contentDelta",
          attemptId,
          itemId: frame.itemId,
          role: "reasoning",
          text: "\n\n",
          finalText: null,
        });
    } else if ("delta" in frame) {
      const summary = frame.method === "item/reasoning/summaryTextDelta";
      if (
        (summary || frame.method === "item/reasoning/textDelta") &&
        !state.finals.has(frame.itemId) &&
        (summary || !state.summaries?.has(frame.itemId))
      ) {
        if (summary && !state.summaries?.has(frame.itemId))
          next = { ...state, summaries: new Set(state.summaries).add(frame.itemId) };
        events.push({
          kind: "contentDelta",
          attemptId,
          itemId: frame.itemId,
          role: "reasoning",
          text: frame.delta,
          finalText: null,
        });
      }
      if (frame.method === "item/agentMessage/delta" && !state.finals.has(frame.itemId))
        events.push({
          kind: "contentDelta",
          attemptId,
          itemId: frame.itemId,
          role: "assistant",
          text: frame.delta,
          finalText: null,
        });
      if (frame.method === "item/commandExecution/outputDelta" && state.tools.has(frame.itemId))
        events.push({
          kind: "toolActivity",
          attemptId,
          callId: frame.itemId,
          relationship: { kind: "root", nativeRootTurnId: root },
          phase: "progress",
          input: null,
          output: { text: frame.delta },
        });
    } else {
      const { item } = frame;
      if (item.type === "userMessage" && item.clientId === state.deliveryId && !state.received) {
        next = { ...state, received: true };
        events.push({
          kind: "deliveryReceived",
          attemptId,
          deliveryId: state.deliveryId,
          receipt: { kind: "input", sessionId: state.sessionId, itemId: item.id },
        });
      }
      if (
        item.type === "agentMessage" &&
        frame.method === "item/completed" &&
        !state.finals.has(item.id)
      ) {
        next = { ...state, finals: new Set(state.finals).add(item.id) };
        events.push({
          kind: "contentDelta",
          attemptId,
          itemId: item.id,
          role: "assistant",
          text: "",
          finalText: item.text,
        });
      }
      if (
        item.type === "reasoning" &&
        frame.method === "item/completed" &&
        !state.finals.has(item.id)
      ) {
        // The published summary is shown when there is one. Reasoning that was not published is not made up.
        const parts = item.summary?.length ? item.summary : (item.content ?? []);
        if (parts.length) {
          next = { ...state, finals: new Set(state.finals).add(item.id) };
          events.push({
            kind: "contentDelta",
            attemptId,
            itemId: item.id,
            role: "reasoning",
            text: "",
            finalText: parts.join("\n\n"),
          });
        }
      }
      if (item.type === "collabAgentToolCall" || item.type === "subAgentActivity") {
        const threads =
          item.type === "subAgentActivity" ? [item.agentThreadId] : (item.receiverThreadIds ?? []);
        const children = new Map(state.children);
        for (const thread of threads)
          if (thread !== state.sessionId && !children.has(thread))
            children.set(thread, { root: null, state: null });
        // Activity the parent reports for a child whose root is already known moves it on.
        const agent = item.type === "subAgentActivity" ? item.agentThreadId : null;
        const working = agent === null ? undefined : children.get(agent);
        if (agent !== null && working?.root && working.state === "started") {
          children.set(agent, { root: working.root, state: "active" });
          events.push({
            kind: "childChanged",
            attemptId,
            childId: working.root,
            parentId: root,
            origin: "nativeTask",
            state: "active",
            run: agent,
          });
          next = { ...state, children };
        } else if (children.size !== (state.children?.size ?? 0)) next = { ...state, children };
        // Without a child root the call is still shown as the tool activity it is.
        const start = frame.method === "item/started",
          tools = new Set(next.tools);
        if (start !== tools.has(item.id)) {
          if (start) tools.add(item.id);
          else tools.delete(item.id);
          next = { ...next, tools };
          events.push({
            kind: "toolActivity",
            attemptId,
            callId: item.id,
            relationship: { kind: "root", nativeRootTurnId: root },
            phase: start ? "started" : "ended",
            input: start
              ? item.type === "subAgentActivity"
                ? { tool: "subAgentActivity", kind: item.kind ?? null, threads }
                : { tool: item.tool, threads }
              : null,
            output: start
              ? null
              : { status: item.type === "collabAgentToolCall" ? (item.status ?? null) : null },
          });
        }
      }
      if (item.type === "fileChange" && frame.method === "item/completed") {
        for (const change of item.changes) {
          const destination = change.kind.type === "update" ? (change.kind.movePath ?? null) : null;
          events.push({
            kind: "fileChanged",
            itemId: item.id,
            attemptId,
            path: change.path,
            destination,
            patch: change.diff,
            change:
              change.kind.type === "add"
                ? "created"
                : change.kind.type === "delete"
                  ? "deleted"
                  : destination
                    ? "moved"
                    : "modified",
          });
        }
      }
      if (item.type === "commandExecution") {
        const start = frame.method === "item/started",
          tools = new Set(state.tools);
        if (start !== tools.has(item.id)) {
          if (start) tools.add(item.id);
          else tools.delete(item.id);
          next = { ...state, tools };
          events.push({
            kind: "toolActivity",
            attemptId,
            callId: item.id,
            relationship: { kind: "root", nativeRootTurnId: root },
            phase: start ? "started" : "ended",
            input: start ? { command: item.command, ...(item.cwd ? { cwd: item.cwd } : {}) } : null,
            output: start
              ? null
              : {
                  text: item.aggregatedOutput,
                  exitCode: item.exitCode,
                  status: item.status ?? null,
                  truncated: item.truncated ?? false,
                },
          });
        }
      }
    }
  }
  return { state: next, events, lookup };
}

export type CompactionBinding = { nativeSessionId: NativeSessionId; epoch: number };
type TurnEnd = "completed" | "failed" | "interrupted" | "unknown";
export type CompactionEvidence = {
  binding: { issued: CompactionBinding; observed: CompactionBinding };
  deliveryId: DeliveryId;
  compactionItemId: NativeItemId | null;
  nativeTurnId: NativeRootTurnId | null;
  itemStatus: "unseen" | "started" | "completed";
  turnStatus: "unseen" | "inProgress" | TurnEnd;
};
export type CompactionOutcome =
  | { kind: "isolated" | "pending" | "completed" | "unknown" }
  | { kind: "failed"; reason: string };
/** A compact settles on the completed item and the end of the turn that carried it, never on one alone. */
export function observeCompaction(e: CompactionEvidence): CompactionOutcome {
  const { issued, observed } = e.binding;
  if (issued.nativeSessionId !== observed.nativeSessionId || issued.epoch !== observed.epoch)
    return { kind: "isolated" };
  if (e.compactionItemId === null || e.nativeTurnId === null) return { kind: "pending" };
  if (e.turnStatus === "failed" || e.turnStatus === "interrupted")
    return { kind: "failed", reason: `Codex compaction turn ${e.turnStatus}` };
  if (e.turnStatus === "unknown") return { kind: "unknown" };
  if (e.turnStatus !== "completed") return { kind: "pending" };
  return { kind: e.itemStatus === "completed" ? "completed" : "unknown" };
}
export type CompactionWatch = Omit<CompactionEvidence, "binding"> & {
  binding: CompactionBinding;
  summary: string | null;
  firstKeptEntryId: string | null;
  /** Ends seen before the compaction item named its turn. */
  turnEnds: readonly { id: NativeRootTurnId; status: TurnEnd }[];
};
export function compactionWatch(binding: CompactionBinding, deliveryId: DeliveryId) {
  const watch: CompactionWatch = {
    binding,
    deliveryId,
    compactionItemId: null,
    nativeTurnId: null,
    itemStatus: "unseen",
    turnStatus: "unseen",
    summary: null,
    firstKeptEntryId: null,
    turnEnds: [],
  };
  return watch;
}
/** Pair maintenance frames with one compact delivery. The business root and foreign bindings never match. */
export function translateCompactionFrame(
  frame: CodexNativeFrame,
  watch: CompactionWatch,
  observed: CompactionBinding,
  businessRoot: NativeRootTurnId | null,
): { watch: CompactionWatch; outcome: CompactionOutcome } {
  let next = watch;
  const result = () => ({
    watch: next,
    outcome: observeCompaction({ ...next, binding: { issued: watch.binding, observed } }),
  });
  if (
    frame.threadId !== watch.binding.nativeSessionId ||
    observed.nativeSessionId !== watch.binding.nativeSessionId ||
    observed.epoch !== watch.binding.epoch
  )
    return { watch, outcome: { kind: "isolated" } };
  if ("turn" in frame) {
    const { turn } = frame;
    if (turn.id === businessRoot || (turn.rootTurnId != null && turn.rootTurnId !== turn.id))
      return result();
    const status: TurnEnd | "inProgress" =
      frame.method === "turn/started" || turn.status === "inProgress"
        ? "inProgress"
        : turn.status === "completed" || turn.status === "failed" || turn.status === "interrupted"
          ? turn.status
          : "unknown";
    if (status === "inProgress") {
      if (turn.id === watch.nativeTurnId && watch.turnStatus === "unseen")
        next = { ...watch, turnStatus: status };
    } else if (watch.nativeTurnId === null) {
      if (!watch.turnEnds.some((t) => t.id === turn.id))
        next = { ...watch, turnEnds: [...watch.turnEnds.slice(-15), { id: turn.id, status }] };
    } else if (
      turn.id === watch.nativeTurnId &&
      (watch.turnStatus === "unseen" || watch.turnStatus === "inProgress")
    )
      next = { ...watch, turnStatus: status };
    return result();
  }
  if (
    (frame.method !== "item/started" && frame.method !== "item/completed") ||
    frame.item.type !== "contextCompaction" ||
    frame.turnId === businessRoot
  )
    return result();
  const { item } = frame;
  if (watch.compactionItemId === null) {
    const ended = watch.turnEnds.find((t) => t.id === frame.turnId);
    next = {
      ...watch,
      compactionItemId: item.id,
      nativeTurnId: frame.turnId,
      turnStatus: ended?.status ?? watch.turnStatus,
      turnEnds: [],
    };
  } else if (item.id !== watch.compactionItemId || frame.turnId !== watch.nativeTurnId)
    return result();
  if (frame.method === "item/completed") {
    if (next.itemStatus !== "completed")
      next = {
        ...next,
        itemStatus: "completed",
        summary: item.summary ?? null,
        firstKeptEntryId: item.firstKeptEntryId ?? null,
      };
  } else if (next.itemStatus === "unseen") next = { ...next, itemStatus: "started" };
  return result();
}
export type NativeTurnRow = { id: NativeRootTurnId; status: string };
type Refusal = { kind: "refused"; reason: "ambiguous" | "active" | "mismatch" };
/** `thread/fork.lastTurnId` keeps the selected ended turn in the child. */
export function forkBoundary(
  history: readonly NativeTurnRow[],
  target: NativeRootTurnId,
  complete: boolean,
): { kind: "fork"; lastTurnId: NativeRootTurnId; kept: number } | { kind: "absent" } | Refusal {
  const matches = history.flatMap((t, i) => (t.id === target ? [i] : []));
  const at = matches[0];
  if (at === undefined)
    return complete ? { kind: "refused", reason: "mismatch" } : { kind: "absent" };
  if (matches.length > 1) return { kind: "refused", reason: "ambiguous" };
  if (history[at]?.status === "inProgress") return { kind: "refused", reason: "active" };
  return { kind: "fork", lastTurnId: target, kept: at + 1 };
}
/** `thread/revert.beforeTurnId` names the first turn to remove. Inherited turns before the host's own roots stay. */
export function revertBoundary(
  history: readonly NativeTurnRow[],
  expected: readonly NativeRootTurnId[],
  keep: number,
  complete: boolean,
):
  | { kind: "done" }
  | { kind: "revert"; beforeTurnId: NativeRootTurnId; remaining: readonly NativeRootTurnId[] }
  | { kind: "absent" }
  | Refusal {
  const ids = history.map((t) => t.id);
  if (history.some((t) => t.status === "inProgress")) return { kind: "refused", reason: "active" };
  if (new Set(ids).size !== ids.length) return { kind: "refused", reason: "ambiguous" };
  const kept = expected.slice(0, keep),
    removed = expected.slice(keep);
  const endsWithKept = (rows: readonly NativeRootTurnId[]) =>
    rows.length >= kept.length && kept.every((id, i) => rows[rows.length - kept.length + i] === id);
  const first = removed[0];
  const at = first === undefined ? -1 : ids.indexOf(first);
  if (at < 0) {
    if (removed.some((id) => ids.includes(id))) return { kind: "refused", reason: "mismatch" };
    if (endsWithKept(ids)) return { kind: "done" };
    return complete ? { kind: "refused", reason: "mismatch" } : { kind: "absent" };
  }
  const remaining = ids.slice(0, at),
    suffix = ids.slice(at);
  if (
    first === undefined ||
    suffix.length !== removed.length ||
    suffix.some((id, i) => id !== removed[i]) ||
    !endsWithKept(remaining)
  )
    return { kind: "refused", reason: "mismatch" };
  return { kind: "revert", beforeTurnId: first, remaining };
}
export type CodexPolicyState = {
  /** The mode new approval requests are issued under. */
  effective: string;
  /** A selected mode waiting for the next turn. */
  queued: string | null;
  /** Each issued request keeps the mode it was opened with. */
  requests: ReadonlyMap<string, string>;
};
export const codexPolicy = (mode: string): CodexPolicyState => ({
  effective: mode,
  queued: null,
  requests: new Map(),
});
export function policyRequestIssued(state: CodexPolicyState, requestId: string): CodexPolicyState {
  return state.requests.has(requestId)
    ? state
    : { ...state, requests: new Map(state.requests).set(requestId, state.effective) };
}
/** Ordinary policy and sandbox changes wait for the next turn. Only a verified reviewer update reaches later steps. */
export function policySelected(
  state: CodexPolicyState,
  selected: string,
  live: { turnActive: boolean; reviewerUpdate: boolean },
): { state: CodexPolicyState; effectiveAt: PermissionEffectiveAt } {
  if (live.turnActive && live.reviewerUpdate)
    return { state: { ...state, effective: selected, queued: null }, effectiveAt: "nextTool" };
  return { state: { ...state, queued: selected }, effectiveAt: "nextTurn" };
}
export function policyTurnStarted(state: CodexPolicyState): {
  state: CodexPolicyState;
  applied: string | null;
} {
  if (state.queued === null) return { state, applied: null };
  return { state: { ...state, effective: state.queued, queued: null }, applied: state.queued };
}

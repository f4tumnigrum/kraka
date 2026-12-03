import type {
  AdapterEventPayload,
  AdapterJsonValue,
  PermissionEffectiveAt,
  RoundEnd,
} from "@kraka/environment";
import type {
  AttemptId,
  DeliveryId,
  NativeItemId,
  NativeRootTurnId,
  NativeSessionId,
  ToolActivityFileChange,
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
  summaries?: ReadonlySet<string>;
  plan?: string;
  children?: ReadonlyMap<string, { root: NativeRootTurnId | null; state: ChildState | null }>;
  model?: string;
  compaction?: CodexCompactionLimits;
  compacted?: ReadonlySet<string>;
};
export type CodexCompactionLimits = {
  contextWindow: number | null;
  limit: number | null;
  scope: string | null;
};
export function autoCompactAt(limits: CodexCompactionLimits | undefined, window: number | null) {
  if (limits?.scope != null && limits.scope !== "total") return null;
  const context =
    limits?.contextWindow ?? (window === null ? null : Math.round((window * 100) / 95));
  const ceiling = context === null ? null : Math.floor((context * 9) / 10);
  const configured = limits?.limit ?? null;
  if (ceiling === null) return configured;
  return configured === null ? ceiling : Math.min(configured, ceiling);
}
type ChildState = Extract<AdapterEventPayload, { kind: "childChanged" }>["state"];
const planStates = { pending: "pending", inProgress: "active", completed: "complete" } as const;
type Item = Extract<CodexNativeFrame, { method: "item/started" | "item/completed" }>["item"];
type FileChange = Extract<Item, { type: "fileChange" }>["changes"][number];
type Fields = { readonly [key: string]: AdapterJsonValue };
function isFields(value: AdapterJsonValue | undefined): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function duration(raw: number | null | undefined) {
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 0
    ? { facts: { durationMs: raw } }
    : {};
}
function fileRows(content: string, sign: string) {
  const rows = content.split("\n");
  if (rows.at(-1) === "") rows.pop();
  return { count: rows.length, text: rows.map((row) => sign + row + "\n").join("") };
}
function movedTo(kind: FileChange["kind"]) {
  return kind.type === "update" ? kind.movePath || kind.move_path || null : null;
}
function nativeDiff(change: FileChange) {
  return movedTo(change.kind) ? change.diff.replace(/\n*Moved to: [^\n]*\n?$/, "\n") : change.diff;
}
function changePatch(change: FileChange) {
  const file = change.path.replace(/^\/+/, "");
  const raw = nativeDiff(change);
  const diff = raw.endsWith("\n") || !raw.length ? raw : raw + "\n";
  const headed = /^(?:diff --git |--- \S)/.test(diff);
  const hunked = headed || /^@@ /m.test(diff);
  if (change.kind.type === "update") {
    const moved = movedTo(change.kind)?.replace(/^\/+/, "") || file;
    return headed ? diff : hunked ? `--- a/${file}\n+++ b/${moved}\n${diff}` : null;
  }
  if (hunked) return headed ? diff : `--- a/${file}\n+++ b/${file}\n${diff}`;
  const created = change.kind.type === "add";
  const rows = fileRows(diff, created ? "+" : "-");
  const head = created ? `--- /dev/null\n+++ b/${file}\n` : `--- a/${file}\n+++ /dev/null\n`;
  if (!rows.count) return head;
  return (
    head + (created ? `@@ -0,0 +1,${rows.count} @@\n` : `@@ -1,${rows.count} +0,0 @@\n`) + rows.text
  );
}
function fileChanges(changes: readonly FileChange[]): ToolActivityFileChange[] {
  return changes.flatMap((change) => {
    const destination = movedTo(change.kind);
    return change.path
      ? [
          {
            path: change.path,
            destination,
            patch: changePatch(change),
            change:
              change.kind.type === "add"
                ? ("created" as const)
                : change.kind.type === "delete"
                  ? ("deleted" as const)
                  : destination
                    ? ("moved" as const)
                    : ("modified" as const),
          },
        ]
      : [];
  });
}
function resultText(result: AdapterJsonValue | undefined, error: AdapterJsonValue | undefined) {
  if (isFields(error) && typeof error.message === "string") return error.message;
  if (typeof error === "string") return error;
  if (result === undefined || result === null) return null;
  const content = isFields(result) ? result.content : undefined;
  if (Array.isArray(content)) {
    const texts = content.flatMap((block: AdapterJsonValue) =>
      isFields(block) && typeof block.text === "string" ? [block.text] : [],
    );
    if (texts.length === content.length) return texts.join("\n");
  }
  return typeof result === "string" ? result : JSON.stringify(result);
}
function settledStatus(status: string | null | undefined, failed = false) {
  return failed || status === "failed" || status === "declined"
    ? "failed"
    : status === "inProgress"
      ? null
      : "completed";
}
function toolCall(item: Item, start: boolean) {
  const phase = start ? ("started" as const) : ("ended" as const);
  if (item.type === "fileChange") {
    const status = settledStatus(item.status);
    const changes = start || status === "failed" ? [] : fileChanges(item.changes);
    const paths = item.changes.flatMap((change) => (change.path ? [change.path] : []));
    return {
      tool: { name: "apply_patch", hint: "edit" as const },
      phase,
      input: paths.length ? { paths } : null,
      output: start ? null : { text: null, status },
      ...(changes.length ? { changes } : {}),
    };
  }
  if (item.type === "mcpToolCall") {
    const failed = item.error !== undefined && item.error !== null;
    return {
      tool: {
        name: `mcp__${item.server || "server"}__${item.tool || "tool"}`,
        hint: "other" as const,
      },
      phase,
      input: item.arguments ?? null,
      output: start
        ? null
        : { text: resultText(item.result, item.error), status: settledStatus(item.status, failed) },
      ...(start ? {} : duration(item.durationMs)),
    };
  }
  if (item.type !== "webSearch") return null;
  const action = isFields(item.action) ? item.action : {};
  const query =
    item.query ||
    (typeof action.query === "string" ? action.query : "") ||
    (Array.isArray(action.queries) && typeof action.queries[0] === "string"
      ? action.queries[0]
      : "");
  const input = {
    ...(query ? { query } : {}),
    ...(typeof action.url === "string" ? { url: action.url } : {}),
    ...(typeof action.pattern === "string" ? { pattern: action.pattern } : {}),
  };
  const sources = start ? [] : searchSources(action, item.results);
  return {
    tool: { name: "webSearch", hint: "webSearch" as const },
    phase,
    input: Object.keys(input).length ? input : null,
    output: start ? null : { text: null, status: "completed" },
    ...(sources.length ? { facts: { sources } } : {}),
  };
}
function searchSources(action: Fields, results: readonly AdapterJsonValue[] | null | undefined) {
  const found = new Map<string, string | null>();
  const add = (url: AdapterJsonValue | undefined, title: AdapterJsonValue | undefined) => {
    if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return;
    const named = typeof title === "string" && title.trim() ? title.trim() : null;
    if (!found.has(url) || (found.get(url) === null && named)) found.set(url, named);
  };
  add(action.url, undefined);
  for (const result of results ?? [])
    if (isFields(result)) add(result.url ?? result.link ?? result.uri, result.title ?? result.name);
  return [...found].map(([url, title]) => ({ url, title }));
}
function milliseconds(raw: unknown) {
  if (typeof raw !== "number") return null;
  const ms = raw * 1000;
  return Number.isSafeInteger(ms) && ms >= 0 ? ms : null;
}
function contextTokens(last: TokenReport) {
  if (last.total !== null) return last.total;
  const parts = [last.uncachedInput, last.cacheRead, last.cacheWrite, last.output];
  return parts.every((part) => part !== null)
    ? parts.reduce<number>((sum, part) => sum + (part ?? 0), 0)
    : null;
}
function compactedNotice(state: CodexTurnState, observedAt: number | null): AdapterEventPayload {
  return {
    kind: "sessionObservation",
    sourceId: state.sessionId,
    category: "history",
    observedAt: observedAt ?? 0,
    redactedSummary: "Codex compacted the conversation automatically to stay within its context",
  };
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
    const { turn } = frame;
    const started = frame.method === "turn/started" || turn.status === "inProgress";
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
          ...(state.model ? { model: state.model } : {}),
          cost: null,
          currency: null,
          priceSource: "unknown",
        });
      }
      events.push({
        kind: "contextUpdated",
        attemptId,
        usedTokens: contextTokens(frame.last),
        ...(frame.window == null ? {} : { windowTokens: frame.window }),
        autoCompactAt: autoCompactAt(state.compaction, frame.window),
      });
    } else if (frame.method === "model/rerouted") {
      if (frame.toModel !== state.model) next = { ...state, model: frame.toModel };
    } else if (frame.method === "thread/compacted") {
      if (!state.compacted?.size) {
        next = { ...state, compacted: new Set([`turn:${frame.turnId}`]) };
        events.push(compactedNotice(state, observedAt));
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
          tool: { name: "commandExecution", hint: "command" },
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
      if (
        item.type === "contextCompaction" &&
        frame.method === "item/completed" &&
        !state.compacted?.has(item.id) &&
        !state.compacted?.has(`turn:${root}`)
      ) {
        next = { ...state, compacted: new Set(state.compacted).add(item.id) };
        events.push(compactedNotice(state, observedAt));
      }
      if (item.type === "collabAgentToolCall" || item.type === "subAgentActivity") {
        const threads =
          item.type === "subAgentActivity" ? [item.agentThreadId] : (item.receiverThreadIds ?? []);
        const children = new Map(state.children);
        for (const thread of threads)
          if (thread !== state.sessionId && !children.has(thread))
            children.set(thread, { root: null, state: null });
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
            tool: {
              name: item.type === "collabAgentToolCall" && item.tool ? item.tool : item.type,
              hint: "agent",
            },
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
          const destination = movedTo(change.kind);
          events.push({
            kind: "fileChanged",
            itemId: item.id,
            attemptId,
            path: change.path,
            destination,
            patch: nativeDiff(change),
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
      const call = toolCall(item, frame.method === "item/started");
      if (call && (call.phase === "ended" || !next.tools.has(item.id))) {
        const tools = new Set(next.tools);
        if (call.phase === "started") tools.add(item.id);
        else tools.delete(item.id);
        next = { ...next, tools };
        events.push({
          kind: "toolActivity",
          attemptId,
          callId: item.id,
          relationship: { kind: "root", nativeRootTurnId: root },
          ...call,
        });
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
            tool: { name: item.type, hint: "command" },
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
            ...(start ? {} : duration(item.durationMs)),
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
  effective: string;
  queued: string | null;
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

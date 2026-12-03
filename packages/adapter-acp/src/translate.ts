import type { AdapterEventPayload, AdapterJsonValue, RoundEnd } from "@kraka/environment";
import type {
  NativeSessionId,
  NativeRootTurnId,
  NativeItemId,
  DeliveryId,
  AttemptId,
  ContextOperationObservation,
  ThreadId,
  ToolActivityFileChange,
  ToolKind,
} from "@kraka/protocol";
import type { AcpBlock, AcpPromptUsage, AcpToolContent, AcpUpdate } from "./native";

type ToolActivity = Extract<AdapterEventPayload, { kind: "toolActivity" }>;
type AdapterToolName = NonNullable<ToolActivity["tool"]>;
type AdapterToolFacts = NonNullable<ToolActivity["facts"]>;

export type AcpTurnState = {
  sessionId: NativeSessionId;
  root: NativeRootTurnId;
  itemId: NativeItemId;
  attemptId: AttemptId;
  deliveryId: DeliveryId;
  cancelled: boolean;
  ended: boolean;
};
export type PromptEnd =
  | { stopReason: string; observedAt: number; usage?: AcpPromptUsage | null; sourceId?: string }
  | { code: number; observedAt: number; safeMessage: string; detail?: string | null };
const usageWords =
  /\b(quota|rate[ _-]?limit(ed)?|usage[ _-]?limit|resource[ _-]?exhausted|too many requests|429)\b/i;
export function acpFailure(code: number, safeMessage: string, detail: string | null) {
  if (code === -32000) return { kind: "authentication", message: safeMessage } as const;
  if (detail !== null && usageWords.test(detail))
    return { kind: "usageLimit", resetAt: null } as const;
  return { kind: "operationRejected", message: safeMessage } as const;
}
const stopMessages: Readonly<Record<string, string>> = {
  max_tokens: "The agent reached its maximum number of tokens for this turn.",
  max_turn_requests: "The agent reached its maximum number of requests for this turn.",
  refusal: "The agent refused to continue this turn.",
};
export function translateAcpFrame(
  frame: PromptEnd,
  state: AcpTurnState,
): { state: AcpTurnState; events: AdapterEventPayload[] } {
  if (state.ended) return { state, events: [] };
  const { sessionId, itemId, attemptId, deliveryId } = state;
  let outcome: RoundEnd;
  const usage: AdapterEventPayload[] = [];
  if ("code" in frame) {
    outcome =
      frame.code === -32800 && state.cancelled
        ? { reason: "stopped", nativeReason: "-32800" }
        : {
            reason: "failed",
            nativeReason: String(frame.code),
            failure: acpFailure(frame.code, frame.safeMessage, frame.detail ?? null),
          };
  } else {
    const reason = frame.stopReason;
    if (reason === "end_turn" || reason === "cancelled")
      outcome = { reason: reason === "end_turn" ? "completed" : "stopped", nativeReason: reason };
    else if (stopMessages[reason])
      outcome = {
        reason: "failed",
        nativeReason: reason,
        failure: { kind: "operationRejected", message: stopMessages[reason] ?? reason },
      };
    else outcome = { reason: "unknown", nativeReason: reason };
    const u = frame.usage;
    if (u && frame.sourceId)
      usage.push({
        kind: "usageUpdated",
        sourceId: frame.sourceId,
        attemptId,
        scope: "round",
        counters: {
          uncachedInput: u.cachedRead === null && u.cachedWrite === null ? u.input : null,
          cacheRead: u.cachedRead,
          cacheWrite: u.cachedWrite,
          output: u.output,
          reasoning: u.thought,
          total: u.total,
        },
        cost: null,
        currency: null,
        priceSource: "unknown",
      });
  }
  return {
    state: { ...state, ended: true },
    events: [
      ...usage,
      {
        kind: "deliveryReceived",
        attemptId,
        deliveryId,
        receipt: { kind: "input", sessionId, itemId },
      },
      {
        kind: "roundEnded",
        attemptId,
        nativeRootTurnId: state.root,
        endedAt: frame.observedAt,
        endTimeEvidence: {
          source: "environmentObserved",
          executorEndedAt: null,
          environmentObservedAt: frame.observedAt,
        },
        outcome,
      },
    ],
  };
}

type PlanItem = { id: string; text: string; state: "pending" | "active" | "complete" };
type ToolMemory = {
  name: AdapterToolName | null;
  sent: string;
  diffs: readonly Extract<AcpToolContent, { type: "diff" }>[];
};
export type AcpLiveState = {
  attemptId: AttemptId;
  root: NativeRootTurnId | null;
  key: string;
  tools: ReadonlyMap<string, ToolMemory>;
  plans: readonly { planId: string; items: readonly PlanItem[] }[];
};
export function emptyLive(attemptId: AttemptId, key: string): AcpLiveState {
  return { attemptId, root: null, key, tools: new Map(), plans: [] };
}
const toolKinds: Readonly<Record<string, ToolKind>> = {
  read: "read",
  edit: "edit",
  delete: "edit",
  move: "edit",
  search: "search",
  execute: "command",
  fetch: "fetch",
  think: "other",
  switch_mode: "plan",
  other: "other",
};
export function acpToolName(
  title: string | null,
  name: string | null,
  kind: string | null,
): AdapterToolName | null {
  const label = title || name || kind;
  if (!label) return null;
  if (kind === null) return { name: label };
  return { name: label, hint: toolKinds[kind] ?? "other" };
}
const planStates: Readonly<Record<string, PlanItem["state"]>> = {
  pending: "pending",
  in_progress: "active",
  completed: "complete",
};
function lines(text: string) {
  const parts = text.split("\n");
  if (parts.at(-1) === "") parts.pop();
  return parts;
}
const diffLimit = 4_000_000;
export function unifiedPatch(path: string, oldText: string | null, newText: string): string {
  const a = oldText === null ? [] : lines(oldText);
  const b = lines(newText);
  const header = [`--- ${oldText === null ? "/dev/null" : `a/${path}`}`, `+++ b/${path}`];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const body: string[] = [];
  if (midA.length * midB.length > diffLimit) {
    for (const line of midA) body.push(`-${line}`);
    for (const line of midB) body.push(`+${line}`);
  } else {
    const table: number[][] = Array.from({ length: midA.length + 1 }, () =>
      new Array<number>(midB.length + 1).fill(0),
    );
    for (let i = midA.length - 1; i >= 0; i--)
      for (let j = midB.length - 1; j >= 0; j--)
        (table[i] as number[])[j] =
          midA[i] === midB[j]
            ? ((table[i + 1] as number[])[j + 1] ?? 0) + 1
            : Math.max((table[i + 1] as number[])[j] ?? 0, (table[i] as number[])[j + 1] ?? 0);
    let i = 0;
    let j = 0;
    while (i < midA.length || j < midB.length) {
      if (i < midA.length && j < midB.length && midA[i] === midB[j]) {
        body.push(` ${midA[i]}`);
        i++;
        j++;
      } else if (
        i < midA.length &&
        (j >= midB.length ||
          ((table[i + 1] as number[])[j] ?? 0) >= ((table[i] as number[])[j + 1] ?? 0))
      ) {
        body.push(`-${midA[i]}`);
        i++;
      } else {
        body.push(`+${midB[j]}`);
        j++;
      }
    }
  }
  const context = 3;
  const before = a.slice(Math.max(0, start - context), start);
  const afterA = a.slice(endA, endA + context);
  const hunk = [...before.map((l) => ` ${l}`), ...body, ...afterA.map((l) => ` ${l}`)];
  const oldCount = before.length + midA.length + afterA.length;
  const newCount = before.length + midB.length + afterA.length;
  const oldStart = oldCount ? start - before.length + 1 : 0;
  const newStart = newCount ? start - before.length + 1 : 0;
  return [...header, `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`, ...hunk, ""].join(
    "\n",
  );
}
function toolText(content: readonly AcpToolContent[] | null) {
  if (content === null) return null;
  const parts = content.flatMap((c) => {
    if (c.type !== "content") return [];
    const t = blockOf(c.block);
    return t === null ? [] : [t];
  });
  return parts.length ? parts.join("") : null;
}
function blockOf(b: AcpBlock): string | null {
  if (b.type === "text") return b.text;
  if (b.type === "resource_link") return `[${b.name}](${b.uri})`;
  if (b.type === "resource") return b.text;
  return null;
}
function numberField(record: { readonly [key: string]: unknown } | null, ...names: string[]) {
  for (const name of names) {
    const value = record?.[name];
    if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  }
  return null;
}
function stringField(record: { readonly [key: string]: unknown } | null, name: string) {
  const value = record?.[name];
  return typeof value === "string" ? value : null;
}
export function translateAcpUpdate(
  update: AcpUpdate,
  state: AcpLiveState,
  at: { cursor: string; observedAt: number },
): { state: AcpLiveState; events: AdapterEventPayload[] } {
  const { attemptId, root } = state;
  const sourceId = (what: string) => JSON.stringify([state.key, what, at.cursor]);
  const observe = (
    category: "turn" | "content" | "toolActivity" | "other",
    summary: string,
  ): AdapterEventPayload => ({
    kind: "sessionObservation",
    sourceId: sourceId(category),
    category,
    observedAt: at.observedAt,
    redactedSummary: summary,
  });
  const none = { state, events: [] };
  switch (update.kind) {
    case "message": {
      if (update.role === "user" || root === null) return none;
      const text = blockOf(update.block);
      if (text === null)
        return {
          state,
          events: [
            observe(
              "content",
              update.block.type === "image" || update.block.type === "audio"
                ? `The agent sent ${update.block.type} content (${update.block.mimeType}) that is not shown as text.`
                : `The agent sent a ${update.block.type === "other" ? update.block.name : update.block.type} content block that is not shown as text.`,
            ),
          ],
        };
      const itemId = update.messageId ?? (JSON.stringify([root, update.role]) as NativeItemId);
      return {
        state,
        events: [
          { kind: "contentDelta", attemptId, itemId, role: update.role, text, finalText: null },
        ],
      };
    }
    case "tool": {
      if (root === null) return none;
      const memory = state.tools.get(update.callId);
      const name = acpToolName(update.title, update.name, update.toolKind) ?? memory?.name ?? null;
      const phase: "started" | "progress" | "ended" =
        update.status === "completed" || update.status === "failed"
          ? "ended"
          : !memory || update.status === "pending"
            ? "started"
            : "progress";
      const paths = update.locations?.map((l) => l.path) ?? [];
      const diffs = [
        ...(memory?.diffs ?? []).filter(
          (d) => !update.content?.some((c) => c.type === "diff" && c.path === d.path),
        ),
        ...(update.content?.flatMap((c) => (c.type === "diff" ? [c] : [])) ?? []),
      ];
      const full = toolText(update.content) ?? update.outputText;
      const sent = memory?.sent ?? "";
      let output: AdapterJsonValue = null;
      let nextSent = sent;
      if (phase === "ended") {
        const exitCode = numberField(update.output, "exitCode", "exit_code", "code");
        output = {
          text: full ?? (sent.length ? sent : null),
          status: update.status === "failed" ? "failed" : "completed",
          ...(exitCode === null ? {} : { exitCode }),
        };
        nextSent = "";
      } else if (phase === "started") {
        output = full === null ? null : { text: full };
        nextSent = full ?? sent;
      } else if (full !== null && full.startsWith(sent) && full.length > sent.length) {
        output = { text: full.slice(sent.length) };
        nextSent = full;
      }
      const facts: AdapterToolFacts = {};
      const cwd = stringField(update.input, "cwd");
      if (cwd) facts.cwd = cwd;
      const line = update.locations?.[0]?.line;
      if (typeof line === "number") facts.startLine = line;
      const stdout = stringField(update.output, "stdout");
      const stderr = stringField(update.output, "stderr");
      if (stdout !== null || stderr !== null)
        facts.streams = { stdout: stdout ?? "", stderr: stderr ?? "" };
      const changes: ToolActivityFileChange[] =
        phase === "ended" && update.status === "completed"
          ? diffs.map((d) => ({
              path: d.path,
              change: d.oldText === null ? "created" : "modified",
              destination: null,
              patch: unifiedPatch(d.path, d.oldText, d.newText),
            }))
          : [];
      const tools = new Map(state.tools);
      if (phase === "ended") tools.delete(update.callId);
      else tools.set(update.callId, { name, sent: nextSent, diffs });
      const input =
        update.input ??
        (update.title
          ? { command: update.title, ...(paths.length ? { paths } : {}) }
          : paths.length
            ? { paths }
            : null);
      return {
        state: { ...state, tools },
        events: [
          {
            kind: "toolActivity",
            attemptId,
            callId: update.callId,
            relationship: { kind: "root", nativeRootTurnId: root },
            ...(name ? { tool: name } : {}),
            ...(Object.keys(facts).length ? { facts } : {}),
            ...(changes.length ? { changes } : {}),
            phase,
            input,
            output,
          },
        ],
      };
    }
    case "plan":
    case "planMarkdown":
    case "planRemoved": {
      const planId = update.kind === "plan" ? (update.planId ?? "plan") : update.planId;
      const rest = state.plans.filter((p) => p.planId !== planId);
      if (update.kind === "planRemoved" && rest.length === state.plans.length) return none;
      const items: PlanItem[] =
        update.kind === "plan"
          ? update.entries.map((e, index) => ({
              id: `${planId}:${index}`,
              text: e.content,
              state: planStates[e.status] ?? "pending",
            }))
          : update.kind === "planMarkdown"
            ? [{ id: `${planId}:markdown`, text: update.content, state: "pending" }]
            : [];
      const plans = update.kind === "planRemoved" ? rest : [...rest, { planId, items }];
      return {
        state: { ...state, plans },
        events: [{ kind: "planChanged", attemptId, items: plans.flatMap((p) => p.items) }],
      };
    }
    case "usage": {
      const events: AdapterEventPayload[] = [
        { kind: "contextUpdated", attemptId, usedTokens: update.used, windowTokens: update.size },
      ];
      if (update.cost)
        events.push({
          kind: "usageUpdated",
          sourceId: sourceId("cost"),
          attemptId,
          scope: "session",
          counters: {},
          cost: null,
          currency: update.cost.currency,
          priceSource: "reported",
          sessionCost: { total: update.cost.amount, fresh: false },
        });
      return { state, events };
    }
    case "notice":
      return {
        state,
        events: [
          observe(
            "other",
            `${update.severity}: ${update.title}${update.description ? `. ${update.description}` : ""}`,
          ),
        ],
      };
    case "mode":
      return {
        state,
        events: [observe("other", `The agent is now in its "${update.modeId}" mode.`)],
      };
    case "sessionInfo":
      return typeof update.title === "string"
        ? { state, events: [observe("other", `The agent titled the session "${update.title}".`)] }
        : none;
    case "subagent":
      return {
        state,
        events: [
          observe(
            "turn",
            `The agent reported subagent session ${update.childSessionId}${update.state ? ` (${update.state})` : ""}. Subagents are not negotiated, so its work is not shown.`,
          ),
        ],
      };
    case "sessionMessage":
      return {
        state,
        events: [observe("content", "The agent reported a message between its sessions.")],
      };
    case "unknown":
      return {
        state,
        events: [
          observe(
            "other",
            `The agent sent a session update of kind "${update.sessionUpdate}" that this client does not recognise; the turn continues.`,
          ),
        ],
      };
    case "malformed":
      return {
        state,
        events: [
          observe(
            "other",
            `The agent sent a "${update.sessionUpdate}" update this client could not read; it was skipped and the turn continues.`,
          ),
        ],
      };
    default:
      return none;
  }
}

type CompactObservation = Extract<ContextOperationObservation, { action: "compact" }>;
export type CompactionEnd =
  | { status: "completed"; summary: string | null; firstKeptEntryId: string | null }
  | { status: "failed"; reason: string };
export type PendingCompaction = {
  compactionId: string;
  deliveryId: DeliveryId;
  threadId: ThreadId;
};
export type AcpCompactionState = {
  sessionId: NativeSessionId;
  pending: readonly PendingCompaction[];
  settled: readonly string[];
  unclaimed: readonly ({ compactionId: string } & CompactionEnd)[];
  summaries: readonly { compactionId: string; text: string }[];
};
export type CompactionFrame =
  | ({ kind: "requested" } & PendingCompaction)
  | {
      kind: "reply";
      deliveryId: DeliveryId;
      observedAt: number;
      reply:
        | { compactionId: string; end: CompactionEnd | null }
        | { code: number }
        | { malformed: true };
    }
  | { kind: "expired"; deliveryId: DeliveryId; observedAt: number }
  | {
      kind: "update";
      sessionId: NativeSessionId;
      compactionId: string;
      status: "in_progress" | "completed" | "failed";
      summary: string | null;
      firstKeptEntryId: string | null;
      reason: string | null;
      observedAt: number;
      sourceId: string;
    }
  | { kind: "summaryChunk"; sessionId: NativeSessionId; compactionId: string; text: string };

const keptUnclaimed = 16;
export function emptyCompactions(sessionId: NativeSessionId): AcpCompactionState {
  return { sessionId, pending: [], settled: [], unclaimed: [], summaries: [] };
}
function observed(p: PendingCompaction, state: CompactObservation["state"]): CompactObservation {
  return { action: "compact", threadId: p.threadId, deliveryId: p.deliveryId, state };
}
function terminal(p: PendingCompaction, end: CompactionEnd, at: number) {
  return observed(
    p,
    end.status === "completed"
      ? {
          kind: "completed",
          completedAt: at,
          summary: end.summary,
          firstKeptEntryId: end.firstKeptEntryId,
        }
      : { kind: "failed", failedAt: at, reason: end.reason },
  );
}
function settle(state: AcpCompactionState, p: PendingCompaction): AcpCompactionState {
  return {
    ...state,
    pending: state.pending.filter((item) => item !== p),
    settled: [...state.settled, p.compactionId].slice(-keptUnclaimed),
    unclaimed: state.unclaimed.filter((item) => item.compactionId !== p.compactionId),
    summaries: state.summaries.filter((item) => item.compactionId !== p.compactionId),
  };
}

export function translateAcpCompaction(
  frame: CompactionFrame,
  state: AcpCompactionState,
): { state: AcpCompactionState; events: AdapterEventPayload[]; result: CompactObservation | null } {
  const same = { state, events: [], result: null };
  switch (frame.kind) {
    case "requested": {
      const { kind: _kind, ...pending } = frame;
      return { ...same, state: { ...state, pending: [...state.pending, pending] } };
    }
    case "summaryChunk": {
      if (frame.sessionId !== state.sessionId) return same;
      const prior = state.summaries.find((item) => item.compactionId === frame.compactionId);
      const rest = state.summaries.filter((item) => item !== prior);
      return {
        ...same,
        state: {
          ...state,
          summaries: [
            ...rest,
            { compactionId: frame.compactionId, text: (prior?.text ?? "") + frame.text },
          ].slice(-keptUnclaimed),
        },
      };
    }
    case "expired": {
      const p = state.pending.find((item) => item.deliveryId === frame.deliveryId);
      if (!p) return same;
      return { ...same, result: observed(p, { kind: "unknown", observedAt: frame.observedAt }) };
    }
    case "reply": {
      const p = state.pending.find((item) => item.deliveryId === frame.deliveryId);
      if (!p) return same;
      const unknown = observed(p, { kind: "unknown", observedAt: frame.observedAt });
      if ("malformed" in frame.reply) return { ...same, result: unknown };
      if ("code" in frame.reply) {
        const reason =
          frame.reply.code === -32601
            ? "unsupported"
            : frame.reply.code === -32602
              ? "operationRejected"
              : frame.reply.code === -32000
                ? "notAuthenticated"
                : null;
        if (!reason) return { ...same, result: unknown };
        return {
          ...same,
          state: settle(state, p),
          result: terminal(p, { status: "failed", reason }, frame.observedAt),
        };
      }
      if (frame.reply.end)
        return {
          ...same,
          state: settle(state, p),
          result: terminal(p, frame.reply.end, frame.observedAt),
        };
      const linked = { ...p, compactionId: frame.reply.compactionId };
      const early = state.unclaimed.find((item) => item.compactionId === linked.compactionId);
      const relinked = {
        ...state,
        pending: state.pending.map((item) => (item === p ? linked : item)),
      };
      if (early)
        return {
          ...same,
          state: settle(relinked, linked),
          result: terminal(linked, early, frame.observedAt),
        };
      return {
        ...same,
        state: relinked,
        result: observed(linked, { kind: "accepted", acceptedAt: frame.observedAt }),
      };
    }
    case "update": {
      if (frame.sessionId !== state.sessionId || state.settled.includes(frame.compactionId))
        return same;
      const p = state.pending.find((item) => item.compactionId === frame.compactionId);
      if (frame.status === "in_progress") {
        if (p) return same;
        return { ...same, events: [activity(frame, "started")] };
      }
      const end: CompactionEnd =
        frame.status === "completed"
          ? {
              status: "completed",
              summary:
                frame.summary ??
                state.summaries.find((item) => item.compactionId === frame.compactionId)?.text ??
                null,
              firstKeptEntryId: frame.firstKeptEntryId,
            }
          : { status: "failed", reason: frame.reason ?? "operationRejected" };
      if (p)
        return { ...same, state: settle(state, p), result: terminal(p, end, frame.observedAt) };
      return {
        state: {
          ...state,
          unclaimed: [
            ...state.unclaimed.filter((item) => item.compactionId !== frame.compactionId),
            { compactionId: frame.compactionId, ...end },
          ].slice(-keptUnclaimed),
        },
        events: [activity(frame, frame.status)],
        result: null,
      };
    }
  }
}
function activity(
  frame: Extract<CompactionFrame, { kind: "update" }>,
  status: string,
): AdapterEventPayload {
  return {
    kind: "sessionObservation",
    sourceId: frame.sourceId,
    category: "other",
    observedAt: frame.observedAt,
    redactedSummary: "Automatic context compaction " + status,
  };
}

export function translateAcpClear(
  reply:
    | { sessionId: NativeSessionId | null; observedAt: number }
    | { code: number; observedAt: number },
  bound: { sessionId: NativeSessionId; threadId: ThreadId; deliveryId: DeliveryId },
): Extract<ContextOperationObservation, { action: "clear" }> {
  const base = { action: "clear", threadId: bound.threadId, deliveryId: bound.deliveryId } as const;
  if ("code" in reply)
    return {
      ...base,
      state: {
        kind: "failed",
        failedAt: reply.observedAt,
        reason:
          reply.code === -32000
            ? "notAuthenticated"
            : reply.code === -32601
              ? "unsupported"
              : "operationRejected",
      },
    };
  if (!reply.sessionId || reply.sessionId === bound.sessionId)
    return {
      ...base,
      state: { kind: "failed", failedAt: reply.observedAt, reason: "invalidNativeSession" },
    };
  return {
    ...base,
    state: { kind: "completed", completedAt: reply.observedAt, nativeSessionId: reply.sessionId },
  };
}

export type HandoffText = {
  entries: readonly { role: "user" | "assistant"; text: string }[];
  omittedItems: number | null;
  coverage: "complete" | "partial" | "unknown";
};
export function handoffPreamble(handoff: HandoffText): string {
  const omitted =
    handoff.omittedItems === null
      ? "An unknown number of earlier items were left out."
      : handoff.omittedItems
        ? `${handoff.omittedItems} earlier items were left out.`
        : "No earlier visible item was left out.";
  const coverage =
    handoff.coverage === "complete"
      ? ""
      : handoff.coverage === "partial"
        ? " Some source history could not be reached."
        : " How much of the source history this covers is unknown.";
  return [
    "Visible messages transferred from an earlier session. Tool state, reasoning and attachments were not carried. " +
      omitted +
      coverage,
    ...handoff.entries.map(
      (entry) => (entry.role === "user" ? "User: " : "Assistant: ") + entry.text,
    ),
  ].join("\n\n");
}

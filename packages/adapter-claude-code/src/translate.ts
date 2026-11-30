import type { AdapterEventPayload, RoundEnd } from "@kraka/environment";
import type {
  AttemptId,
  DeliveryId,
  MessageId,
  NativeItemId,
  NativeRootTurnId,
  NativeSessionId,
} from "@kraka/protocol";
import type { ClaudeCodeNativeFrame, ClaudeTaskFrame } from "./native";

type Settled = "completed" | "failed" | "stopped";
type TaskRun = { state: "active" | Settled; reported: "none" | "started" | "active" | "settled" };
type TaskRecord = {
  workflow: boolean;
  parent: NativeRootTurnId | null;
  parentRun: string | null;
  runs: ReadonlyMap<string, TaskRun>;
};
/** A workflow is registered by its tool result. Task frames alone never create one. */
export type ClaudeTaskState = {
  registered: ReadonlyMap<NativeRootTurnId, string | null>;
  tasks: ReadonlyMap<NativeRootTurnId, TaskRecord>;
};
export const emptyClaudeTasks: ClaudeTaskState = { registered: new Map(), tasks: new Map() };
type Owner = { attemptId: AttemptId; root: NativeRootTurnId };
type Child = Extract<AdapterEventPayload, { kind: "childChanged" }>;

function role(tasks: ClaudeTaskState, taskId: NativeRootTurnId, record: TaskRecord) {
  if (tasks.registered.has(taskId))
    return { kind: "coordinator" as const, name: tasks.registered.get(taskId) ?? null };
  if (record.workflow) return { kind: "pending" as const };
  const owner = record.parent === null ? undefined : tasks.tasks.get(record.parent);
  if (record.parent === null || !owner?.workflow) return { kind: "task" as const };
  if (!tasks.registered.has(record.parent)) return { kind: "pending" as const };
  // Without the parent's run, a member belongs only to the one run that exists.
  const run =
    record.parentRun !== null
      ? owner.runs.has(record.parentRun)
        ? record.parentRun
        : null
      : owner.runs.size === 1
        ? ([...owner.runs.keys()][0] ?? null)
        : null;
  return run === null
    ? { kind: "unassigned" as const }
    : { kind: "member" as const, coordinator: record.parent, run };
}
/** Emits what one run has not reported yet, then stops the proven active members of a stopped coordinator. */
function report(
  tasks: ClaudeTaskState,
  owner: Owner,
  taskId: NativeRootTurnId,
  run: string,
): { tasks: ClaudeTaskState; events: Child[] } {
  const record = tasks.tasks.get(taskId),
    current = record?.runs.get(run);
  if (!record || !current) return { tasks, events: [] };
  const as = role(tasks, taskId, record);
  if (as.kind === "pending" || as.kind === "unassigned") return { tasks, events: [] };
  const state =
    current.state !== "active"
      ? current.reported === "settled"
        ? null
        : current.state
      : current.reported === "none"
        ? ("started" as const)
        : current.reported === "started"
          ? ("active" as const)
          : null;
  if (state === null) return { tasks, events: [] };
  const reported = state === "started" || state === "active" ? state : "settled";
  let next: ClaudeTaskState = {
    ...tasks,
    tasks: new Map(tasks.tasks).set(taskId, {
      ...record,
      runs: new Map(record.runs).set(run, { ...current, reported }),
    }),
  };
  const base = { kind: "childChanged" as const, attemptId: owner.attemptId, childId: taskId };
  const events: Child[] = [
    as.kind === "coordinator"
      ? {
          ...base,
          parentId: owner.root,
          origin: "workflow",
          state,
          run,
          workflow: { role: "coordinator", name: as.name },
        }
      : as.kind === "member"
        ? {
            ...base,
            parentId: as.coordinator,
            origin: "workflow",
            state,
            run,
            workflow: { role: "member", coordinatorRun: as.run },
          }
        : { ...base, parentId: owner.root, origin: "nativeTask", state, run },
  ];
  if (as.kind !== "coordinator" || state !== "stopped") return { tasks: next, events };
  for (const [memberId, member] of next.tasks) {
    const link = role(next, memberId, member);
    if (link.kind !== "member" || link.coordinator !== taskId || link.run !== run) continue;
    for (const [memberRun, at] of member.runs) {
      if (at.state !== "active" || at.reported === "none") continue;
      next = {
        ...next,
        tasks: new Map(next.tasks).set(memberId, {
          ...(next.tasks.get(memberId) ?? member),
          runs: new Map(next.tasks.get(memberId)?.runs ?? member.runs).set(memberRun, {
            state: "stopped",
            reported: "settled",
          }),
        }),
      };
      events.push({
        ...base,
        childId: memberId,
        parentId: taskId,
        origin: "workflow",
        state: "stopped",
        run: memberRun,
        workflow: { role: "member", coordinatorRun: run },
      });
    }
  }
  return { tasks: next, events };
}
function reportAll(tasks: ClaudeTaskState, owner: Owner, taskId: NativeRootTurnId) {
  const events: AdapterEventPayload[] = [];
  let next = tasks;
  for (const run of tasks.tasks.get(taskId)?.runs.keys() ?? []) {
    // A run first seen after it settled reports only its outcome.
    const step = report(next, owner, taskId, run);
    next = step.tasks;
    events.push(...step.events);
  }
  return { tasks: next, events };
}
/** Translates one task frame. A frame without a run, or with an unprovable owner, stays unassigned. */
export function translateClaudeTask(
  frame: ClaudeTaskFrame,
  tasks: ClaudeTaskState,
  owner: Owner,
): { tasks: ClaudeTaskState; events: AdapterEventPayload[] } {
  if (frame.state === null) return { tasks, events: [] };
  const unassigned = (summary: string): AdapterEventPayload => ({
    kind: "sessionObservation",
    sourceId: frame.source,
    category: "other",
    observedAt: frame.observedAt,
    redactedSummary: summary,
  });
  if (frame.run === null)
    return { tasks, events: [unassigned("Claude reported task activity without a run identity")] };
  const known = tasks.tasks.get(frame.taskId),
    prior = known?.runs.get(frame.run);
  // A run that sorts before a later one and was never seen is a late frame of an old run.
  if (known && !prior && [...known.runs.keys()].some((run) => run > (frame.run ?? ""))) {
    return { tasks, events: [] };
  }
  if (prior && prior.state !== "active") return { tasks, events: [] };
  const state = frame.state === "started" || frame.state === "active" ? "active" : frame.state;
  const record: TaskRecord = {
    workflow: (known?.workflow ?? false) || frame.workflow,
    parent: known?.parent ?? frame.parent,
    parentRun: known?.parentRun ?? frame.parentRun,
    runs: new Map(known?.runs).set(frame.run, { state, reported: prior?.reported ?? "none" }),
  };
  const next = { ...tasks, tasks: new Map(tasks.tasks).set(frame.taskId, record) };
  if (role(next, frame.taskId, record).kind === "unassigned")
    return {
      tasks: next,
      events: [unassigned("Claude reported a workflow member without a unique coordinator run")],
    };
  // A repeated progress frame after the first reports nothing new.
  if (prior?.reported === "active" && state === "active") return { tasks: next, events: [] };
  return report(next, owner, frame.taskId, frame.run);
}
/** A successful Workflow tool result names the task. Frames that arrived first are reported now. */
export function registerClaudeWorkflow(
  tasks: ClaudeTaskState,
  owner: Owner,
  taskId: NativeRootTurnId,
  name: string | null,
) {
  if (tasks.registered.has(taskId)) return { tasks, events: [] as AdapterEventPayload[] };
  const known = tasks.tasks.get(taskId);
  let next: ClaudeTaskState = {
    registered: new Map(tasks.registered).set(taskId, name),
    tasks: known
      ? new Map(tasks.tasks).set(taskId, { ...known, workflow: true })
      : new Map(tasks.tasks).set(taskId, {
          workflow: true,
          parent: null,
          parentRun: null,
          runs: new Map(),
        }),
  };
  const events: AdapterEventPayload[] = [];
  const own = reportAll(next, owner, taskId);
  next = own.tasks;
  events.push(...own.events);
  for (const [memberId, member] of next.tasks) {
    if (member.parent !== taskId) continue;
    const step = reportAll(next, owner, memberId);
    next = step.tasks;
    events.push(...step.events);
  }
  return { tasks: next, events };
}
/** The live run a named stop may address. Null when the task is not a running coordinator. */
export function runningClaudeWorkflow(tasks: ClaudeTaskState, taskId: NativeRootTurnId) {
  if (!tasks.registered.has(taskId)) return null;
  const live = [...(tasks.tasks.get(taskId)?.runs ?? [])].filter(
    ([, run]) => run.state === "active",
  );
  return live.length === 1 ? (live[0]?.[0] ?? null) : null;
}

export type ClaudeTurnState = {
  sessionId: NativeSessionId;
  attemptId: AttemptId;
  deliveryId: DeliveryId;
  input: { itemId: NativeItemId; root: NativeRootTurnId; text: string };
  received: boolean;
  answered: boolean;
  ended: boolean;
  blocks: ReadonlyMap<number, NativeItemId>;
  tools: ReadonlyMap<NativeItemId, { path: string | null; workflow?: boolean; plan?: Plan }>;
  tasks: ClaudeTaskState;
  /** Set once the account's own limit notice refused a request of this session. */
  limit?: { resetAt: number | null };
  /** Messages delivered into the running round, by their native user UUID. */
  steers?: ReadonlyMap<string, MessageId>;
};
type Plan = Extract<AdapterEventPayload, { kind: "planChanged" }>["items"];
const planStates = { pending: "pending", in_progress: "active", completed: "complete" } as const;
/** The task list a TodoWrite call carries, or null when its input is not that shape. */
function plan(input: unknown): Plan | null {
  if (!input || typeof input !== "object" || !("todos" in input) || !Array.isArray(input.todos))
    return null;
  const items: Plan[number][] = [];
  for (const [index, todo] of input.todos.entries()) {
    if (!todo || typeof todo !== "object" || !("content" in todo) || !("status" in todo))
      return null;
    const state = Object.entries(planStates).find(([native]) => native === todo.status)?.[1];
    if (typeof todo.content !== "string" || !state) return null;
    items.push({ id: String(index + 1), text: todo.content, state });
  }
  return items;
}

function outcome(
  p: Extract<ClaudeCodeNativeFrame["payload"], { kind: "result" }>,
  limit: ClaudeTurnState["limit"],
): RoundEnd {
  const nativeReason = p.terminal_reason ?? p.stop_reason ?? p.subtype;
  if (nativeReason === "aborted_streaming" || nativeReason === "aborted_tools")
    return { reason: "stopped", nativeReason };
  if (p.is_error || p.subtype.startsWith("error_")) {
    // A usage limit needs the account's own notice. An HTTP status alone names only authentication.
    const failure: Extract<RoundEnd, { reason: "failed" }>["failure"] = limit
      ? { kind: "usageLimit", resetAt: limit.resetAt }
      : p.error === "authentication_failed" ||
          p.api_error_status === 401 ||
          p.api_error_status === 403
        ? { kind: "authentication", message: p.subtype }
        : { kind: "operationRejected", message: p.subtype };
    return { reason: "failed", nativeReason, failure };
  }
  if (p.subtype === "success" && ["completed", "end_turn", "stop_sequence"].includes(nativeReason))
    return { reason: "completed", nativeReason };
  return { reason: "unknown", nativeReason };
}
export function translateClaudeCodeFrame(frame: ClaudeCodeNativeFrame, state: ClaudeTurnState) {
  const events: AdapterEventPayload[] = [];
  if (frame.sessionId !== state.sessionId || state.ended) return { state, events };
  const p = frame.payload,
    { attemptId, input } = state;
  if (p.kind === "limit")
    return { state: p.refused ? { ...state, limit: { resetAt: p.resetAt } } : state, events };
  if (frame.firstAnswered !== null && frame.firstAnswered !== input.itemId)
    return { state: { ...state, answered: false, blocks: new Map() }, events };
  const answered = frame.firstAnswered === input.itemId;
  const echo =
    p.kind === "echo" && !p.synthetic && frame.itemId === input.itemId && p.text === input.text;
  let next = state;
  if (!state.received && (answered || echo)) {
    events.push({
      kind: "deliveryReceived",
      attemptId,
      deliveryId: state.deliveryId,
      receipt: { kind: "input", sessionId: state.sessionId, itemId: input.itemId },
    });
    next = { ...next, received: true };
  }
  if (answered && !state.answered) {
    next = { ...next, answered: true };
    events.push({ kind: "roundStarted", attemptId, nativeRootTurnId: input.root, at: null });
  }
  if (!next.answered) {
    if (p.kind === "result")
      events.push({
        kind: "sessionObservation",
        sourceId: frame.source,
        category: "turn",
        observedAt: frame.observedAt,
        redactedSummary: "Claude reported an unattributed terminal result",
      });
    return { state: next, events };
  }
  // A later reply that lists a delivered message has picked it up. The root stays where it was.
  for (const picked of frame.answered) {
    const messageId = next.steers?.get(picked);
    if (messageId === undefined) continue;
    const steers = new Map(next.steers);
    steers.delete(picked);
    next = { ...next, steers };
    events.push({ kind: "steerRead", attemptId, messageId });
  }
  const relationship = { kind: "root", nativeRootTurnId: input.root } as const;
  switch (p.kind) {
    case "block": {
      const blocks = new Map(next.blocks);
      if (p.value?.kind === "text" || p.value?.kind === "thinking")
        blocks.set(p.index, frame.itemId);
      else blocks.delete(p.index);
      next = { ...next, blocks };
      break;
    }
    case "delta": {
      const itemId = next.blocks.get(p.index);
      if (itemId)
        events.push({
          kind: "contentDelta",
          attemptId,
          itemId,
          role: p.role,
          text: p.text,
          finalText: null,
        });
      break;
    }
    case "assistant": {
      const tools = new Map(next.tools);
      for (const [index, b] of p.blocks.entries()) {
        if (b?.kind === "text" || b?.kind === "thinking") {
          events.push({
            kind: "contentDelta",
            attemptId,
            itemId: next.blocks.get(index) ?? p.itemIds[index]!,
            role: b.kind === "text" ? "assistant" : "reasoning",
            text: "",
            finalText: b.value,
          });
        } else if (b?.kind === "tool" && !tools.has(b.id)) {
          const path =
            b.name === "Edit" &&
            b.input &&
            typeof b.input === "object" &&
            "file_path" in b.input &&
            typeof b.input.file_path === "string"
              ? b.input.file_path
              : null;
          const todos = b.name === "TodoWrite" ? plan(b.input) : null;
          tools.set(b.id, { path, workflow: b.name === "Workflow", ...(todos && { plan: todos }) });
          events.push({
            kind: "toolActivity",
            attemptId,
            callId: b.id,
            phase: "started",
            relationship,
            input: b.input,
            output: null,
          });
        }
      }
      next = { ...next, tools, blocks: new Map() };
      break;
    }
    case "progress":
      if (next.tools.has(p.id))
        events.push({
          kind: "toolActivity",
          attemptId,
          callId: p.id,
          phase: "progress",
          relationship,
          input: null,
          output: null,
        });
      break;
    case "outputs": {
      for (const b of p.blocks) {
        if (b?.kind !== "output" || !next.tools.has(b.id)) continue;
        const path = next.tools.get(b.id)?.path,
          items = next.tools.get(b.id)?.plan;
        // The list changed only when the tool that carried it succeeded.
        if (items && !b.error) events.push({ kind: "planChanged", attemptId, items });
        if (next.tools.get(b.id)?.workflow && !b.error && p.workflow) {
          const launched = registerClaudeWorkflow(
            next.tasks,
            { attemptId, root: input.root },
            p.workflow.taskId,
            p.workflow.name,
          );
          next = { ...next, tasks: launched.tasks };
          events.push(...launched.events);
        }
        events.push({
          kind: "toolActivity",
          attemptId,
          callId: b.id,
          phase: "ended",
          relationship,
          input: null,
          output: {
            text: typeof b.value === "string" ? b.value : JSON.stringify(b.value),
            status: b.error ? "failed" : "completed",
            result: p.structured,
          },
          ...(path && !b.error
            ? { changes: [{ path, change: "modified", destination: null, patch: null }] }
            : {}),
        });
      }
      break;
    }
    case "result":
      if (p.usage)
        events.push({
          kind: "usageUpdated",
          sourceId: frame.source,
          attemptId,
          scope: "round",
          counters: {
            uncachedInput: p.usage.input_tokens ?? null,
            cacheRead: p.usage.cache_read_input_tokens ?? null,
            cacheWrite: p.usage.cache_creation_input_tokens ?? null,
            output: p.usage.output_tokens ?? null,
            reasoning: null,
            total: null,
          },
          cost: null,
          currency: null,
          priceSource: "unknown",
        });
      events.push({
        kind: "roundEnded",
        attemptId,
        nativeRootTurnId: input.root,
        endedAt: frame.observedAt,
        endTimeEvidence: {
          source: "environmentObserved",
          executorEndedAt: null,
          environmentObservedAt: frame.observedAt,
        },
        outcome: outcome(p, next.limit),
      });
      next = { ...next, ended: true };
      break;
  }
  return { state: next, events };
}

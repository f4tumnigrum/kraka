import type { AdapterEventPayload, AdapterJsonValue, RoundEnd } from "@kraka/environment";
import type {
  AttemptId,
  DeliveryId,
  MessageId,
  NativeItemId,
  NativeRootTurnId,
  NativeSessionId,
  ToolActivityFileChange,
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
export type ClaudeTaskState = {
  registered: ReadonlyMap<NativeRootTurnId, string | null>;
  tasks: ReadonlyMap<NativeRootTurnId, TaskRecord>;
  work?: ReadonlySet<NativeRootTurnId>;
};
const childTypes = /agent|workflow|teammate/;
export function claudeTaskIsChild(frame: ClaudeTaskFrame, tasks: ClaudeTaskState) {
  if (tasks.work?.has(frame.taskId)) return false;
  return frame.taskType === null || childTypes.test(frame.taskType);
}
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
    const step = report(next, owner, taskId, run);
    next = step.tasks;
    events.push(...step.events);
  }
  return { tasks: next, events };
}
export function translateClaudeTask(
  frame: ClaudeTaskFrame,
  tasks: ClaudeTaskState,
  owner: Owner,
): { tasks: ClaudeTaskState; events: AdapterEventPayload[] } {
  if (!claudeTaskIsChild(frame, tasks)) {
    const work = tasks.work?.has(frame.taskId)
      ? tasks
      : { ...tasks, work: new Set(tasks.work).add(frame.taskId) };
    return {
      tasks: work,
      events:
        frame.summary === null
          ? []
          : [
              {
                kind: "sessionObservation",
                sourceId: frame.source,
                category: "toolActivity",
                observedAt: frame.observedAt,
                redactedSummary: frame.summary,
              },
            ],
    };
  }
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
  if (prior?.reported === "active" && state === "active") return { tasks: next, events: [] };
  return report(next, owner, frame.taskId, frame.run);
}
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
  tools: ReadonlyMap<NativeItemId, ClaudeToolCall>;
  tasks: ClaudeTaskState;
  limit?: { resetAt: number | null };
  steers?: ReadonlyMap<string, MessageId>;
  fresh?: boolean;
  contextModel?: string | null;
  message?: { id: string; open: number | null; next: number; reported: number | null };
  steps?: ReadonlySet<string>;
  account?: string | null;
};
type ClaudeToolCall = {
  name: string;
  edit: AdapterJsonValue;
  workflow?: boolean;
  plan?: Plan;
  parent?: NativeItemId;
  task?: NativeRootTurnId;
};
type Plan = Extract<AdapterEventPayload, { kind: "planChanged" }>["items"];
type Activity = Extract<AdapterEventPayload, { kind: "toolActivity" }>;
type Fields = { readonly [key: string]: AdapterJsonValue };
const editTools = ["Edit", "MultiEdit", "Write", "NotebookEdit"];

function isFields(value: AdapterJsonValue | undefined): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function text(value: AdapterJsonValue | undefined) {
  return typeof value === "string" ? value : null;
}
function whole(value: AdapterJsonValue | undefined) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function rows(content: string) {
  const split = content.split("\n");
  if (split.at(-1) === "") split.pop();
  return split;
}
function replaced(before: readonly string[], after: readonly string[]) {
  const range = (side: readonly string[]) => `${side.length ? 1 : 0},${side.length}`;
  return [
    `@@ -${range(before)} +${range(after)} @@`,
    ...before.map((row) => "-" + row),
    ...after.map((row) => "+" + row),
    "",
  ].join("\n");
}
function placed(hunks: AdapterJsonValue | undefined) {
  if (!Array.isArray(hunks) || !hunks.length) return null;
  const parts: string[] = [];
  for (const hunk of hunks) {
    if (!isFields(hunk) || !Array.isArray(hunk.lines)) return null;
    const range = [hunk.oldStart, hunk.oldLines, hunk.newStart, hunk.newLines].map(whole);
    if (range.includes(null)) return null;
    parts.push(`@@ -${range[0]},${range[1]} +${range[2]},${range[3]} @@`);
    for (const line of hunk.lines) {
      if (typeof line !== "string") return null;
      parts.push(line);
    }
  }
  return parts.join("\n") + "\n";
}
function fileChanges(
  name: string,
  input: AdapterJsonValue,
  result: AdapterJsonValue | undefined,
): ToolActivityFileChange[] {
  const given = isFields(input) ? input : {},
    made = isFields(result) ? result : {};
  const path =
    text(given.file_path) ??
    text(given.notebook_path) ??
    text(made.filePath) ??
    text(made.notebook_path);
  if (!path) return [];
  const change = (created: boolean, hunks: string | null): ToolActivityFileChange[] => {
    const file = path.replace(/^\/+/, "");
    return [
      {
        path,
        change: created ? "created" : "modified",
        destination: null,
        patch:
          hunks === null
            ? null
            : `--- ${created ? "/dev/null" : "a/" + file}\n+++ b/${file}\n${hunks}`,
      },
    ];
  };
  if (name === "Edit" || name === "MultiEdit") {
    const edits = name === "Edit" ? [given] : Array.isArray(given.edits) ? given.edits : [];
    const hunks = edits.flatMap((edit: AdapterJsonValue) => {
      const before = isFields(edit) ? text(edit.old_string) : null,
        after = isFields(edit) ? text(edit.new_string) : null;
      return before === null || after === null ? [] : [replaced(rows(before), rows(after))];
    });
    return change(false, placed(made.structuredPatch) ?? (hunks.length ? hunks.join("") : null));
  }
  if (name === "Write") {
    const content = text(made.content) ?? text(given.content);
    const all =
      made.type === "update" || content === null
        ? null
        : replaced([], rows(content)) +
          (content.length && !content.endsWith("\n") ? "\\ No newline at end of file\n" : "");
    return change(made.type === "create", placed(made.structuredPatch) ?? all);
  }
  if (name !== "NotebookEdit") return [];
  const mode = text(made.edit_mode) ?? text(given.edit_mode) ?? "replace",
    before = text(made.old_source),
    after = text(made.new_source) ?? text(given.new_source);
  if (mode === "insert") return change(false, after === null ? null : replaced([], rows(after)));
  if (mode === "delete") return change(false, before === null ? null : replaced(rows(before), []));
  return change(
    false,
    before === null || after === null ? null : replaced(rows(before), rows(after)),
  );
}
function resultFacts(name: string, result: AdapterJsonValue | undefined): Activity["facts"] {
  if (!isFields(result)) return undefined;
  if (name === "Bash") {
    const stdout = text(result.stdout),
      stderr = text(result.stderr);
    return {
      ...(stdout !== null && stderr !== null ? { streams: { stdout, stderr } } : {}),
      ...(typeof result.backgroundTaskId === "string" ? { background: true } : {}),
    };
  }
  if (name === "Read") {
    const file = isFields(result.file) ? result.file : null,
      startLine = whole(file?.startLine),
      lineCount = whole(file?.numLines);
    return result.type === "text" && startLine !== null && lineCount !== null
      ? { startLine, lineCount }
      : undefined;
  }
  if (name === "Grep" || name === "Glob") {
    const matches =
      name === "Glob"
        ? (whole(result.totalMatches) ?? whole(result.numFiles))
        : result.mode === "content"
          ? (whole(result.numMatches) ?? whole(result.numLines))
          : result.mode === "count"
            ? (whole(result.numMatches) ?? whole(result.numFiles))
            : whole(result.numFiles);
    return matches === null ? undefined : { matches };
  }
  if (name === "WebFetch") {
    const httpStatus = whole(result.code);
    return httpStatus === null ? undefined : { httpStatus };
  }
  if (name !== "WebSearch" || !Array.isArray(result.results)) return undefined;
  const sources = result.results.flatMap((group: AdapterJsonValue) =>
    isFields(group) && Array.isArray(group.content)
      ? group.content.flatMap((entry: AdapterJsonValue) => {
          const url = isFields(entry) ? text(entry.url) : null;
          return isFields(entry) && url ? [{ url, title: text(entry.title) }] : [];
        })
      : [],
  );
  return { sources };
}
function outputText(value: AdapterJsonValue) {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((part) => isFields(part) && part.type === "text"))
    return value.map((part) => (isFields(part) ? (text(part.text) ?? "") : "")).join("\n");
  return JSON.stringify(value);
}
function toolEnd(
  attemptId: AttemptId,
  root: NativeRootTurnId,
  call: ClaudeToolCall,
  output: { id: NativeItemId; value: AdapterJsonValue; error: boolean },
  result: AdapterJsonValue,
  alone: boolean,
  task?: NativeRootTurnId,
  exitCode: number | null = null,
): Activity {
  const structured = alone ? result : undefined;
  const changes = output.error ? [] : fileChanges(call.name, call.edit, structured);
  const facts = {
    ...(output.error ? {} : resultFacts(call.name, structured)),
    ...(task && { taskId: task }),
  };
  return {
    kind: "toolActivity",
    attemptId,
    callId: output.id,
    phase: "ended",
    relationship: { kind: "root", nativeRootTurnId: root },
    tool: { name: call.name },
    ...(call.parent && { parentCallId: call.parent }),
    input: null,
    output: {
      text: outputText(output.value),
      status: output.error ? "failed" : "completed",
      ...(call.name === "Bash" && exitCode !== null && { exitCode }),
      ...(isFields(structured) &&
        typeof structured.persistedOutputPath === "string" && { truncated: true }),
      result,
    },
    ...(changes.length ? { changes } : {}),
    ...(Object.keys(facts).length ? { facts } : {}),
  };
}
function nestedCalls(frame: ClaudeCodeNativeFrame, state: ClaudeTurnState, parent: NativeItemId) {
  const events: AdapterEventPayload[] = [];
  const p = frame.payload,
    { attemptId, input } = state;
  if (!state.answered || (p.kind !== "assistant" && p.kind !== "outputs")) return { state, events };
  const tools = new Map(state.tools);
  if (p.kind === "assistant")
    for (const b of p.blocks) {
      if (b?.kind !== "tool" || tools.has(b.id)) continue;
      tools.set(b.id, { name: b.name, edit: editTools.includes(b.name) ? b.input : null, parent });
      events.push({
        kind: "toolActivity",
        attemptId,
        callId: b.id,
        phase: "started",
        relationship: { kind: "root", nativeRootTurnId: input.root },
        tool: { name: b.name },
        parentCallId: parent,
        input: b.input,
        output: null,
      });
    }
  else {
    const outputs = p.blocks.flatMap((b, i) =>
      b?.kind === "output" ? [{ ...b, code: p.exitCodes[i] ?? null }] : [],
    );
    for (const b of outputs) {
      const call = tools.get(b.id);
      if (call?.parent === undefined) continue;
      events.push(
        toolEnd(
          attemptId,
          input.root,
          call,
          b,
          p.structured,
          outputs.length === 1,
          undefined,
          b.code,
        ),
      );
    }
  }
  return { state: events.length ? { ...state, tools } : state, events };
}
export function linkClaudeTask(frame: ClaudeTaskFrame, state: ClaudeTurnState) {
  const events: AdapterEventPayload[] = [];
  if (state.tasks.work?.has(frame.taskId)) return { state, events };
  const call = frame.toolUseId === null ? undefined : state.tools.get(frame.toolUseId);
  if (frame.toolUseId === null || !call || call.task !== undefined) return { state, events };
  events.push({
    kind: "toolActivity",
    attemptId: state.attemptId,
    callId: frame.toolUseId,
    phase: "progress",
    relationship: { kind: "root", nativeRootTurnId: state.input.root },
    tool: { name: call.name },
    ...(call.parent && { parentCallId: call.parent }),
    input: null,
    output: null,
    facts: { taskId: frame.taskId },
  });
  const tools = new Map(state.tools).set(frame.toolUseId, { ...call, task: frame.taskId });
  return { state: { ...state, tools }, events };
}
const planStates = { pending: "pending", in_progress: "active", completed: "complete" } as const;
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

const signInStartup = [
  "gateway_signin_required",
  "gateway_access_denied",
  "consumer_terms_review_in_terminal",
  "consumer_terms_accept_on_web",
  "org_verify_failed",
];
export function claudeSignInStartup(reason: string | undefined) {
  return reason !== undefined && signInStartup.includes(reason);
}
type Notice = Extract<ClaudeCodeNativeFrame["payload"], { kind: "notice" | "unknown" }>;
export function translateClaudeNotice(
  frame: ClaudeCodeNativeFrame & { payload: Notice },
): AdapterEventPayload {
  const p = frame.payload;
  return {
    kind: "sessionObservation",
    sourceId: frame.source,
    category: p.kind === "notice" ? p.category : "other",
    observedAt: frame.observedAt,
    redactedSummary:
      p.kind === "notice"
        ? p.summary
        : "Claude sent a native event this adapter does not read: " + p.name,
  };
}
const windowMinutes: Readonly<Record<string, number>> = {
  five_hour: 300,
  seven_day: 10080,
  seven_day_opus: 10080,
  seven_day_sonnet: 10080,
  seven_day_overage_included: 10080,
};
function outcome(
  p: Extract<ClaudeCodeNativeFrame["payload"], { kind: "result" }>,
  limit: ClaudeTurnState["limit"],
): RoundEnd {
  const nativeReason = p.terminal_reason ?? p.stop_reason ?? p.subtype;
  if (nativeReason === "aborted_streaming" || nativeReason === "aborted_tools")
    return { reason: "stopped", nativeReason };
  if (p.is_error || p.subtype.startsWith("error_")) {
    const message =
      [p.startup_failure_reason, ...(p.errors ?? [])].filter(Boolean).join(": ") ||
      p.result ||
      p.subtype;
    const failure: Extract<RoundEnd, { reason: "failed" }>["failure"] = limit
      ? { kind: "usageLimit", resetAt: limit.resetAt }
      : p.error === "authentication_failed" ||
          p.api_error_status === 401 ||
          p.api_error_status === 403 ||
          claudeSignInStartup(p.startup_failure_reason)
        ? { kind: "authentication", message }
        : { kind: "operationRejected", message };
    return { reason: "failed", nativeReason, failure };
  }
  if (p.subtype === "success" && ["completed", "end_turn", "stop_sequence"].includes(nativeReason))
    return { reason: "completed", nativeReason };
  return { reason: "unknown", nativeReason };
}
function windowReport(
  attemptId: AttemptId,
  windows: ReadonlyMap<string, number>,
  model: string | null | undefined,
): AdapterEventPayload[] {
  const [only] = windows.size === 1 ? windows.values() : [];
  const windowTokens = (model ? windows.get(model) : undefined) ?? only;
  return windowTokens === undefined ? [] : [{ kind: "contextUpdated", attemptId, windowTokens }];
}
export function translateClaudeCodeFrame(frame: ClaudeCodeNativeFrame, state: ClaudeTurnState) {
  const events: AdapterEventPayload[] = [];
  if (frame.sessionId !== state.sessionId || state.ended) return { state, events };
  if (frame.parent !== null) return nestedCalls(frame, state, frame.parent);
  const p = frame.payload,
    { attemptId, input } = state;
  if (p.kind === "limit") {
    if (state.account && p.windows.length)
      events.push({
        kind: "quotaUpdated",
        attemptId: state.attemptId,
        account: state.account,
        windows: p.windows.map((w) => ({
          id: w.id,
          kind: w.id,
          unit: "percent" as const,
          durationMinutes: windowMinutes[w.id] ?? null,
          used: w.used,
          remaining: w.used === null ? null : 100 - w.used,
          resetAt: w.resetAt,
        })),
      });
    if (p.warning || p.refused)
      events.push({
        kind: "sessionObservation",
        sourceId: frame.source,
        category: "turn",
        observedAt: frame.observedAt,
        redactedSummary:
          (p.refused
            ? "Claude refused the request at a usage limit"
            : "Claude is near a usage limit") +
          (p.resetAt === null ? "" : " until " + new Date(p.resetAt).toISOString()),
      });
    return { state: p.refused ? { ...state, limit: { resetAt: p.resetAt } } : state, events };
  }
  if (p.kind === "notice" || p.kind === "unknown")
    return { state, events: [translateClaudeNotice({ ...frame, payload: p })] };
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
    case "message":
      next = {
        ...next,
        blocks: new Map(),
        message: { id: p.id, open: null, next: 0, reported: null },
        ...(p.model && { contextModel: p.model }),
      };
      break;
    case "messageEnd": {
      if (next.steps?.has(p.id)) break;
      next = { ...next, steps: new Set(next.steps).add(p.id) };
      events.push({
        kind: "usageUpdated",
        sourceId: p.id,
        attemptId,
        scope: "step",
        ...(next.contextModel && { model: next.contextModel }),
        counters: p.counters,
        cost: null,
        currency: null,
        priceSource: "unknown",
      });
      const used = [
        p.counters.uncachedInput,
        p.counters.cacheRead,
        p.counters.cacheWrite,
        p.counters.output,
      ];
      const usedTokens = used[0] === null ? 0 : used.reduce<number>((sum, n) => sum + (n ?? 0), 0);
      if (usedTokens > 0 && usedTokens !== next.message?.reported) {
        events.push({ kind: "contextUpdated", attemptId, usedTokens });
        if (next.message) next = { ...next, message: { ...next.message, reported: usedTokens } };
      }
      break;
    }
    case "block": {
      const blocks = new Map(next.blocks);
      if (p.value?.kind === "text" || p.value?.kind === "thinking")
        blocks.set(p.index, p.itemId ?? frame.itemId);
      else blocks.delete(p.index);
      next = {
        ...next,
        blocks,
        ...(next.message && { message: { ...next.message, open: p.index } }),
      };
      break;
    }
    case "delta": {
      const itemId = next.blocks.get(p.index);
      if (itemId && p.text)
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
      const message =
        next.message?.id === p.messageId
          ? next.message
          : { id: p.messageId, open: null, next: 0, reported: null };
      const first = p.blocks.length === 1 && message.open !== null ? message.open : message.next;
      for (const [position, b] of p.blocks.entries()) {
        const index = first + position;
        if ((b?.kind === "text" || b?.kind === "thinking") && b.value) {
          events.push({
            kind: "contentDelta",
            attemptId,
            itemId: next.blocks.get(index) ?? p.itemAt(index),
            role: b.kind === "text" ? "assistant" : "reasoning",
            text: "",
            finalText: b.value,
          });
        } else if (b?.kind === "tool" && !tools.has(b.id)) {
          const todos = b.name === "TodoWrite" ? plan(b.input) : null;
          tools.set(b.id, {
            name: b.name,
            edit: editTools.includes(b.name) ? b.input : null,
            workflow: b.name === "Workflow",
            ...(todos && { plan: todos }),
          });
          events.push({
            kind: "toolActivity",
            attemptId,
            callId: b.id,
            phase: "started",
            relationship,
            tool: { name: b.name },
            input: b.input,
            output: null,
          });
        }
      }
      const reported = message.reported;
      next = {
        ...next,
        tools,
        message: { ...message, open: null, next: first + p.blocks.length },
      };
      if (p.contextTokens !== null && p.contextTokens !== reported && p.model !== "<synthetic>") {
        next = {
          ...next,
          contextModel: p.model,
          message: {
            ...message,
            open: null,
            next: first + p.blocks.length,
            reported: p.contextTokens,
          },
        };
        events.push({ kind: "contextUpdated", attemptId, usedTokens: p.contextTokens });
      }
      break;
    }
    case "progress": {
      const running = next.tools.get(p.id);
      if (running)
        events.push({
          kind: "toolActivity",
          attemptId,
          callId: p.id,
          phase: "progress",
          relationship,
          tool: { name: running.name },
          input: null,
          output: null,
        });
      break;
    }
    case "outputs": {
      const outputs = p.blocks.flatMap((b, i) =>
        b?.kind === "output" ? [{ ...b, code: p.exitCodes[i] ?? null }] : [],
      );
      for (const b of outputs) {
        const call = next.tools.get(b.id);
        if (!call || call.parent !== undefined) continue;
        if (call.plan && !b.error)
          events.push({ kind: "planChanged", attemptId, items: call.plan });
        const launched = call.workflow && !b.error && p.workflow ? p.workflow : null;
        if (launched) {
          const registered = registerClaudeWorkflow(
            next.tasks,
            { attemptId, root: input.root },
            launched.taskId,
            launched.name,
          );
          next = { ...next, tasks: registered.tasks };
          events.push(...registered.events);
        }
        events.push(
          toolEnd(
            attemptId,
            input.root,
            call,
            b,
            p.structured,
            outputs.length === 1,
            launched?.taskId,
            b.code,
          ),
        );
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
            reasoning: p.thinkingTokens,
            total: null,
          },
          cost: null,
          ...(p.total_cost_usd === undefined
            ? { currency: null, priceSource: "unknown" as const }
            : {
                currency: "USD",
                priceSource: "estimated" as const,
                sessionCost: { total: p.total_cost_usd, fresh: next.fresh === true },
              }),
        });
      events.push(...windowReport(attemptId, p.windows, next.contextModel));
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

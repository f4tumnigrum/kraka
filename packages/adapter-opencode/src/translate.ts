import type {
  AdapterEventEnvelope,
  AdapterEventPayload,
  AdapterFailure,
  AdapterJsonValue,
  ApprovalAuthority,
  RequestBody,
  RoundEnd,
} from "@kraka/environment";
import type {
  AttemptId,
  ContextOperationObservation,
  NativeItemId,
  NativeRequestId,
  NativeRootTurnId,
  ToolActivityFileChange,
  ToolKind,
} from "@kraka/protocol";
import type {
  OpenCodeNativeFrame,
  OpenCodeState,
  OpenCodeHistoryLink,
  OpenCodeHistoryRow,
  OpenCodeEvent,
  FrozenPrompt,
  PendingCompaction,
  OpenCodeTokens,
} from "./native";

function matchesLink(
  frame: OpenCodeNativeFrame,
  event: OpenCodeEvent,
  sourceId: string,
  link: OpenCodeHistoryLink,
) {
  const source = link.source;
  return (
    source.instanceId === frame.binding.instanceId &&
    source.nativeSessionId === frame.binding.nativeSessionId &&
    source.epoch === frame.binding.epoch &&
    source.eventId === event.id &&
    source.sourceId === sourceId
  );
}

function received(frame: OpenCodeNativeFrame, prompt: FrozenPrompt): AdapterEventPayload {
  return {
    kind: "deliveryReceived",
    deliveryId: prompt.deliveryId,
    attemptId: prompt.attemptId,
    receipt: {
      kind: prompt.subject,
      sessionId: frame.binding.nativeSessionId,
      itemId: prompt.itemId,
    },
  };
}
function sameFiles(receipt: readonly unknown[] | undefined, frozen: FrozenPrompt["files"]) {
  const sent = frozen ?? [],
    seen = receipt ?? [];
  return (
    sent.length === seen.length &&
    sent.every((file, index) => {
      const other = seen[index];
      return (
        typeof other === "object" &&
        other !== null &&
        "uri" in other &&
        other.uri === file.uri &&
        (!("mime" in other) || other.mime === undefined || other.mime === file.mime)
      );
    })
  );
}

export function eventAssistant(e: OpenCodeEvent): NativeItemId | undefined {
  return e.data.assistantMessageID ?? e.data.source?.messageID;
}
export function eventSource(e: OpenCodeEvent): string {
  return e.data.inboxID ?? eventAssistant(e) ?? e.id;
}

export function classifyFailure(
  error: OpenCodeEvent["data"]["error"],
  at?: number,
): AdapterFailure {
  const message = error?.message ?? "OpenCode execution failed";
  const resetAt =
    at === undefined || error?.retryAfterMs === undefined ? null : at + error.retryAfterMs;
  switch (error?.type) {
    case "provider.auth":
      return { kind: "authentication", message: "Upstream provider account: " + message };
    case "provider.quota":
    case "provider.free-limit":
    case "provider.go-limit":
    case "provider.budget-limit":
    case "provider.model-budget-limit":
    case "provider.chatgpt-limit":
    case "provider.chatgpt-workspace-limit":
      return { kind: "usageLimit", resetAt };
    case "provider.rate-limit":
      return resetAt === null
        ? { kind: "operationRejected", message: "provider.rate-limit: " + message }
        : { kind: "usageLimit", resetAt };
    case "provider.transport":
    case "provider.timeout":
      return { kind: "transportError", message };
    case "protocol":
    case "provider.invalid-output":
      return { kind: "protocolError", message };
    case "provider.content-filter":
    case "provider.invalid-request":
    case "provider.unsupported-operation":
    case "provider.no-route":
    case "permission.rejected":
      return { kind: "operationRejected", message: error.type + ": " + message };
    default:
      return { kind: "unknown", message: error ? error.type + ": " + message : message };
  }
}
export function endOutcome(e: OpenCodeEvent): RoundEnd {
  const nativeReason = e.data.reason ?? e.data.error?.type ?? null;
  if (e.type === "session.execution.failed")
    return { reason: "failed", failure: classifyFailure(e.data.error, e.created), nativeReason };
  if (e.type === "session.execution.succeeded") return { reason: "completed", nativeReason };
  return {
    reason:
      nativeReason === "superseded"
        ? "superseded"
        : ["user", "shutdown", "inactivity"].includes(nativeReason ?? "")
          ? "stopped"
          : "unknown",
    nativeReason,
  };
}
export function usageCounters(tokens: OpenCodeTokens | undefined) {
  const read = tokens?.cache?.read ?? null,
    write = tokens?.cache?.write ?? null,
    input = tokens?.input ?? null,
    output = tokens?.output ?? null,
    reasoning = tokens?.reasoning ?? null;
  const parts = [input, read, write, output, reasoning];
  return {
    uncachedInput: input,
    cacheRead: read,
    cacheWrite: write,
    output,
    reasoning,
    total: parts.every((n) => n === null) ? null : parts.reduce<number>((a, n) => a + (n ?? 0), 0),
  };
}
export function planItems(metadata: OpenCodeEvent["data"]["metadata"]) {
  const todos = metadata?.todos;
  if (!Array.isArray(todos)) return null;
  const items: Extract<AdapterEventPayload, { kind: "planChanged" }>["items"][number][] = [];
  for (const [index, todo] of todos.entries()) {
    if (typeof todo !== "object" || todo === null || Array.isArray(todo)) return null;
    const { id, content, status } = todo as { readonly [key: string]: AdapterJsonValue };
    if (typeof content !== "string") return null;
    const state =
      status === "in_progress"
        ? "active"
        : status === "completed"
          ? "complete"
          : status === "pending"
            ? "pending"
            : null;
    if (!state) return null;
    items.push({ id: typeof id === "string" ? id : String(index), text: content, state });
  }
  return items;
}
export function permissionRules(mode: string) {
  return mode === "open"
    ? [{ action: "*", resource: "*", effect: "allow" }]
    : ["shell", "edit", "external_directory"].map((action) => ({
        action,
        resource: "*",
        effect: action === "edit" && mode === "edits" ? "allow" : "ask",
      }));
}
type Opened = Pick<
  Extract<AdapterEventPayload, { kind: "requestOpened" }>,
  "body" | "approval" | "recovery"
>;
export function approvalRequest(request: {
  action: string;
  resources: readonly string[];
  save?: readonly string[] | undefined;
  source?: { id?: string | undefined } | undefined;
}): Opened {
  const command = request.action === "shell";
  const file = request.action === "edit" || request.action === "external_directory";
  const choices: ApprovalAuthority["choices"] = [
    { kind: "approval", choiceKey: "once", decision: "allow", scope: "once" },
    { kind: "approval", choiceKey: "session", decision: "allow", scope: "session" },
    ...(request.save?.length
      ? [{ kind: "approval" as const, choiceKey: "always", decision: "allow", scope: "project" }]
      : []),
    { kind: "approval", choiceKey: "reject", decision: "deny", scope: "once" },
  ] as ApprovalAuthority["choices"];
  const target = request.resources[0];
  const body: RequestBody = {
    kind: "approval",
    tool: command ? "command" : file ? "file" : "other",
    ...(request.source?.id && target !== undefined
      ? { requestedTool: { id: request.source.id as NativeItemId, target } }
      : {}),
    detail: {
      title: null,
      command: command ? (target ?? null) : null,
      cwd: null,
      paths: file ? [...request.resources] : [],
      reason: null,
    },
    choices: choices.map((c) => ({ key: c.choiceKey, scope: c.scope, allowsEdit: false })),
  };
  return {
    body,
    approval: { permission: command ? "term.input" : "workspace.change", choices },
    recovery: "liveOnly",
  };
}
export function questionRequest(form: {
  questions: NonNullable<OpenCodeEvent["data"]["questions"]>;
}): Opened | null {
  const [first, ...rest] = form.questions.map((q) => ({
    key: q.key,
    text: q.text,
    ...(q.header !== undefined && { header: q.header }),
    choices: (q.options ?? []).map((option) => option.value),
    ...(q.options
      ? {
          options: q.options.map((option) => ({
            label: option.label,
            description: option.description,
          })),
        }
      : {}),
  }));
  if (!first || new Set(form.questions.map((q) => q.key)).size !== form.questions.length)
    return null;
  return { body: { kind: "question", questions: [first, ...rest] }, recovery: "liveOnly" };
}

export function observeCompaction(
  pending: PendingCompaction,
  evidence:
    | { kind: "history"; row: OpenCodeHistoryRow }
    | { kind: "sessionEnd"; at: number }
    | { kind: "interrupted"; at: number }
    | { kind: "ended"; at: number; summary: string }
    | { kind: "failed"; at: number; reason: string },
): ContextOperationObservation | null {
  const base = {
    action: "compact",
    threadId: pending.threadId,
    deliveryId: pending.deliveryId,
  } as const;
  if (evidence.kind === "ended")
    return {
      ...base,
      state: {
        kind: "completed",
        completedAt: evidence.at,
        summary: evidence.summary || null,
        firstKeptEntryId: null,
      },
    };
  if (evidence.kind === "failed")
    return {
      ...base,
      state: {
        kind: "failed",
        failedAt: evidence.at,
        reason: evidence.reason || "operationRejected",
      },
    };
  if (evidence.kind !== "history")
    return { ...base, state: { kind: "unknown", observedAt: evidence.at } };
  const row = evidence.row;
  if (row.id !== pending.inputId || row.type !== "compaction") return null;
  if (row.outcome === "failed" && row.time?.completed !== undefined)
    return {
      ...base,
      state: {
        kind: "failed",
        failedAt: row.time.completed,
        reason: row.reason ?? "operationRejected",
      },
    };
  if (row.time?.completed === undefined) return null;
  return {
    ...base,
    state: {
      kind: "completed",
      completedAt: row.time.completed,
      summary: row.summary ?? null,
      firstKeptEntryId: row.firstKeptID ?? null,
    },
  };
}

function observation(
  frame: OpenCodeNativeFrame,
  e: OpenCodeEvent,
  sourceId: string,
): AdapterEventPayload {
  const category = e.type.startsWith("session.execution.")
    ? "turn"
    : e.type.startsWith("session.tool.")
      ? "toolActivity"
      : e.type.startsWith("session.text.") || e.type.startsWith("session.reasoning.")
        ? "content"
        : e.type.startsWith("permission.") || e.type.startsWith("form.")
          ? "request"
          : e.type.startsWith("session.compaction.")
            ? "history"
            : "other";
  return {
    kind: "sessionObservation",
    sourceId,
    category,
    observedAt: frame.observedAt,
    redactedSummary:
      category === "history"
        ? `OpenCode ${e.data.reason ?? "unattributed"} compaction ${e.type.split(".").at(-1)}`
        : `OpenCode ${category} activity`,
  };
}
type Fields = { readonly [key: string]: AdapterJsonValue };
function isFields(value: AdapterJsonValue | undefined): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function toolText(value: AdapterJsonValue | undefined) {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const texts = value.flatMap((block: AdapterJsonValue) =>
      isFields(block) && typeof block.text === "string" ? [block.text] : [],
    );
    if (texts.length === value.length) return texts.join("\n");
  }
  return JSON.stringify(value);
}
const toolHints: Readonly<Record<string, ToolKind>> = {
  shell: "command",
  bash: "command",
  read: "read",
  glob: "search",
  grep: "search",
  list: "search",
  edit: "edit",
  write: "edit",
  patch: "edit",
  apply_patch: "edit",
  webfetch: "fetch",
  websearch: "webSearch",
  subagent: "agent",
  task: "agent",
  todowrite: "plan",
  todo: "plan",
};
const fileStatus = { added: "created", deleted: "deleted", modified: "modified" } as const;
function toolChanges(
  metadata: Fields | undefined,
  name?: string,
  input?: AdapterJsonValue,
  text?: string | null,
): ToolActivityFileChange[] {
  if (!metadata) return [];
  if (Array.isArray(metadata.files)) {
    const changes = metadata.files.flatMap((raw: AdapterJsonValue): ToolActivityFileChange[] => {
      if (!isFields(raw) || typeof raw.file !== "string" || !raw.file) return [];
      const status = typeof raw.status === "string" ? raw.status : "modified";
      if (status !== "added" && status !== "deleted" && status !== "modified") return [];
      return [
        {
          path: raw.file,
          change: fileStatus[status],
          destination: null,
          patch: typeof raw.patch === "string" && raw.patch ? raw.patch : null,
        },
      ];
    });
    if (changes.length) return changes;
  }
  if (name === "write" && isFields(input) && typeof input.path === "string" && text)
    return /^Created file\b/.test(text)
      ? [{ path: input.path, change: "created", destination: null, patch: null }]
      : /^Wrote file\b/.test(text)
        ? [{ path: input.path, change: "modified", destination: null, patch: null }]
        : [];
  const file = isFields(metadata.filediff) ? metadata.filediff : {};
  const path = [file.file, metadata.filepath, metadata.filePath].find(
    (value) => typeof value === "string" && value.length,
  );
  const patch = [metadata.diff, file.patch].find(
    (value) => typeof value === "string" && /^@@ /m.test(value),
  );
  if (typeof path !== "string" || (typeof patch !== "string" && metadata.exists === undefined))
    return [];
  return [
    {
      path,
      change: metadata.exists === false ? "created" : "modified",
      destination: null,
      patch: typeof patch === "string" ? patch : null,
    },
  ];
}
const cutMarker = /\[lines \d+-\d+ of \d+ cut \([^)]*\); full output saved to ([^\]\n]+)\]/;
function toolEnd(e: OpenCodeEvent): AdapterJsonValue {
  const failed = e.type.endsWith(".failed");
  const metadata = e.data.metadata;
  const exit = [metadata?.exit, metadata?.exitCode].find(
    (value) => typeof value === "number" && Number.isSafeInteger(value),
  );
  const text =
    toolText(e.data.output ?? e.data.content) ?? (failed ? (e.data.error?.message ?? null) : null);
  const saved = [metadata?.fullOutputPath, metadata?.outputPath].find(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
  const fullOutputPath = saved ?? (text ? cutMarker.exec(text)?.[1] : undefined);
  const truncated = metadata?.truncated === true || fullOutputPath !== undefined;
  return {
    text,
    status: failed ? "failed" : "completed",
    ...(typeof exit === "number" ? { exitCode: exit } : {}),
    ...(truncated ? { truncated } : {}),
    ...(fullOutputPath !== undefined ? { fullOutputPath } : {}),
  };
}
function linked(
  frame: OpenCodeNativeFrame,
  e: OpenCodeEvent,
  attemptId: AttemptId,
  relationship: OpenCodeHistoryLink["relationship"],
): readonly AdapterEventPayload[] | null {
  if (relationship.kind === "root" && e.created !== undefined) {
    const nativeRootTurnId = relationship.nativeRootTurnId;
    if (e.type === "session.execution.started")
      return [{ kind: "roundStarted", attemptId, nativeRootTurnId, at: e.created }];
    if (
      [
        "session.execution.succeeded",
        "session.execution.interrupted",
        "session.execution.failed",
      ].includes(e.type)
    )
      return [
        {
          kind: "roundEnded",
          attemptId,
          nativeRootTurnId,
          endedAt: e.created,
          endTimeEvidence: {
            source: "executorReported",
            executorEndedAt: e.created,
            environmentObservedAt: frame.observedAt,
          },
          outcome: endOutcome(e),
        },
      ];
  }
  const assistant = eventAssistant(e);
  if (relationship.kind !== "item" || !assistant || relationship.nativeItemId !== assistant)
    return null;
  if (
    /^session\.(text|reasoning)\.(delta|ended)$/.test(e.type) &&
    e.data.ordinal !== undefined &&
    frame.contentItemId
  ) {
    const final = e.type.endsWith(".ended");
    const text = final ? e.data.text : e.data.delta;
    if (text !== undefined)
      return [
        {
          kind: "contentDelta",
          attemptId,
          itemId: frame.contentItemId,
          role: e.type.startsWith("session.reasoning.") ? "reasoning" : "assistant",
          text: final ? "" : text,
          finalText: final ? text : null,
        },
      ];
  }
  if (
    /^session\.tool\.input\.(started|delta|ended)$|^session\.step\.(started|first-token|streamed)$|^session\.(text|reasoning)\.started$/.test(
      e.type,
    )
  )
    return [];
  if (e.type.startsWith("session.tool.") && e.data.id) {
    const ended = e.type.endsWith(".success") || e.type.endsWith(".failed");
    const name = e.data.name ?? frame.toolName;
    const output = ended ? toolEnd(e) : (e.data.output ?? e.data.content ?? null);
    const changes = e.type.endsWith(".success")
      ? toolChanges(
          e.data.metadata,
          name,
          e.data.input ?? frame.toolInput,
          isFields(output) && typeof output.text === "string" ? output.text : null,
        )
      : [];
    const child = e.data.metadata?.sessionID;
    const hint = name ? toolHints[name] : undefined;
    const events: AdapterEventPayload[] = [
      {
        kind: "toolActivity",
        attemptId,
        callId: e.data.id,
        relationship,
        ...(name ? { tool: { name, ...(hint && { hint }) } } : {}),
        phase: ended ? "ended" : e.type.endsWith(".progress") ? "progress" : "started",
        input: e.data.input ?? null,
        output,
        ...(changes.length ? { changes } : {}),
        ...(typeof child === "string" && child.length ? { facts: { taskId: child } } : {}),
      },
    ];
    const plan = e.type.endsWith(".success") ? planItems(e.data.metadata) : null;
    if (plan) events.push({ kind: "planChanged", attemptId, items: plan });
    if (typeof child === "string" && frame.root)
      events.push({
        kind: "childChanged",
        attemptId,
        childId: child as NativeRootTurnId,
        parentId: frame.root as NativeRootTurnId,
        origin: "nativeTask",
        state: e.type.endsWith(".success")
          ? "completed"
          : e.type.endsWith(".failed")
            ? "failed"
            : "active",
      });
    return events;
  }
  if (e.type === "session.step.ended" && (e.data.tokens || e.data.cost !== undefined))
    return [
      {
        kind: "usageUpdated",
        sourceId: e.id,
        attemptId,
        scope: "step",
        counters: usageCounters(e.data.tokens),
        cost: e.data.cost ?? null,
        currency: e.data.cost === undefined ? null : "USD",
        priceSource: e.data.cost === undefined ? "unknown" : "reported",
      },
      ...(e.data.tokens
        ? [
            {
              kind: "contextUpdated" as const,
              attemptId,
              usedTokens: usageCounters(e.data.tokens).total,
            },
          ]
        : []),
    ];
  if (e.type === "permission.asked" && e.data.id && e.data.action)
    return [
      {
        kind: "requestOpened",
        attemptId,
        requestId: e.data.id as string as NativeRequestId,
        ...approvalRequest({
          action: e.data.action,
          resources: e.data.resources ?? [],
          save: e.data.save,
          source: e.data.source,
        }),
      },
    ];
  if (e.type === "form.created" && e.data.id && e.data.questions) {
    const opened = questionRequest({ questions: e.data.questions });
    if (opened)
      return [
        {
          kind: "requestOpened",
          attemptId,
          requestId: e.data.id as string as NativeRequestId,
          ...opened,
        },
      ];
  }
  return null;
}

export function correlate(
  frame: OpenCodeNativeFrame,
  state: OpenCodeState,
): readonly AdapterEventPayload[] {
  if (
    frame.lease !== state.lease ||
    frame.binding.nativeSessionId !== state.binding.nativeSessionId ||
    frame.binding.instanceId !== state.binding.instanceId ||
    frame.binding.epoch !== state.binding.epoch ||
    frame.binding.directory !== state.binding.directory
  )
    return [];
  if (frame.source.kind === "http") {
    const { frozenItemId, receipt } = frame.source;
    const p = state.prompts.get(frozenItemId);
    if (
      !p ||
      receipt.id !== p.itemId ||
      receipt.sessionID !== frame.binding.nativeSessionId ||
      receipt.type !== "user" ||
      receipt.delivery !== (p.delivery ?? "steer") ||
      receipt.payload.text !== p.text ||
      !sameFiles(receipt.payload.files, p.files) ||
      receipt.payload.agents?.length ||
      receipt.payload.skills?.length
    )
      return [];
    return [received(frame, p)];
  }
  const e = frame.source.event;
  if (
    e.data.sessionID !== frame.binding.nativeSessionId ||
    (e.durable && e.durable.aggregateID !== e.data.sessionID) ||
    (e.location && e.location.directory !== frame.binding.directory)
  )
    return [];
  const sourceId = eventSource(e);
  if (e.type === "session.inbox.delivered" && e.data.inboxID) {
    const p = state.prompts.get(e.data.inboxID);
    if (p)
      return p.subject === "steer"
        ? [{ kind: "steerRead", attemptId: p.attemptId, messageId: p.messageId }]
        : [received(frame, p)];
  }
  const closes =
    e.type === "permission.replied"
      ? e.data.requestID
      : e.type === "form.replied" || e.type === "form.cancelled"
        ? (e.data.requestID ?? e.data.id)
        : undefined;
  if (closes !== undefined) {
    const attemptId = frame.requests?.get(closes);
    if (attemptId)
      return [{ kind: "requestClosed", attemptId, requestId: closes as NativeRequestId }];
  }
  const links = frame.historyLinks.filter((link) => matchesLink(frame, e, sourceId, link));
  const link = links[0];
  const p = link && state.prompts.get(link.userItemId);
  if (
    p &&
    link &&
    links.every(
      (l) => l.userItemId === link.userItemId && Bun.deepEquals(l.relationship, link.relationship),
    )
  ) {
    const events = linked(frame, e, p.attemptId, link.relationship);
    if (events) return events;
  }
  return [observation(frame, e, sourceId)];
}

export function translateOpenCodeFrame(frame: OpenCodeNativeFrame, state: OpenCodeState) {
  const payloads = correlate(frame, state);
  const events: AdapterEventEnvelope<"opencode">[] = [];
  if (!payloads.length) return { events, state, conflict: false };
  const id =
    frame.source.kind === "http"
      ? ["http", frame.source.frozenItemId]
      : ["sse", frame.source.event.id];
  const key = JSON.stringify([
    frame.lease,
    frame.binding.nativeSessionId,
    frame.binding.epoch,
    ...id,
  ]);
  const prior = state.sources.get(key);
  if (prior !== undefined) return { events, state, conflict: !Bun.deepEquals(prior, frame.source) };
  const sources = new Map(state.sources);
  sources.set(key, frame.source);
  for (const [index, payload] of payloads.entries())
    events.push({
      family: "opencode",
      instanceId: frame.binding.instanceId,
      sessionId: frame.binding.nativeSessionId,
      epoch: frame.binding.epoch,
      eventId: JSON.stringify([key, index]),
      payload,
    });
  return { events, state: { ...state, sources }, conflict: false };
}

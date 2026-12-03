import type { PendingInput } from "@kraka/client-runtime";
import {
  type ContextUse,
  type DiffFile,
  type PendingSend,
  type ReturnedSend,
  type RequestBody,
  type RequestReply,
  type RoundState,
  type ThreadAttachment,
  type ThreadChild,
  type ThreadFacts,
  type ThreadItem,
  type PermissionMode,
  type ThreadMark,
  type ThreadOrigin,
  type ThreadMessage,
  type ThreadRequest,
  type ThreadRound,
  type ThreadSnapshot,
  type ToolDetail,
  type ToolFacts,
  countPatch,
  splitAddress,
  splitPatch,
} from "@kraka/interface-core";
import type {
  CheckpointCapture,
  ChildOverview,
  ChildStatusSchema,
  ContextOperation,
  DescendantRequest,
  DiffResult,
  InputContent,
  Message,
  Round,
  RoundPhase,
  ThreadLineage,
  TimelineItemSchema,
  ToolActivityBody,
  ToolActivityHistoryItem,
  TodoReplyContent,
  ThreadContext,
  TodoRequest,
  UsageBucket,
  RoundUsage as UsageTotal,
} from "@kraka/protocol";
import type { InferOutput } from "valibot";

type TimelineItem = InferOutput<typeof TimelineItemSchema>;
type ChildStatus = InferOutput<typeof ChildStatusSchema>;

export interface AttachmentFacts {
  readonly name: string | null;
  readonly bytes: number | null;
  readonly url: string | null;
}

export interface ChildFacts {
  readonly status: Pick<ChildStatus, "taskId" | "threadId" | "state">;
  readonly title: string;
  readonly roundId: string | null;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly instruction: string | null;
  readonly activity: "idle" | "working" | "waiting";
  readonly executor: { readonly instanceId: string; readonly model: string | null } | null;
  readonly mode: PermissionMode | null;
  readonly isolated: boolean;
}

export interface OriginFacts {
  readonly taskId: string | null;
  readonly roundId: string | null;
  readonly mode: PermissionMode | null;
}

type AnswerTarget = NonNullable<DescendantRequest["answerTarget"]>;

export interface DescendantFacts {
  readonly threadId: string;
  readonly childTaskId: string | null;
  readonly title: string;
  readonly requests: readonly TodoRequest[];
  readonly targets: ReadonlyMap<string, AnswerTarget>;
}

export interface SessionSwitch {
  readonly id: string;
  readonly at: number;
  readonly name: string;
}

export interface ThreadObjects {
  readonly ready: boolean;
  readonly older: boolean;
  readonly facts: ThreadFacts | null;
  readonly lineage: ThreadLineage | null;
  readonly origin: OriginFacts | null;
  readonly messages: readonly Message[];
  readonly rounds: readonly Round[];
  readonly requests: readonly TodoRequest[];
  readonly items: readonly TimelineItem[];
  readonly captures: readonly CheckpointCapture[];
  readonly operations: readonly ContextOperation[];
  readonly switches: readonly SessionSwitch[];
  readonly children: readonly ChildFacts[];
  readonly returns: ReadonlyMap<string, string>;
  readonly descendants: readonly DescendantFacts[];
  readonly review: string | null;
  readonly usage: readonly UsageBucket[];
  readonly totals?: readonly UsageTotal[];
  readonly limits: ReadonlyMap<string, number | null>;
  readonly replies: ReadonlyMap<string, TodoReplyContent>;
  readonly attachments: ReadonlyMap<string, AttachmentFacts>;
  readonly streaming: ReadonlySet<string>;
  readonly stopping: ReadonlySet<string>;
  readonly unresponsive: ReadonlySet<string>;
  readonly context: ThreadContext | null;
  readonly pending: readonly PendingInput[];
  readonly returned: readonly ReturnedInput[];
  readonly problem: string | null;
}

export const emptyObjects: ThreadObjects = {
  ready: false,
  older: false,
  facts: null,
  lineage: null,
  origin: null,
  messages: [],
  rounds: [],
  requests: [],
  items: [],
  captures: [],
  operations: [],
  switches: [],
  children: [],
  returns: new Map(),
  descendants: [],
  review: null,
  usage: [],
  limits: new Map(),
  replies: new Map(),
  attachments: new Map(),
  streaming: new Set(),
  stopping: new Set(),
  unresponsive: new Set(),
  context: null,
  pending: [],
  returned: [],
  problem: null,
};

interface Times {
  readonly state: RoundState;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly failure: string | null;
}

function timesOf(phase: RoundPhase): Times {
  switch (phase.kind) {
    case "filed":
      return {
        state: phase.gate === "held" ? "held" : "queued",
        startedAt: null,
        endedAt: null,
        failure: null,
      };
    case "armed":
    case "handed":
    case "recovering":
    case "received":
      return { state: "sending", startedAt: null, endedAt: null, failure: null };
    case "uncertain":
      return { state: "uncertain", startedAt: null, endedAt: null, failure: null };
    case "working":
      return { state: "working", startedAt: phase.root.beganAt, endedAt: null, failure: null };
    case "unobserved":
      return {
        state: "working",
        startedAt: phase.seen.kind === "root" ? phase.seen.root.beganAt : null,
        endedAt: null,
        failure: null,
      };
    case "closing":
    case "finished":
      return {
        state: "finished",
        startedAt: phase.root.beganAt,
        endedAt: phase.endedAt,
        failure: null,
      };
    case "endedEarly": {
      const states: Readonly<Record<typeof phase.reason, RoundState>> = {
        failed: "failed",
        stopped: "stopped",
        lost: "lost",
        superseded: "superseded",
        unknown: "interrupted",
      };
      return {
        state: states[phase.reason],
        startedAt: phase.root.beganAt,
        endedAt: phase.endedAt,
        failure: phase.failure?.message ?? phase.nativeReason ?? null,
      };
    }
    case "notDelivered":
      return { state: "undelivered", startedAt: null, endedAt: null, failure: phase.reason };
    case "handled":
      return { state: "finished", startedAt: null, endedAt: phase.handledAt, failure: null };
    case "interrupted":
      return {
        state: "interrupted",
        startedAt: phase.root.beganAt,
        endedAt: phase.observedAt,
        failure: phase.failure.kind === "unexpectedExit" ? null : phase.failure.message,
      };
  }
}

function bodyOf(request: TodoRequest): RequestBody {
  const body = request.body;
  switch (body.kind) {
    case "approval":
      return {
        kind: "approval",
        tool: body.tool,
        title: body.detail?.title ?? null,
        command:
          body.detail?.command ??
          (body.tool === "command" ? body.requestedTool?.target : null) ??
          null,
        cwd: body.detail?.cwd ?? null,
        paths:
          body.detail?.paths ??
          (body.tool === "file" && body.requestedTool !== undefined
            ? [body.requestedTool.target]
            : []),
        reason: body.detail?.reason ?? null,
        plan: body.detail?.plan ?? null,
        choices: body.choices.map((choice) => ({ key: choice.key, scope: choice.scope })),
      };
    case "question":
      return {
        kind: "question",
        questions: body.questions.map((question) => ({
          key: question.key,
          header: question.header ?? null,
          text: question.text,
          multiple: question.multiple === true,
          options:
            question.options ?? question.choices.map((label) => ({ label, description: null })),
        })),
      };
    case "secret":
      return {
        kind: "secret",
        slot: body.slot,
        purpose: body.purpose?.tool ?? null,
      };
  }
}

function replyOf(request: TodoRequest, reply: TodoReplyContent | undefined): RequestReply | null {
  if (request.state.kind !== "answered") {
    return null;
  }
  if (request.body.kind === "secret") {
    return { kind: "secret" };
  }
  if (reply === undefined) {
    return null;
  }
  return reply.kind === "approval"
    ? {
        kind: "approval",
        decision: reply.decision === "deny" ? "deny" : "allow",
        scope: reply.scope,
      }
    : {
        kind: "question",
        answers: reply.answers.map((answer) => ({
          key: answer.questionKey,
          answer: answer.answer,
        })),
      };
}

function sameValue(first: unknown, second: unknown): boolean {
  if (first === second) {
    return true;
  }
  if (
    typeof first !== "object" ||
    typeof second !== "object" ||
    first === null ||
    second === null
  ) {
    return false;
  }
  if (Array.isArray(first) || Array.isArray(second)) {
    return (
      Array.isArray(first) &&
      Array.isArray(second) &&
      first.length === second.length &&
      first.every((value, index) => sameValue(value, second[index]))
    );
  }
  const left = first as Readonly<Record<string, unknown>>;
  const right = second as Readonly<Record<string, unknown>>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => sameValue(left[key], right[key]))
  );
}

function keep<T extends { readonly id: string }>(
  next: readonly T[],
  before: readonly T[],
): readonly T[] {
  const known = new Map(before.map((value) => [value.id, value]));
  const kept = next.map((value) => {
    const prior = known.get(value.id);
    return prior !== undefined && sameValue(prior, value) ? prior : value;
  });
  return kept.length === before.length && kept.every((value, index) => value === before[index])
    ? before
    : kept;
}

const last = Number.MAX_SAFE_INTEGER;

function contextUse(context: ThreadContext | null): ContextUse | null {
  return context === null
    ? null
    : {
        usedTokens: context.usedTokens,
        windowTokens: context.windowTokens,
        estimated: context.windowSource === "estimated",
        autoCompactAt: context.autoCompactAt,
      };
}

function pendingSend(input: PendingInput): PendingSend {
  return {
    id: input.localKey,
    text: input.content.text,
    attachments: input.content.attachments.length,
    state: input.progress.kind,
  };
}

interface ReturnedInput {
  readonly revision: string;
  readonly content: InputContent;
}

function returnedSend(input: ReturnedInput): ReturnedSend {
  return {
    id: input.revision,
    text: input.content.text,
    attachments: input.content.attachments.length,
  };
}

export function projectThread(objects: ThreadObjects, before: ThreadSnapshot): ThreadSnapshot {
  const roundOf = new Map<string, string>();
  for (const round of objects.rounds) {
    roundOf.set(round.attempt.attemptId, round.id);
    for (const attempt of round.attempts ?? []) {
      roundOf.set(attempt.attemptId, round.id);
    }
  }
  const written = new Map(objects.messages.map((message) => [message.id as string, message]));
  const captures = new Map<string, CheckpointCapture>();
  for (const capture of objects.captures) {
    captures.set(capture.attemptId, capture);
  }
  const usage = usageOf(objects.usage, objects.totals ?? []);

  const rounds: ThreadRound[] = objects.rounds.map((round) => {
    const attempt = round.attempt;
    const times = timesOf(attempt.phase);
    const prompt = written.get(round.messageId);
    const capture = captures.get(attempt.attemptId);
    const summary =
      capture?.result.kind === "ready" ? capture.result.comparison?.summary : undefined;
    const limited = objects.limits.has(round.id);
    const stopping = objects.stopping.has(attempt.attemptId) && times.state === "working";
    return {
      id: round.id,
      attemptId: attempt.attemptId,
      messageId: round.messageId,
      order: prompt?.createdAt ?? times.startedAt ?? Number(round.place),
      place: Number(round.place),
      state: stopping ? "stopping" : times.state,
      startedAt: times.startedAt,
      endedAt: times.endedAt,
      failure: times.failure,
      limit: limited ? { resetAt: objects.limits.get(round.id) ?? null } : null,
      unresponsive: objects.unresponsive.has(attempt.attemptId),
      rolledBack: round.rolledBackBy !== undefined,
      fresh: round.freshContext === true,
      steers: (round.steering ?? []).map((steer) => ({
        messageId: steer.messageId,
        read: steer.state === "completed",
      })),
      changes:
        capture !== undefined && summary?.kind === "changed"
          ? {
              captureId: capture.id,
              files: summary.fileCount,
              added: summary.insertions ?? null,
              removed: summary.deletions ?? null,
            }
          : null,
      usage: usage.get(round.id) ?? null,
    };
  });
  const placed = new Map(rounds.map((round) => [round.id, round]));

  const answers = new Set<string>();
  for (const request of objects.requests) {
    if (request.state.kind === "answered" && request.state.answer.content.kind === "message") {
      answers.add(request.state.answer.content.messageId);
    }
  }

  const messages: ThreadMessage[] = objects.messages
    .filter((message) => !answers.has(message.id))
    .map((message) => {
      const round = message.roundId === null ? undefined : placed.get(message.roundId);
      const attachments: ThreadAttachment[] = message.attachments.map((attachment) => {
        const facts = objects.attachments.get(attachment.id);
        return {
          id: attachment.id,
          kind: attachment.kind,
          name: facts?.name ?? null,
          bytes: facts?.bytes ?? null,
          url: facts?.url ?? null,
        };
      });
      return {
        id: message.id,
        roundId: message.roundId,
        author: message.author.kind === "person" ? "person" : "executor",
        text: message.text,
        at: message.createdAt ?? null,
        order: message.createdAt ?? round?.order ?? 0,
        streaming: objects.streaming.has(message.id),
        child: objects.returns.get(message.id) ?? null,
        attachments,
        mentions: message.references.map((reference) =>
          reference.kind === "thread"
            ? {
                kind: "thread",
                label: reference.threadId,
                target: reference.threadId,
                available: true,
              }
            : {
                kind: "file",
                label: reference.path,
                target: reference.path,
                available: reference.availability === "available",
              },
        ),
      };
    });

  const calls = new Map<string, number>();
  const items: ThreadItem[] = [];
  for (const item of objects.items) {
    const roundId = !("assignment" in item)
      ? item.roundId
      : item.assignment.kind === "attempt"
        ? (roundOf.get(item.assignment.attemptId) ?? null)
        : null;
    switch (item.kind) {
      case "toolActivity": {
        calls.set(item.source.callId, item.createdAt);
        items.push({
          type: "tool",
          id: item.id,
          roundId,
          order: item.createdAt,
          at: item.createdAt,
          endedAt: item.endedAt ?? null,
          name: item.tool?.name ?? null,
          kind: item.tool?.kind ?? "other",
          subject: item.tool?.subject ?? item.inputSummary,
          input: item.inputSummary,
          output: item.outputSummary,
          status: item.status ?? (item.phase === "ended" ? "completed" : "running"),
          exitCode: item.exitCode ?? null,
          files: item.changedFiles ?? 0,
          facts: factsOf(item.facts),
          parentId: item.parentItemId ?? null,
        });
        break;
      }
      case "reasoning":
        items.push({
          type: "thought",
          id: item.id,
          roundId,
          order: item.createdAt,
          at: item.createdAt,
          text: item.text,
          streaming: item.state === "streaming",
          truncated: item.truncated,
        });
        break;
      case "plan":
        items.push({
          type: "plan",
          id: item.id,
          roundId,
          order: item.createdAt,
          at: item.createdAt,
          steps: item.steps,
        });
        break;
      case "executorObservation":
        if (item.category === "other" && item.redactedSummary !== "") {
          items.push({
            type: "note",
            id: item.id,
            roundId,
            order: item.observedAt,
            at: item.observedAt,
            text: item.redactedSummary,
          });
        }
        break;
    }
  }

  const requestOf = (
    request: TodoRequest,
    threadId: string | null,
    from: string | null,
    via: string | null,
  ): ThreadRequest => {
    const body = request.body;
    const call = body.kind === "approval" ? body.requestedTool?.id : undefined;
    return {
      id: request.id,
      threadId,
      from,
      via,
      roundId: request.roundId,
      order: (call === undefined ? undefined : calls.get(call)) ?? last,
      body: bodyOf(request),
      state: request.state.kind,
      reply: replyOf(request, objects.replies.get(request.id)),
    };
  };
  const requests: ThreadRequest[] = [
    ...objects.requests.map((request) => requestOf(request, null, null, null)),
    ...objects.descendants.flatMap((descendant) =>
      descendant.requests.map((request) =>
        requestOf(request, descendant.threadId, descendant.title, descendant.childTaskId),
      ),
    ),
  ];

  const children: ThreadChild[] = objects.children.map((child) => {
    const state = child.status.state;
    return {
      id: child.status.taskId,
      threadId: child.status.threadId,
      roundId: child.roundId,
      order: child.startedAt ?? last,
      title: child.title,
      state: state.kind === "waitingApproval" ? "waiting" : state.kind,
      startedAt: child.startedAt,
      endedAt: child.endedAt,
      result:
        state.kind === "completed" ? state.result : state.kind === "failed" ? state.reason : null,
      brief: child.instruction,
      activity: child.activity,
      executor: child.executor,
      mode: child.mode,
      isolated: child.isolated,
    };
  });

  const origin: ThreadOrigin | null =
    objects.lineage?.kind === "child"
      ? {
          parentId: objects.lineage.parentThreadId,
          taskId: objects.origin?.taskId ?? null,
          roundId: objects.origin?.roundId ?? null,
          mode: objects.origin?.mode ?? null,
        }
      : null;

  const marks: ThreadMark[] = [];
  if (objects.lineage?.kind === "fork") {
    marks.push({ id: "fork", order: -1, kind: "forked", detail: null });
  }
  for (const operation of objects.operations) {
    const state = operation.state;
    const at =
      state.kind === "completed"
        ? state.completedAt
        : state.kind === "failed"
          ? state.failedAt
          : state.acceptedAt;
    marks.push({
      id: operation.deliveryId,
      order: at,
      kind:
        operation.action === "clear"
          ? "cleared"
          : state.kind === "completed"
            ? "compacted"
            : state.kind === "failed"
              ? "compactFailed"
              : "compacting",
      detail: state.kind === "failed" ? state.reason : null,
    });
  }
  for (const change of objects.switches) {
    marks.push({ id: change.id, order: change.at, kind: "switched", detail: change.name });
  }

  const context = contextUse(objects.context);
  const pending = objects.pending.map(pendingSend);
  const returned = objects.returned.map(returnedSend);
  const next: ThreadSnapshot = {
    ready: objects.ready,
    older: objects.older,
    facts: sameValue(objects.facts, before.facts) ? before.facts : objects.facts,
    messages: keep(messages, before.messages),
    rounds: keep(rounds, before.rounds),
    items: keep(items, before.items),
    requests: keep(requests, before.requests),
    children: keep(children, before.children),
    origin: sameValue(origin, before.origin) ? before.origin : origin,
    marks: keep(marks, before.marks),
    review: objects.review,
    context: sameValue(context, before.context) ? before.context : context,
    pending: keep(pending, before.pending),
    returned: keep(returned, before.returned),
    problem: objects.problem,
  };
  return next.ready === before.ready &&
    next.older === before.older &&
    next.facts === before.facts &&
    next.messages === before.messages &&
    next.rounds === before.rounds &&
    next.items === before.items &&
    next.requests === before.requests &&
    next.children === before.children &&
    next.origin === before.origin &&
    next.marks === before.marks &&
    next.review === before.review &&
    next.context === before.context &&
    next.pending === before.pending &&
    next.returned === before.returned &&
    next.problem === before.problem
    ? before
    : next;
}

const changes = {
  added: "added",
  modified: "modified",
  removed: "removed",
  renamed: "renamed",
  created: "added",
  deleted: "removed",
  moved: "renamed",
} as const;

export function projectDiff(result: DiffResult): readonly DiffFile[] {
  if (result.kind !== "changed") {
    return [];
  }
  const patches = splitPatch(result.patch);
  return result.files.map((file) => {
    const patch = patches.get(file.path) ?? "";
    return {
      path: file.path,
      previousPath: file.previousPath,
      change: changes[file.change],
      ...countPatch(patch),
      patch,
    };
  });
}

export function projectToolDetail(body: ToolActivityBody): ToolDetail {
  return {
    input: body.input.kind === "captured" ? body.input.json : null,
    output: body.output.kind === "unobserved" ? null : body.output.text,
    truncated: body.output.kind === "partial" && body.output.truncated,
    exitCode: body.exitCode,
    changes: body.changes.map((file) => {
      const patch = file.patch ?? "";
      return {
        path: file.destination ?? file.path,
        previousPath: file.destination === null ? null : file.path,
        change: changes[file.change],
        ...countPatch(patch),
        patch,
      };
    }),
    streams: body.streams ?? null,
    sources:
      body.sources === undefined
        ? null
        : body.sources.map((source) => ({
            url: source.url,
            title: source.title,
            host: splitAddress(source.url)?.host ?? source.url,
          })),
  };
}

function factsOf(facts: ToolActivityHistoryItem["facts"]): ToolFacts | null {
  if (facts === undefined) {
    return null;
  }
  switch (facts.kind) {
    case "edit":
      return { kind: "edit", added: facts.insertions, removed: facts.deletions };
    case "read":
      return { kind: "read", path: facts.path, first: facts.startLine, count: facts.lineCount };
    case "agent":
      return { kind: "agent", threadId: facts.childThreadId, taskId: facts.taskId };
    default:
      return facts;
  }
}

type Counters = UsageBucket["counters"];

type RoundUsage = NonNullable<ThreadRound["usage"]>;

function recordTokens(counters: Counters): number | null {
  if (counters.total !== null) {
    return counters.total;
  }
  const priced = [counters.uncachedInput, counters.cacheRead, counters.cacheWrite, counters.output];
  return priced.some((value) => value !== null)
    ? priced.reduce<number>((sum, value) => sum + (value ?? 0), 0)
    : null;
}

interface Tally {
  tokens: number | null;
  model: string;
  at: number;
}

function tally(into: Map<string, Tally>, roundId: string, bucket: UsageBucket): void {
  const tokens = recordTokens(bucket.counters);
  const prior = into.get(roundId);
  if (prior === undefined) {
    into.set(roundId, { tokens, model: bucket.model, at: bucket.observedAt });
    return;
  }
  prior.tokens = tokens === null ? prior.tokens : (prior.tokens ?? 0) + tokens;
  if (bucket.observedAt >= prior.at) {
    prior.model = bucket.model;
    prior.at = bucket.observedAt;
  }
}

export function usageOf(
  buckets: readonly UsageBucket[],
  totals: readonly UsageTotal[],
): ReadonlyMap<string, RoundUsage> {
  const rounds = new Map<string, Tally>();
  const steps = new Map<string, Tally>();
  for (const bucket of buckets) {
    if (bucket.scope.kind === "round") {
      tally(rounds, bucket.scope.roundId, bucket);
    } else if (bucket.scope.kind === "step") {
      tally(steps, bucket.scope.roundId, bucket);
    }
  }
  const usage = new Map<string, RoundUsage>();
  for (const [roundId, sum] of [...steps, ...rounds]) {
    usage.set(roundId, { model: sum.model, tokens: sum.tokens });
  }
  for (const total of totals) {
    const model = (rounds.get(total.roundId) ?? steps.get(total.roundId))?.model ?? null;
    usage.set(total.roundId, { model, tokens: total.counters.total });
  }
  return usage;
}

export function childFactsOf(overview: ChildOverview): ChildFacts {
  return {
    status: { taskId: overview.taskId, threadId: overview.childThreadId, state: overview.state },
    title: overview.title,
    roundId: overview.parentRoundId,
    startedAt: overview.startedAt,
    endedAt: overview.endedAt,
    instruction: overview.instruction,
    activity: overview.activity.kind,
    executor:
      overview.instanceId === null
        ? null
        : { instanceId: overview.instanceId, model: overview.model?.id ?? null },
    mode: overview.effectiveMode,
    isolated: overview.checkout === "isolated",
  };
}

interface DescendantGroup extends DescendantFacts {
  readonly requests: TodoRequest[];
  readonly targets: Map<string, AnswerTarget>;
}

export function descendantFactsOf(entries: readonly DescendantRequest[]): DescendantFacts[] {
  const groups = new Map<string, DescendantGroup>();
  for (const entry of entries) {
    if (entry.request.state.kind !== "open") {
      continue;
    }
    const key = JSON.stringify([entry.threadId, entry.childTaskId]);
    const group: DescendantGroup = groups.get(key) ?? {
      threadId: entry.threadId,
      childTaskId: entry.childTaskId,
      title: entry.title,
      requests: [],
      targets: new Map(),
    };
    group.requests.push(entry.request);
    if (entry.answerTarget !== undefined) {
      group.targets.set(entry.request.id, entry.answerTarget);
    }
    groups.set(key, group);
  }
  return [...groups.values()];
}

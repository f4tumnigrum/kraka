import {
  type ThreadCache,
  childOverviewsOf,
  descendantRequestsOf,
  threadContextOf,
} from "@kraka/client-runtime";
import type { ThreadFacts } from "@kraka/interface-core";
import {
  type AttentionFacts,
  type CheckpointCapture,
  type ContextOperation,
  type Message,
  MessageSchema,
  type Round,
  type Thread,
  type ThreadContext,
  type TimelineItem,
  type TodoReplyContent,
  type TodoRequest,
  type UsageRead,
} from "@kraka/protocol";
import * as v from "valibot";
import {
  type AttachmentFacts,
  type ChildFacts,
  type DescendantFacts,
  type ThreadObjects,
  childFactsOf,
  descendantFactsOf,
} from "../thread-projection";
import type { InputQueue, ScopeState } from "./link";
import { type LiveEntry, liveMessageId } from "./live-text";
import { scopeProblem } from "./refusals";
import { startPickOf } from "./start-picks";

export interface CacheParts {
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly thread: Thread | null;
  readonly messages: readonly Message[];
  readonly rounds: readonly Round[];
  readonly requests: readonly TodoRequest[];
  readonly items: readonly TimelineItem[];
  readonly captures: readonly CheckpointCapture[];
  readonly operations: readonly ContextOperation[];
  readonly children: readonly ChildFacts[];
  readonly returns: ReadonlyMap<string, string>;
  readonly descendants: readonly DescendantFacts[];
  readonly context: ThreadContext | null;
  readonly answers: ReadonlyMap<string, string>;
  readonly thoughts: ReadonlyMap<string, string>;
  readonly attention: AttentionFacts | null;
}

export interface ObjectExtras {
  readonly inputs: InputQueue;
  readonly scope: ScopeState;
  readonly usage: UsageRead | null;
  readonly live: readonly LiveEntry[];
  readonly liveText: (key: string) => string;
  readonly more: boolean;
  readonly review: string | null;
  readonly stopping: ReadonlySet<string>;
  readonly unresponsive: ReadonlySet<string>;
  readonly replies: ReadonlyMap<string, TodoReplyContent>;
  readonly attachments: ReadonlyMap<string, AttachmentFacts>;
  readonly window: (instanceId: string, model: string) => number | null;
  readonly modeChange: boolean;
}

export interface ThreadReading {
  readonly objects: ThreadObjects;
  readonly aliases: ReadonlyMap<string, string>;
}

const nativeOf = (first: string, second: string): string => JSON.stringify([first, second]);

function heldBy(environmentId: string, threadId: string): string {
  return `${JSON.stringify([environmentId, threadId]).slice(0, -1)},`;
}

function lastOf<T>(values: readonly T[], test: (value: T) => boolean): T | undefined {
  for (let at = values.length - 1; at >= 0; at -= 1) {
    const value = values[at];
    if (value !== undefined && test(value)) {
      return value;
    }
  }
  return undefined;
}

function sameThread(value: { readonly threadId: string }, threadId: string): boolean {
  return value.threadId === threadId;
}

export function cacheParts(cache: ThreadCache, threadId: string): CacheParts {
  const scope = Object.values(cache.scopes).find(
    (held) => held.cursor.scope.kind === "thread" && held.cursor.scope.threadId === threadId,
  );
  const environmentId = scope?.cursor.environmentId ?? null;
  let thread: Thread | null = null;
  const messages: Message[] = [];
  const rounds: Round[] = [];
  const requests: TodoRequest[] = [];
  const items: TimelineItem[] = [];
  const captures: CheckpointCapture[] = [];
  for (const saved of Object.values(cache.rows)) {
    const row = saved.row;
    if (row === null) {
      continue;
    }
    switch (row.objectType) {
      case "thread":
        if (row.value.id === threadId) {
          thread = row.value;
        }
        break;
      case "message":
        if (sameThread(row.value, threadId)) {
          messages.push(row.value);
        }
        break;
      case "round":
        if (sameThread(row.value, threadId)) {
          rounds.push(row.value);
        }
        break;
      case "todoRequest":
        if (sameThread(row.value, threadId)) {
          requests.push(row.value);
        }
        break;
      case "timelineItem":
        if (sameThread(row.value, threadId)) {
          items.push(row.value);
        }
        break;
      case "checkpointCapture":
        captures.push(row.value);
        break;
      default:
        break;
    }
  }
  const factKey = JSON.stringify(threadId);
  let attention: AttentionFacts | null = null;
  for (const held of Object.values(cache.scopes)) {
    const facts = held.facts?.[factKey];
    if (
      facts !== undefined &&
      (attention === null || BigInt(facts.through) > BigInt(attention.through))
    ) {
      attention = facts;
    }
  }
  const owned = new Set(rounds.map((round) => round.id as string));
  messages.sort((first, second) => (first.createdAt ?? 0) - (second.createdAt ?? 0));
  rounds.sort((first, second) => Number(BigInt(first.place) - BigInt(second.place)));
  const answers = new Map<string, string>();
  for (const message of messages) {
    if (message.nativeItemId !== undefined && message.roundId !== null) {
      answers.set(nativeOf(message.roundId, message.nativeItemId), message.id);
    }
  }
  const thoughts = new Map<string, string>();
  for (const item of items) {
    if (item.kind === "reasoning" && item.assignment.kind === "attempt") {
      thoughts.set(nativeOf(item.assignment.attemptId, item.source.itemId), item.id);
    }
  }
  const returns = new Map<string, string>();
  const operations: ContextOperation[] = Object.values(cache.contextOperations ?? {}).filter(
    (operation) => sameThread(operation, threadId),
  );
  let children: ChildFacts[] = [];
  let descendants: DescendantFacts[] = [];
  let context: ThreadContext | null = null;
  if (environmentId !== null) {
    const prefix = heldBy(environmentId, threadId);
    for (const [key, transfer] of Object.entries(cache.childTransfers ?? {})) {
      if (key.startsWith(prefix) && transfer.state.kind === "returned") {
        returns.set(transfer.state.parentMessageId, transfer.taskId);
      }
    }
    children = childOverviewsOf(cache, environmentId, threadId)
      .filter((overview) => overview.deletedAt === null)
      .map(childFactsOf);
    descendants = descendantFactsOf(descendantRequestsOf(cache, environmentId, threadId));
    context = threadContextOf(cache, environmentId, threadId);
  }
  return {
    threadId,
    environmentId,
    thread,
    messages,
    rounds,
    requests,
    items,
    captures: captures.filter((capture) => owned.has(capture.roundId)),
    operations,
    children,
    returns,
    descendants,
    context,
    answers,
    thoughts,
    attention,
  };
}

export function executorOf(parts: CacheParts, attemptId: string | null): string | null {
  if (attemptId !== null) {
    for (const item of parts.items) {
      if (
        "assignment" in item &&
        item.assignment.kind === "attempt" &&
        item.assignment.attemptId === attemptId
      ) {
        return item.source.instanceId;
      }
    }
    const round = parts.rounds.find((held) => held.attempt.attemptId === attemptId);
    const said = parts.messages.find(
      (message) => message.roundId === round?.id && message.author.kind === "executor",
    );
    if (said !== undefined) {
      return said.author.id;
    }
  }
  if (parts.context !== null) {
    return parts.context.instanceId;
  }
  const last = lastOf(parts.messages, (message) => message.author.kind === "executor");
  return last?.author.id ?? null;
}

function factsOf(parts: CacheParts, modeChange: boolean): ThreadFacts | null {
  const thread = parts.thread;
  if (thread === null) {
    return null;
  }
  const chosen = lastOf(parts.rounds, (round) => round.executor !== undefined)?.executor;
  const instanceId = executorOf(parts, null);
  const switched = lastOf(parts.items, (item) => item.kind === "sessionSwitch");
  const switchedModel =
    switched?.kind === "sessionSwitch" && switched.to.instanceId === instanceId
      ? switched.to.model
      : null;
  const started = startPickOf(parts.threadId);
  const startedModel =
    switchedModel === null && started?.instanceId === instanceId ? started.model : null;
  const known = switchedModel ?? startedModel;
  const model =
    parts.context !== null && parts.context.instanceId === instanceId
      ? {
          id: parts.context.model,
          options: known !== null && known.id === parts.context.model ? known.options : {},
        }
      : known === null
        ? null
        : { id: known.id, options: known.options };
  const changeable = modeChange && thread.lineage.kind !== "child";
  return {
    projectId: thread.projectId,
    worktreeId: thread.worktreeId,
    mode:
      (changeable
        ? (thread.requestedMode ?? chosen?.selectedMode)
        : (chosen?.selectedMode ?? thread.requestedMode)) ?? null,
    modeChange: changeable,
    executor: instanceId === null ? null : { instanceId, model },
  };
}

function placeholder(parts: CacheParts, entry: LiveEntry, text: string): Message | null {
  const author = executorOf(parts, entry.attemptId) ?? "executor";
  const parsed = v.safeParse(MessageSchema, {
    id: liveMessageId(entry),
    threadId: parts.threadId,
    roundId: entry.roundId,
    author: { kind: "executor", id: author },
    text,
    references: [],
    attachments: [],
    createdAt: entry.since,
    nativeItemId: entry.itemId,
    version: "1",
  });
  return parsed.success ? parsed.output : null;
}

function windowed(
  context: ThreadContext | null,
  window: ObjectExtras["window"],
): ThreadContext | null {
  if (context === null || context.windowSource === "reported") {
    return context;
  }
  const stated = window(context.instanceId, context.model);
  return stated === null || stated === context.windowTokens
    ? context
    : { ...context, windowTokens: stated, windowSource: "reported" };
}

export function readThread(parts: CacheParts, extras: ObjectExtras): ThreadReading {
  const aliases = new Map<string, string>();
  const streaming = new Set<string>();
  const extra: Message[] = [];
  for (const entry of extras.live) {
    if (entry.role === "reasoning") {
      const id = parts.thoughts.get(nativeOf(entry.attemptId, entry.itemId));
      if (id !== undefined) {
        aliases.set(entry.key, id);
      }
      continue;
    }
    const id = parts.answers.get(nativeOf(entry.roundId, entry.itemId));
    if (id !== undefined) {
      aliases.set(entry.key, id);
      if (!entry.final) {
        streaming.add(id);
      }
      continue;
    }
    const made = placeholder(parts, entry, entry.final ? extras.liveText(entry.key) : "");
    if (made !== null) {
      aliases.set(entry.key, made.id);
      extra.push(made);
      if (!entry.final) {
        streaming.add(made.id);
      }
    }
  }
  const written = new Set(parts.messages.map((message) => message.id as string));
  const usage = extras.usage;
  const objects: ThreadObjects = {
    ready: parts.environmentId !== null || extras.scope.phase === "current",
    older: extras.more,
    facts: factsOf(parts, extras.modeChange),
    lineage: parts.thread?.lineage ?? null,
    origin:
      parts.thread?.lineage.kind === "child"
        ? {
            taskId: parts.thread.lineage.taskId ?? null,
            roundId: parts.thread.lineage.parentRoundId ?? null,
            mode: parts.thread.lineage.effectiveMode ?? null,
          }
        : null,
    messages: extra.length === 0 ? parts.messages : [...parts.messages, ...extra],
    rounds: parts.rounds,
    requests: parts.requests,
    items: parts.items,
    captures: parts.captures,
    operations: parts.operations,
    switches: parts.items.flatMap((item) =>
      item.kind === "sessionSwitch"
        ? [
            {
              id: item.id,
              at: item.at,
              name: item.changes.includes("instance")
                ? `${item.to.instanceId} · ${item.to.model.id}`
                : item.to.model.id,
            },
          ]
        : [],
    ),
    children: parts.children,
    returns: parts.returns,
    descendants: parts.descendants,
    review: extras.review,
    usage: usage?.buckets ?? [],
    ...(usage?.rounds === undefined ? {} : { totals: usage.rounds }),
    limits: new Map((usage?.limits ?? []).map((limit) => [limit.roundId, limit.resetAt])),
    replies: extras.replies,
    attachments: extras.attachments,
    streaming,
    stopping: extras.stopping,
    unresponsive: extras.unresponsive,
    context: windowed(parts.context, extras.window),
    pending: extras.inputs.pending.filter(
      (input) => input.progress.kind !== "accepted" || !written.has(input.progress.messageId),
    ),
    returned: extras.inputs.returned,
    problem: scopeProblem(extras.scope.problem),
  };
  return { objects, aliases };
}

import { type ThreadCache, threadSessionOf } from "@kraka/client-runtime";
import {
  type Catalog,
  type ExecutorPick,
  type InputDraft,
  type MessageKey,
  type PermissionMode,
  Refusal,
  type SwitchPreview,
  type ThreadSnapshot,
  emptyCatalog,
  emptyThread,
} from "@kraka/interface-core";
import {
  type AttentionFacts,
  AttachmentIdSchema,
  ChildModelSchema,
  CommandIdSchema,
  type CommandReceipt,
  type ControlMessage,
  ExecutorInstanceIdSchema,
  type InputContent,
  InputContentSchema,
  type ObjectVersion,
  ObjectVersionSchema,
  type RequestResult,
  type Round,
  type RoundId,
  SecretTargetSchema,
  type SessionTransitionPreview,
  SessionPreviewIdSchema,
  type StopResult,
  type Thread,
  type ThreadId,
  ThreadIdSchema,
  type TodoReplyContent,
  type UsageRead,
  comparePositions,
  isTerminalRoundPhase,
  QUEUE_SEND_NOW_MINOR,
  THREAD_MODE_MINOR,
} from "@kraka/protocol";
import * as v from "valibot";
import { Store } from "../../lib/store";
import type { Readable, ThreadSession } from "../contract";
import { type AttachmentFacts, projectThread, projectToolDetail } from "../thread-projection";
import type { EnvironmentLink, LinkMethod, LinkPayload } from "./link";
import { type LiveTextStore, liveText } from "./live-text";
import { refusalOf, sessionProblem } from "./refusals";
import type { RepoMember } from "./repo-feed";
import { type CacheParts, cacheParts, executorOf, readThread } from "./thread-objects";
import { minorOf, sendableOf } from "./work-request";

export type ThreadPart = Omit<ThreadSession, RepoMember>;

type Accepted<K extends RequestResult["kind"]> = Extract<RequestResult, { kind: K }>;

const firstVersion = v.parse(ObjectVersionSchema, "1");

function refuse(key: MessageKey): Refusal {
  return new Refusal(key);
}

function resultOf<K extends RequestResult["kind"]>(result: RequestResult, kind: K): Accepted<K> {
  const matches = (value: RequestResult): value is Accepted<K> => value.kind === kind;
  if (!matches(result)) {
    throw refuse("err.generic.final");
  }
  return result;
}

function offline(key: MessageKey): ThreadPart {
  const refused = (): Promise<never> => Promise.reject(refuse(key));
  return {
    state: new Store<ThreadSnapshot>({ ...emptyThread, problem: key }),
    live: { get: () => "", subscribe: () => () => undefined },
    close: () => undefined,
    older: refused,
    send: refused,
    stop: refused,
    forceStop: refused,
    decide: refused,
    answer: refused,
    readReply: refused,
    submitSecret: refused,
    sendQueuedNow: refused,
    editQueued: refused,
    cancelQueued: refused,
    reorderQueue: refused,
    releaseQueue: refused,
    revert: refused,
    fork: refused,
    toolDetail: refused,
    cancelChild: refused,
    stopChildren: refused,
    retry: refused,
    compact: refused,
    setMode: refused,
    previewSwitch: refused,
    switchSession: refused,
    clear: refused,
    markReviewed: refused,
    takeReturned: refused,
  };
}

function reviewOf(facts: AttentionFacts): string | null {
  const read = facts.root.readThrough;
  let found: { readonly id: string; readonly at: string } | null = null;
  for (const fact of facts.root.rounds) {
    if (fact.review === null || (read !== null && comparePositions(fact.changedAt, read) <= 0)) {
      continue;
    }
    if (found === null || comparePositions(fact.changedAt, found.at) > 0) {
      found = { id: fact.round.id, at: fact.changedAt };
    }
  }
  return found?.id ?? null;
}

function carriedTokens(entries: readonly unknown[]): number {
  const encoder = new TextEncoder();
  return entries.reduce<number>(
    (sum, entry) => sum + Math.ceil(encoder.encode(JSON.stringify(entry)).length / 4),
    0,
  );
}

function switchPreviewOf(preview: SessionTransitionPreview): SwitchPreview {
  if (preview.kind === "reject") {
    return {
      id: preview.id,
      kind: "reject",
      executor: {
        instanceId: preview.targetInstanceId,
        model: { id: preview.model.id, options: preview.model.options },
      },
      effectiveAt: null,
      refusal: preview.reason,
      coverage: null,
      omitted: null,
      carried: 0,
      historyTokens: null,
      windowTokens: null,
    };
  }
  const handoff = preview.kind === "createWithHandoff";
  return {
    id: preview.id,
    kind: preview.kind,
    executor: {
      instanceId: preview.target.instanceId,
      model: { id: preview.target.model.id, options: preview.target.model.options },
    },
    effectiveAt: preview.kind === "changeModel" ? preview.effectiveAt : null,
    refusal: null,
    coverage: handoff ? preview.history.coverage : null,
    omitted: handoff ? preview.history.omittedItems : null,
    carried: handoff ? preview.entries.length : 0,
    historyTokens: handoff ? carriedTokens(preview.entries) : null,
    windowTokens:
      handoff && preview.budget.windowSource === "reported" ? preview.budget.windowTokens : null,
  };
}

function bytesOf(data: string): Uint8Array {
  const raw = atob(data);
  const bytes = new Uint8Array(raw.length);
  for (let at = 0; at < raw.length; at += 1) {
    bytes[at] = raw.charCodeAt(at);
  }
  return bytes;
}

function contentOfMessage(round: Round, parts: CacheParts): InputContent | null {
  const message = parts.messages.find((held) => held.id === round.messageId);
  return message === undefined
    ? null
    : { text: message.text, references: message.references, attachments: message.attachments };
}

function working(parts: CacheParts): Round | undefined {
  return parts.rounds.find(
    (round) => round.attempt.phase.kind === "working" || round.attempt.phase.kind === "unobserved",
  );
}

function queued(parts: CacheParts): Round[] {
  return parts.rounds.filter((round) => round.attempt.phase.kind === "filed");
}

const noCatalog: Readable<Catalog> = { get: () => emptyCatalog, subscribe: () => () => undefined };

function windowOf(catalog: Catalog, instanceId: string, model: string): number | null {
  return (
    catalog.executors
      .find((held) => held.id === instanceId)
      ?.models.find((held) => held.id === model)?.contextWindowTokens ?? null
  );
}

export function openThread(
  link: EnvironmentLink,
  threadId: string,
  catalog: Readable<Catalog> = noCatalog,
): ThreadPart {
  const parsed = v.safeParse(ThreadIdSchema, threadId);
  if (!parsed.success) {
    return offline("err.conv.not_found");
  }
  const id: ThreadId = parsed.output;
  let feed: ReturnType<EnvironmentLink["openThread"]>;
  let live: LiveTextStore;
  try {
    feed = link.openThread(id);
  } catch {
    return offline(sessionProblem(link.state.get().session) ?? "err.sync.not_subscribed");
  }
  try {
    live = liveText(link, threadId);
  } catch {
    feed.close();
    return offline("err.sync.not_subscribed");
  }

  const state = new Store<ThreadSnapshot>(emptyThread);
  const stops = new Map<string, StopResult>();
  const replies = new Map<string, TodoReplyContent>();
  const replyReads = new Map<string, Promise<void>>();
  const attachments = new Map<string, AttachmentFacts>();
  let closed = false;
  let lastCache: ThreadCache | null = null;
  let parts: CacheParts = cacheParts(feed.cache.get(), threadId);
  let usage: UsageRead | null = null;
  let readFacts: AttentionFacts | null = null;
  let attentionServed = true;
  let dismissed: string | null = null;
  let more = true;
  let ended = "";
  let queueVersion: ObjectVersion = firstVersion;
  let dirty = false;
  const waits = new Set<() => void>();

  const failed = (error: unknown): Refusal => {
    if (error instanceof Refusal) {
      return error;
    }
    const session = link.state.get().session;
    return refuse(
      session.phase === "sendable"
        ? "err.proto.unavailable"
        : (sessionProblem(session) ?? "local.client.offline"),
    );
  };

  const receipt = async (call: () => Promise<CommandReceipt>): Promise<CommandReceipt> => {
    try {
      return await call();
    } catch (error) {
      throw failed(error);
    }
  };

  const accepted = async (call: () => Promise<CommandReceipt>): Promise<RequestResult> => {
    const answer = await receipt(call);
    const refused = refusalOf(answer);
    if (refused !== null) {
      throw refused;
    }
    if (answer.kind !== "accepted") {
      throw refuse("err.generic.final");
    }
    return answer.result;
  };

  const request = <M extends LinkMethod>(method: M, payload: LinkPayload<M>) =>
    accepted(() => link.rpc(method, payload));

  const sendable = (): boolean => link.state.get().session.phase === "sendable";

  const modesServed = (): boolean => {
    const session = sendableOf(link);
    return session !== null && minorOf(session) >= THREAD_MODE_MINOR;
  };

  const deferred = new Set<() => void>();
  const single = (task: () => Promise<void>): (() => void) => {
    let busy = false;
    let again = false;
    const run = (): void => {
      if (closed || !sendable()) {
        return;
      }
      if (feed.scope.get().phase === "opening") {
        deferred.add(run);
        return;
      }
      deferred.delete(run);
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      void task()
        .catch(() => undefined)
        .finally(() => {
          busy = false;
          if (again) {
            again = false;
            run();
          }
        });
    };
    return run;
  };

  const compute = (): void => {
    const cache = feed.cache.get();
    if (cache !== lastCache) {
      lastCache = cache;
      parts = cacheParts(cache, threadId);
      const signature = parts.rounds
        .map((round) => (isTerminalRoundPhase(round.attempt.phase) ? round.attempt.attemptId : ""))
        .join(",");
      if (signature !== ended) {
        ended = signature;
        rereadUsage();
        rereadAttention();
      }
    }
    const finished = new Set<string>();
    for (const round of parts.rounds) {
      for (const attempt of [round.attempt, ...(round.attempts ?? [])]) {
        if (isTerminalRoundPhase(attempt.phase)) {
          finished.add(attempt.attemptId);
        }
      }
    }
    live.retain((entry) => !finished.has(entry.attemptId));
    const stopping = new Set<string>();
    const unresponsive = new Set<string>();
    for (const [attemptId, stop] of stops) {
      if (stop.disposition === "pending" || stop.disposition === "unconfirmed") {
        stopping.add(attemptId);
      }
      if (stop.timedOutAt !== null || stop.disposition === "unconfirmed") {
        unresponsive.add(attemptId);
      }
    }
    const facts = readFacts ?? parts.attention;
    const found = facts === null ? null : reviewOf(facts);
    const review = found === dismissed ? null : found;
    const reading = readThread(parts, {
      inputs: feed.inputs.get(),
      scope: feed.scope.get(),
      usage,
      live: live.entries.get(),
      liveText: live.text,
      more,
      review,
      stopping,
      unresponsive,
      replies,
      attachments,
      window: (instanceId, model) => windowOf(catalog.get(), instanceId, model),
      modeChange: modesServed(),
    });
    live.name(reading.aliases);
    state.set(projectThread(reading.objects, state.get()));
  };

  const schedule = (): void => {
    if (dirty || closed) {
      return;
    }
    dirty = true;
    queueMicrotask(() => {
      dirty = false;
      if (!closed) {
        compute();
      }
    });
  };

  const rereadUsage = single(async () => {
    const read = resultOf(await request("thread.readUsage", { threadId: id }), "threadUsage");
    if (
      usage?.version === undefined ||
      read.version === undefined ||
      read.version >= usage.version
    ) {
      usage = read;
      schedule();
    }
  });

  const rereadAttention = single(async () => {
    if (!attentionServed) {
      return;
    }
    const answer = await receipt(() =>
      link.rpc("attention.read", { threadId: id, selection: { kind: "current" } }),
    );
    if (answer.kind === "rejected" && answer.failure.kind === "unsupported") {
      attentionServed = false;
      readFacts = null;
      schedule();
      return;
    }
    const refused = refusalOf(answer);
    if (refused !== null) {
      throw refused;
    }
    if (answer.kind !== "accepted") {
      throw refuse("err.generic.final");
    }
    readFacts = resultOf(answer.result, "attentionFacts").facts;
    schedule();
  });

  const heard = (message: ControlMessage): void => {
    if (
      message.kind === "thread.usageChanged" &&
      message.threadId === threadId &&
      (usage?.version === undefined || message.version > usage.version)
    ) {
      rereadUsage();
    }
  };

  let linked = sendable();
  const linkChanged = (): void => {
    const now = sendable();
    if (now && !linked) {
      rereadUsage();
      rereadAttention();
    }
    linked = now;
  };

  const stopFeeds = [
    feed.scope.subscribe(() => {
      if (feed.scope.get().phase === "opening") return;
      for (const run of [...deferred]) run();
    }),
    feed.cache.subscribe(schedule),
    feed.scope.subscribe(schedule),
    feed.inputs.subscribe(schedule),
    live.entries.subscribe(schedule),
    catalog.subscribe(schedule),
    link.notices(heard),
    link.state.subscribe(linkChanged),
    link.state.subscribe(schedule),
  ];

  try {
    compute();
  } catch {
    state.set({ ...emptyThread, problem: "err.sync.not_subscribed" });
  }
  rereadUsage();
  rereadAttention();

  const current = (): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      const check = (): boolean => {
        if (closed) {
          reject(refuse("err.sync.not_subscribed"));
          return true;
        }
        const phase = feed.scope.get().phase;
        if (phase === "refused") {
          reject(failed(null));
          return true;
        }
        if (phase === "current") {
          resolve();
          return true;
        }
        return false;
      };
      if (check()) {
        return;
      }
      const stop = feed.scope.subscribe(() => {
        if (check()) {
          stop();
          waits.delete(stop);
        }
      });
      waits.add(stop);
    });

  const cachedThread = (): Thread | null => {
    for (const saved of Object.values(feed.cache.get().rows)) {
      const row = saved.row;
      if (row !== null && row.objectType === "thread" && row.value.id === threadId) {
        return row.value;
      }
    }
    return null;
  };

  const caughtUp = (version: ObjectVersion): Promise<void> =>
    new Promise<void>((resolve) => {
      const reached = (): boolean => {
        const held = cachedThread();
        return held !== null && BigInt(held.version) >= BigInt(version);
      };
      if (closed || reached()) {
        resolve();
        return;
      }
      let stop = (): void => undefined;
      const done = (): void => {
        clearTimeout(timer);
        stop();
        waits.delete(done);
        resolve();
      };
      const timer = setTimeout(done, 5_000);
      stop = feed.cache.subscribe(() => {
        if (reached()) {
          done();
        }
      });
      waits.add(done);
    });

  const setMode = async (mode: PermissionMode): Promise<void> => {
    if (sendableOf(link) === null) {
      throw refuse("local.client.offline");
    }
    if (!modesServed()) {
      throw refuse("err.proto.version_unsupported");
    }
    let thread = cachedThread();
    if (thread === null) {
      throw refuse("err.conv.not_found");
    }
    let answer = await receipt(() =>
      link.rpc("thread.setMode", {
        threadId: id,
        mode,
        baseVersion: thread?.version ?? firstVersion,
      }),
    );
    if (answer.kind === "rejected" && answer.failure.kind === "threadVersionConflict") {
      const based = thread.requestedMode;
      const current = answer.failure.currentVersion;
      await caughtUp(current);
      thread = cachedThread();
      if (
        thread !== null &&
        BigInt(thread.version) >= BigInt(current) &&
        thread.requestedMode === based
      ) {
        const baseVersion = thread.version;
        answer = await receipt(() =>
          link.rpc("thread.setMode", { threadId: id, mode, baseVersion }),
        );
      }
    }
    const refused = refusalOf(answer);
    if (refused !== null) {
      throw refused;
    }
    if (answer.kind !== "accepted") {
      throw refuse("err.generic.final");
    }
    await caughtUp(resultOf(answer.result, "threadModeSet").version);
  };

  const roundOf = (roundId: string): Round => {
    const round = parts.rounds.find((held) => held.id === roundId);
    if (round === undefined) {
      throw refuse("err.turn.not_found");
    }
    return round;
  };

  const queuedRound = (roundId: string): Round => {
    const round = roundOf(roundId);
    if (round.attempt.phase.kind !== "filed") {
      throw refuse("err.turn.not_queued");
    }
    return round;
  };

  const ownRequest = (requestId: string) => parts.requests.find((held) => held.id === requestId);

  const requestTarget = (requestId: string) => {
    const own = ownRequest(requestId);
    if (own !== undefined) {
      return { threadId: id, request: own, target: null };
    }
    for (const descendant of parts.descendants) {
      const found = descendant.requests.find((held) => held.id === requestId);
      if (found !== undefined) {
        return {
          threadId: found.threadId,
          request: found,
          target: descendant.targets.get(found.id) ?? null,
        };
      }
    }
    throw refuse("err.conv.not_found");
  };

  const contentOf = async (input: InputDraft): Promise<InputContent> => {
    const uploaded = [];
    for (const staged of input.attachments) {
      const attachmentId = v.safeParse(AttachmentIdSchema, staged.id);
      if (!attachmentId.success) {
        throw refuse("err.proto.invalid_params");
      }
      let done: Awaited<ReturnType<EnvironmentLink["uploadAttachment"]>>;
      try {
        done = await link.uploadAttachment({
          attachmentId: attachmentId.output,
          target: { kind: "thread", threadId: id },
          mediaType: staged.media,
          bytes: bytesOf(staged.data),
        });
      } catch (error) {
        throw failed(error);
      }
      attachments.set(done.reference.id, { name: staged.name, bytes: staged.bytes, url: null });
      uploaded.push(done.reference);
    }
    const content = v.safeParse(InputContentSchema, {
      text: input.text,
      references: input.mentions.map((path) => ({
        kind: "mention",
        path,
        availability: "available",
      })),
      attachments: uploaded,
    });
    if (!content.success) {
      throw refuse("err.turn.input_invalid");
    }
    return content.output;
  };

  const deliver = async (content: InputContent): Promise<void> => {
    if (
      content.text === "" &&
      content.attachments.length === 0 &&
      content.references.length === 0
    ) {
      throw refuse("err.turn.input_invalid");
    }
    try {
      await link.sendInput(id, content);
    } catch (error) {
      throw failed(error);
    }
  };

  const queueChanged = (result: RequestResult): void => {
    const update = resultOf(result, "queueUpdated").update;
    queueVersion = update.version;
  };

  const reorder = async (roundIds: readonly RoundId[]): Promise<void> => {
    let sentVersion = queueVersion;
    const send = () => {
      sentVersion = queueVersion;
      return receipt(() =>
        link.rpc("input.reorderQueue", {
          threadId: id,
          baseVersion: sentVersion,
          roundIds: [...roundIds],
        }),
      );
    };
    let answer = await send();
    if (
      answer.kind === "rejected" &&
      answer.failure.kind === "queueConflict" &&
      answer.failure.reason === "changed" &&
      answer.failure.roundId === null &&
      answer.failure.currentVersion !== null &&
      answer.failure.currentVersion !== sentVersion
    ) {
      queueVersion = answer.failure.currentVersion;
      answer = await send();
    }
    const refused = refusalOf(answer);
    if (refused !== null) {
      throw refused;
    }
    if (answer.kind === "accepted") {
      queueChanged(answer.result);
    }
  };

  const release = async (): Promise<void> => {
    await request("input.releaseQueue", { threadId: id });
  };

  const stopRound = async (round: Round): Promise<StopResult> => {
    const answer = await receipt(() =>
      link.rpc("round.stop", { threadId: id, attemptId: round.attempt.attemptId }),
    );
    const refused = refusalOf(answer);
    if (refused !== null) {
      throw refused;
    }
    if (answer.kind !== "accepted") {
      throw refuse("err.generic.final");
    }
    const stop =
      answer.result.kind === "stopResult"
        ? answer.result
        : resultOf(
            await request("round.readStop", {
              threadId: id,
              stopCommandId: v.parse(CommandIdSchema, answer.commandId),
            }),
            "stopResult",
          );
    stops.set(round.attempt.attemptId, stop);
    schedule();
    return stop;
  };

  const sendQueuedNow = async (roundId: string): Promise<void> => {
    const round = queuedRound(roundId);
    const current = working(parts);
    if (current !== undefined) {
      const content = contentOfMessage(round, parts);
      if (content === null) {
        throw refuse("err.turn.not_found");
      }
      const steered = await receipt(() =>
        link.rpc("input.steer", {
          threadId: id,
          attemptId: current.attempt.attemptId,
          mode: "insertCurrent",
          content,
        }),
      );
      const unsupported =
        steered.kind === "rejected" &&
        (steered.failure.kind === "unsupported" || steered.failure.kind === "invalidState");
      if (!unsupported) {
        const refused = refusalOf(steered);
        if (refused !== null) {
          throw refused;
        }
        queueChanged(
          await request("input.cancelQueued", {
            threadId: id,
            roundId: round.id,
            baseVersion: round.version,
          }),
        );
        return;
      }
    }
    const session = sendableOf(link);
    if (session !== null && minorOf(session) >= QUEUE_SEND_NOW_MINOR) {
      queueChanged(
        await request("input.sendQueuedNow", {
          threadId: id,
          roundId: round.id,
          baseVersion: round.version,
        }),
      );
      return;
    }
    const waiting = queued(parts);
    if (waiting[0]?.id !== round.id) {
      await reorder([
        round.id,
        ...waiting.flatMap((held) => (held.id === round.id ? [] : [held.id])),
      ]);
    }
    const phase = round.attempt.phase;
    if (phase.kind === "filed" && phase.gate === "held") {
      await release();
    }
  };

  const revert = async (roundId: string, mode: "dialogue" | "both"): Promise<string> => {
    const round = roundOf(roundId);
    const phase = round.attempt.phase;
    if (phase.kind !== "finished") {
      throw refuse("err.conv.rewind_target_invalid");
    }
    const directory = parts.thread?.directory;
    const boundary = {
      roundId: round.id,
      attemptId: round.attempt.attemptId,
      captureId: phase.captureId,
      boundary: "before" as const,
    };
    let target: LinkPayload<"checkpoint.rollback"> | null = null;
    if (directory?.kind === "managedWorktree") {
      target = { threadId: id, worktreeId: directory.worktreeId, ...boundary };
    } else if (directory?.kind === "projectRoot") {
      target = {
        threadId: id,
        directoryId: directory.directoryId,
        generation: directory.generation,
        ...boundary,
      };
    }
    let result: RequestResult;
    if (mode === "both") {
      if (target === null) {
        throw refuse("err.conv.rewind_target_invalid");
      }
      result = await request("checkpoint.rollback", target);
    } else if (target !== null) {
      result = await request("checkpoint.rollbackDialogue", target);
    } else if (directory === undefined) {
      result = await request("checkpoint.rollbackDialogue", {
        threadId: id,
        roundId: round.id,
        attemptId: round.attempt.attemptId,
        worktreeId: null,
        nativeSessionId: phase.root.sessionId,
        nativeRootTurnId: phase.root.id,
        boundary: "before",
      });
    } else {
      throw refuse("err.conv.rewind_target_invalid");
    }
    const rolled = resultOf(result, "checkpointRollback");
    return rolled.draft?.text ?? contentOfMessage(round, parts)?.text ?? "";
  };

  const bindingOf = (requestId: string) => {
    const found = requestTarget(requestId);
    if (found.threadId === id) {
      const round = roundOf(found.request.roundId);
      return {
        owner: found.threadId,
        todo: found.request,
        projectId: parts.thread?.projectId,
        attemptId: round.attempt.attemptId,
        instanceId: executorOf(parts, round.attempt.attemptId),
      };
    }
    if (found.target === null) {
      throw refuse("err.proto.version_unsupported");
    }
    return { owner: found.threadId, todo: found.request, ...found.target };
  };

  const submitSecret = async (requestId: string, secret: string | null): Promise<void> => {
    const { owner, todo, projectId, attemptId, instanceId } = bindingOf(requestId);
    const body = todo.body;
    const route = todo.state.kind === "open" ? todo.state.route : null;
    if (body.kind !== "secret" || route === null || route.kind !== "live") {
      throw refuse("err.turn.input_invalid");
    }
    const target = v.safeParse(SecretTargetSchema, {
      environmentId: link.state.get().environment?.id,
      projectId,
      threadId: owner,
      todoRequestId: todo.id,
      version: todo.version,
      attemptId,
      instanceId,
      sessionId: route.sessionId,
      requestId: route.requestId,
      purpose: body.purpose,
    });
    if (!target.success) {
      throw refuse("err.proto.unavailable");
    }
    const stored = resultOf(
      await accepted(() => link.submitSecret(target.output, secret)),
      "secretReceipt",
    );
    await request("todo.decide", {
      threadId: owner,
      todoRequestId: todo.id,
      decision: { kind: "secret", receiptCommandId: stored.receipt.receiptCommandId },
    });
  };

  const previewSwitch = async (pick: ExecutorPick): Promise<SwitchPreview> => {
    const instance = v.safeParse(ExecutorInstanceIdSchema, pick.instanceId);
    const model = v.safeParse(ChildModelSchema, pick.model);
    if (!instance.success || !model.success) {
      throw refuse("err.proto.invalid_params");
    }
    const finished = parts.rounds.filter((round) => round.attempt.phase.kind === "finished");
    const preview = resultOf(
      await request("thread.previewSession", {
        threadId: id,
        sourceRoundId: finished[finished.length - 1]?.id ?? null,
        targetInstanceId: instance.output,
        model: model.output,
        proposedInput: { text: "", references: [], attachments: [] },
        expectedBinding:
          parts.environmentId === null
            ? null
            : (threadSessionOf(feed.cache.get(), parts.environmentId, id)?.binding ?? null),
      }),
      "sessionTransitionPreview",
    );
    return switchPreviewOf(preview.preview);
  };

  return {
    state,
    live,
    close: () => {
      if (closed) {
        return;
      }
      closed = true;
      for (const stop of stopFeeds) {
        stop();
      }
      for (const stop of waits) {
        stop();
      }
      live.close();
      feed.close();
    },
    older: async () => {
      try {
        await current();
        more = await feed.older();
      } catch (error) {
        throw failed(error);
      }
      schedule();
    },
    send: async (input) => {
      await deliver(await contentOf(input));
    },
    stop: async () => {
      const round = working(parts);
      if (round === undefined) {
        throw refuse("err.turn.not_active");
      }
      await stopRound(round);
    },
    forceStop: async () => {
      const round = working(parts);
      if (round === undefined) {
        throw refuse("err.turn.not_active");
      }
      const stop = stops.get(round.attempt.attemptId) ?? (await stopRound(round));
      resultOf(
        await request("round.forceStop", {
          threadId: id,
          roundId: round.id,
          attemptId: round.attempt.attemptId,
          stopCommandId: stop.stopCommandId,
        }),
        "forceStop",
      );
    },
    decide: async (requestId, decision) => {
      const { threadId: owner, request: todo } = requestTarget(requestId);
      const reply = {
        kind: "approval",
        choiceKey: decision.key,
        decision: decision.decision,
        scope: decision.scope,
      } as const;
      await request("todo.decide", { threadId: owner, todoRequestId: todo.id, decision: reply });
      replies.set(todo.id, reply);
      schedule();
    },
    answer: async (requestId, answers) => {
      const { threadId: owner, request: todo } = requestTarget(requestId);
      const given = answers.map((entry) => ({
        questionKey: entry.key,
        answer: entry.answer,
        ...(entry.selected === undefined || entry.selected.length === 0
          ? {}
          : { selected: [...entry.selected] }),
      }));
      const [first, ...rest] = given;
      if (first === undefined) {
        throw refuse("err.proto.invalid_params");
      }
      await request("todo.answer", {
        threadId: owner,
        todoRequestId: todo.id,
        answers: [first, ...rest],
      });
      replies.set(todo.id, { kind: "question", answers: [first, ...rest] });
      schedule();
    },
    readReply: (requestId) => {
      const known = replyReads.get(requestId);
      if (known !== undefined) {
        return known;
      }
      const read = (async () => {
        const { threadId: owner, request: todo } = requestTarget(requestId);
        if (replies.has(todo.id) || todo.state.kind !== "answered") {
          return;
        }
        const answer = await request("todo.readAnswer", {
          threadId: owner,
          todoRequestId: todo.id,
        });
        if (answer.kind !== "todoAnswerRead" && answer.kind !== "executorAnswerRead") {
          throw refuse("err.generic.final");
        }
        replies.set(todo.id, answer.content);
        schedule();
      })();
      replyReads.set(requestId, read);
      read.catch(() => {
        replyReads.delete(requestId);
      });
      return read;
    },
    submitSecret,
    sendQueuedNow,
    editQueued: async (roundId, text) => {
      const round = queuedRound(roundId);
      const content = contentOfMessage(round, parts);
      if (content === null) {
        throw refuse("err.turn.not_found");
      }
      queueChanged(
        await accepted(() =>
          link.editQueued({
            threadId: id,
            roundId: round.id,
            baseVersion: round.version,
            content: { ...content, text },
          }),
        ),
      );
    },
    cancelQueued: async (roundId) => {
      const round = queuedRound(roundId);
      queueChanged(
        await request("input.cancelQueued", {
          threadId: id,
          roundId: round.id,
          baseVersion: round.version,
        }),
      );
    },
    reorderQueue: async (roundIds) => {
      const waiting = new Map(queued(parts).map((round) => [round.id as string, round.id]));
      const ordered = roundIds.flatMap((roundId) => {
        const known = waiting.get(roundId);
        return known === undefined ? [] : [known];
      });
      if (ordered.length !== roundIds.length) {
        throw refuse("err.queue.changed");
      }
      await reorder(ordered);
    },
    releaseQueue: release,
    revert,
    fork: async (roundId) => {
      const round = roundOf(roundId);
      const forked = resultOf(
        await request("thread.fork", { sourceThreadId: id, sourceRoundId: round.id }),
        "threadForked",
      );
      return forked.fork.targetThreadId;
    },
    toolDetail: async (itemId) => {
      const item = parts.items.find((held) => held.id === itemId && held.kind === "toolActivity");
      if (item === undefined) {
        throw refuse("err.turn.not_found");
      }
      try {
        return projectToolDetail((await link.readActivity(id, item.id)).body);
      } catch (error) {
        throw failed(error);
      }
    },
    cancelChild: async (taskId) => {
      const child = parts.children.find((held) => held.status.taskId === taskId);
      if (child === undefined) {
        throw refuse("err.subagent.child_not_found");
      }
      await request("thread.cancelChild", { threadId: id, taskId: child.status.taskId });
    },
    stopChildren: async () => {
      const session = link.state.get().session;
      if (session.phase === "sendable" && session.authorization.protocolVersion.minor < 9) {
        throw refuse("err.proto.version_unsupported");
      }
      return resultOf(await request("thread.stopChildren", { threadId: id }), "childrenStopped")
        .stopped;
    },
    retry: async (roundId) => {
      const round = roundOf(roundId);
      if (round.attempt.phase.kind === "uncertain") {
        await request("input.resendUnknown", { threadId: id, attemptId: round.attempt.attemptId });
        return;
      }
      const content = contentOfMessage(round, parts);
      if (content === null) {
        throw refuse("err.turn.not_found");
      }
      await deliver(content);
    },
    compact: async (instructions) => {
      await request("thread.compact", { threadId: id, instructions });
    },
    setMode,
    previewSwitch,
    switchSession: async (previewId) => {
      const preview = v.safeParse(SessionPreviewIdSchema, previewId);
      if (!preview.success) {
        throw refuse("err.handoff.preview_stale");
      }
      await request("thread.switchSession", { previewId: preview.output });
    },
    clear: async () => {
      await request("thread.clear", { threadId: id });
    },
    markReviewed: async () => {
      const refused = refusalOf(await receipt(feed.markRead));
      if (refused !== null) {
        throw refused;
      }
      const facts = readFacts ?? parts.attention;
      dismissed = facts === null ? null : reviewOf(facts);
      schedule();
      rereadAttention();
    },
    takeReturned: async (returnedId) => {
      if (!feed.inputs.get().returned.some((held) => held.revision === returnedId)) {
        throw refuse("err.queue.changed");
      }
      try {
        return (await link.recoverInput(id, returnedId)).text;
      } catch (error) {
        throw failed(error);
      }
    },
  };
}

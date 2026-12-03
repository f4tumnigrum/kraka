import * as v from "valibot";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import {
  MessageIdSchema,
  NativeItemIdSchema,
  NativeRequestIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  type AttemptId,
  type ContextOperationObservation,
  type DeliveryId,
  type NativeItemId,
  type NativeRootTurnId,
  type NativeSessionId,
  type ThreadId,
} from "@kraka/protocol";
import type {
  AdapterAttachment,
  AdapterEventEnvelope,
  AdapterEventPayload,
  AdapterCommand,
  AdapterCallResult,
  AdapterJsonValue,
  AdapterRejectedReason,
  InvocationResult,
  CloseReason,
  SessionSetup,
} from "@kraka/environment";
import {
  translateOpenCodeFrame,
  correlate,
  eventAssistant,
  eventSource,
  observeCompaction,
  permissionRules,
  approvalRequest,
  questionRequest,
  endOutcome,
  usageCounters,
} from "./translate";
import type {
  FrozenPrompt,
  OpenCodeBinding,
  OpenCodeEvent,
  OpenCodeHistoryLink,
  OpenCodeHistoryRow,
  OpenCodeNativeFrame,
  OpenCodeState,
  PendingCompaction,
  PromptFile,
} from "./native";
import { deadline, type ServiceOwner } from "./service";
import {
  page,
  linkRows,
  readSse,
  sessionEvent,
  nativeReceipt,
  json,
  sessionInfo,
  compactionReceipt,
  pendingPermission,
  nativeForm,
  modelRef,
  diffList,
  type PendingForm,
} from "./wire";
import { contentKey, recoverHistory, recoveryBufferLimit } from "./recovery";
import { openToolBridge, type ToolBridge } from "./tools-bridge";
import { openCodeEventStatus } from "./native";
type Lease = Awaited<ReturnType<ServiceOwner["borrow"]>>;
type Event = AdapterEventEnvelope<"opencode">;
type Send = Extract<AdapterCommand, { kind: "deliverInput" | "steer" }>;
type Write = { prompt: FrozenPrompt; committed: boolean; buffered: Event[]; command: Send };
type Result = AdapterCallResult<InvocationResult>;
type Request =
  | { kind: "permission"; attemptId: AttemptId; native: v.InferOutput<typeof pendingPermission> }
  | { kind: "form"; attemptId: AttemptId; native: PendingForm };
const uncertain = {
  kind: "rejected",
  reason: "unsafeToRetry",
  message: "OpenCode input could not be confirmed",
} as const;
const denied = (reason: AdapterRejectedReason, message: string | null = null) =>
  ({ kind: "rejected", reason, message }) as const;
const ok = (value: InvocationResult) => ({ kind: "ok", value }) as const;
const hex = (id: string) => id.replaceAll("-", "");
export type SessionFacts = {
  database: string | null;
  local: boolean;
  title: string;
  permission: SessionSetup["permission"];
  linking?: "order" | "fields" | undefined;
};
type Live = {
  started: OpenCodeEvent | null;
  root: NativeRootTurnId | null;
  user: NativeItemId | null;
};

export class OpenCodeSessionHandle {
  readonly family = "opencode";
  readonly controller = new AbortController();
  private readonly writes = new Map<string, Write>();
  private readonly prompts = new Map<string, FrozenPrompt>();
  private state: OpenCodeState;
  private readonly pending: Event[] = [];
  private wake = Promise.withResolvers<void>();
  private stream?: Promise<void>;
  private readonly reportedConflicts = new Set<string>();
  private readonly observations = new Map<
    string,
    { event: OpenCodeEvent; item: Event; lastLink?: OpenCodeHistoryLink }
  >();
  private closing?: Promise<void>;
  private readonly applied = new Set<string>();
  private readonly finals = new Map<string, string>();
  private readonly partials = new Map<string, string>();
  private readonly assistants = new Map<string, NativeItemId>();
  private readonly requests = new Map<string, Request>();
  private readonly waiting = new Map<string, OpenCodeEvent>();
  private readonly tools = new Map<string, { name?: string; input?: AdapterJsonValue }>();
  private live: Live | null = null;
  private readonly diffed = new Set<string>();
  private readonly answered = new Set<string>();
  private recovery: { buffer: OpenCodeEvent[]; overflowed: boolean } | null = null;
  private recovering: Promise<void> = Promise.resolve();
  private generation = 0;
  private serial: Promise<void> = Promise.resolve();
  private bridge: ToolBridge | null = null;
  root: NativeRootTurnId | null = null;
  model: { id: string; variant: string | null } | null = null;
  compaction: PendingCompaction | null = null;
  pendingClear: { deliveryId: DeliveryId; nativeSessionId: NativeSessionId } | null = null;
  constructor(
    readonly lease: Lease,
    readonly binding: OpenCodeBinding,
    readonly attemptId: AttemptId,
    readonly identity: string,
    readonly facts: SessionFacts = {
      database: null,
      local: true,
      title: "",
      permission: { selected: "ask", ceiling: "ask" },
    },
  ) {
    this.state = { lease: identity, binding, prompts: this.prompts, sources: new Map() };
  }
  path(suffix: string, session: string = this.binding.nativeSessionId) {
    return "/api/session/" + encodeURIComponent(session) + suffix;
  }
  private async http(method: string, path: string, body?: unknown, ms = deadline) {
    const response = await this.lease.value.request(
      path,
      {
        method,
        headers: { "x-opencode-directory": this.binding.directory },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      },
      AbortSignal.any([this.controller.signal, AbortSignal.timeout(ms)]),
    );
    const text = await response.text();
    let value: unknown = null;
    try {
      value = text ? JSON.parse(text) : null;
    } catch {}
    return { status: response.status, value };
  }
  private async settle(method: string, path: string, body?: unknown) {
    const { status } = await this.http(method, path, body);
    if (status !== 200 && status !== 204) throw Error("Unexpected OpenCode HTTP status " + status);
  }
  async request(path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
    const { status, value } = await this.http(method, path, body);
    if (status !== 200) throw Error("Unexpected OpenCode HTTP status " + status);
    return value;
  }
  private envelope(eventId: string, payload: AdapterEventPayload): Event {
    return {
      family: "opencode",
      instanceId: this.binding.instanceId,
      sessionId: this.binding.nativeSessionId,
      epoch: this.binding.epoch,
      eventId,
      payload,
    };
  }
  async subscribe() {
    const ready = Promise.withResolvers<void>();
    this.stream = this.read(ready).catch((e) => {
      ready.reject(e);
      this.controller.abort();
      this.wake.resolve();
    });
    await ready.promise;
  }
  private async read(ready: ReturnType<typeof Promise.withResolvers<void>>) {
    let connected = false,
      backoff = 0;
    const signal = this.controller.signal;
    while (!signal.aborted) {
      const handshake = new AbortController(),
        cancel = setTimeout(() => handshake.abort(), deadline);
      try {
        const response = await this.lease.value.request(
          "/api/event",
          {},
          AbortSignal.any([signal, handshake.signal]),
        );
        if (
          response.status !== 200 ||
          !response.body ||
          !response.headers.get("content-type")?.includes("text/event-stream")
        )
          throw Error("OpenCode SSE unavailable");
        let handshaken = false;
        for await (const raw of readSse(response.body)) {
          if (!handshaken) {
            if (raw.type !== "server.connected") throw Error("Missing OpenCode stream greeting");
            clearTimeout(cancel);
            handshaken = true;
            backoff = 0;
            this.generation++;
            if (connected) this.beginRecovery();
            connected = true;
            ready.resolve();
            continue;
          }
          const event = sessionEvent(raw);
          if (
            event &&
            event.data.sessionID === this.binding.nativeSessionId &&
            (!event.location || event.location.directory === this.binding.directory) &&
            (!event.durable || event.durable.aggregateID === event.data.sessionID)
          )
            this.arrive(event);
        }
        if (!handshaken) throw Error("OpenCode stream closed before its greeting");
      } catch (error) {
        if (!connected) throw error;
      } finally {
        clearTimeout(cancel);
      }
      if (signal.aborted) break;
      this.interrupted();
      if (backoff) await delay(backoff, undefined, { signal }).catch(() => {});
      backoff = backoff ? Math.min(8000, backoff * 2) : 1000;
    }
  }
  private run(work: () => Promise<void>) {
    const next = this.serial.then(work).catch(() => {});
    this.serial = next;
    return next;
  }
  private arrive(event: OpenCodeEvent) {
    const recovery = this.recovery;
    if (!recovery) return void this.run(() => this.onEvent(event));
    if (recovery.buffer.length >= recoveryBufferLimit) {
      recovery.buffer.length = 0;
      recovery.overflowed = true;
    } else recovery.buffer.push(event);
  }
  private interrupted() {
    const pending = this.compaction;
    if (!pending) return;
    const result = observeCompaction(pending, { kind: "interrupted", at: Date.now() });
    if (result) this.operation(result, "interrupted:" + this.generation);
  }
  private operation(result: ContextOperationObservation, source: string) {
    this.emit(
      this.envelope(
        JSON.stringify([this.identity, "contextOperation", result.deliveryId, source]),
        {
          kind: "contextOperation",
          result,
        },
      ),
    );
  }
  private beginRecovery() {
    const recovery = { buffer: [] as OpenCodeEvent[], overflowed: false };
    this.recovery = recovery;
    const generation = this.generation;
    this.recovering = this.run(async () => {
      try {
        await this.recover(recovery, generation);
      } finally {
        for (;;) {
          const rest = recovery.buffer.splice(0);
          if (!rest.length) break;
          for (const event of rest) await this.onEvent(event).catch(() => {});
        }
        if (this.recovery === recovery) this.recovery = null;
      }
    });
  }
  recovered() {
    return this.recovering;
  }
  resync() {
    if (!this.recovery) this.beginRecovery();
    return this.recovering;
  }
  restoreRequests() {
    return this.run(() => this.requestsAfterReconnect());
  }
  private async readPage(cursor: string | null) {
    const response = v.parse(
      page,
      await this.request(
        this.path("/message") + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
      ),
    );
    return { rows: response.data, next: response.cursor.next ?? null };
  }
  private async recover(
    recovery: { buffer: OpenCodeEvent[]; overflowed: boolean },
    generation: number,
  ) {
    const merged = await recoverHistory({
      lease: { identity: this.identity, database: this.facts.database, generation },
      binding: this.binding,
      installedCursor: { finals: this.finals, partials: this.partials, events: this.applied },
      readPages: (cursor) => this.readPage(cursor),
      bufferedEvents: () => recovery.buffer.splice(0),
      get overflowed() {
        return recovery.overflowed;
      },
    });
    this.learn(merged.rows);
    this.promote(merged.rows);
    for (const write of this.writes.values())
      if (!write.committed) {
        const found = await this.findReceipt(write.prompt);
        if (found) this.accept(write, found);
      }
    await this.requestsAfterReconnect();
    for (const gap of merged.gaps)
      this.emit(
        this.envelope(JSON.stringify([this.identity, "gap", generation, gap.kind, gap.subject]), {
          kind: "sessionObservation",
          category: "history",
          sourceId: JSON.stringify(["gap", generation, gap.kind, gap.subject]),
          observedAt: Date.now(),
          redactedSummary:
            gap.kind === "delta"
              ? "OpenCode stream gap: streamed progress was missed before the recovered message"
              : gap.kind === "overflow"
                ? "OpenCode stream gap: live events overflowed during recovery"
                : "OpenCode history gap: a persisted page could not be read",
        }),
      );
    for (const item of merged.items) {
      const prompt = item.parentId ? this.prompts.get(item.parentId) : undefined;
      if (!prompt || !item.publish || this.finals.get(item.key) === item.text) continue;
      this.finals.set(item.key, item.text);
      this.deliver(
        this.envelope(JSON.stringify([this.identity, "history", item.key]), {
          kind: "contentDelta",
          attemptId: prompt.attemptId,
          itemId: v.parse(NativeItemIdSchema, item.key),
          role: item.role,
          text: "",
          finalText: item.text,
        }),
      );
    }
    for (const event of merged.events) await this.onEvent(event, merged.rows).catch(() => {});
  }
  private async requestsAfterReconnect() {
    const live = new Set<string>();
    try {
      const { data } = v.parse(
        v.object({ data: v.array(v.unknown()) }),
        await this.request(this.path("/permission")),
      );
      for (const raw of data) {
        const p = v.safeParse(pendingPermission, raw);
        if (!p.success) continue;
        live.add(p.output.id);
        if (!this.requests.has(p.output.id) && !this.waiting.has(p.output.id))
          await this.onEvent({
            id: "pending:" + p.output.id,
            type: "permission.asked",
            data: { ...p.output, id: v.parse(NativeItemIdSchema, p.output.id) },
          });
      }
      const forms = v.parse(
        v.object({ data: v.array(v.unknown()) }),
        await this.request(this.path("/form")),
      );
      for (const raw of forms.data) {
        const f = nativeForm(raw);
        if (!f) continue;
        live.add(f.id);
        if (!this.requests.has(f.id) && !this.waiting.has(f.id))
          await this.onEvent({
            id: "pending:" + f.id,
            type: "form.created",
            data: { ...f, id: v.parse(NativeItemIdSchema, f.id) },
          });
      }
    } catch {
      return;
    }
    for (const [id, request] of this.requests)
      if (!live.has(id)) {
        this.requests.delete(id);
        this.emit(
          this.envelope(JSON.stringify([this.identity, "requestGone", id]), {
            kind: "requestClosed",
            attemptId: request.attemptId,
            requestId: v.parse(NativeRequestIdSchema, id),
          }),
        );
      }
  }
  requestOpen(id: string) {
    return this.requests.has(id) && !this.controller.signal.aborted;
  }
  private emit(event: Event) {
    this.pending.push(event);
    this.wake.resolve();
  }
  private async history() {
    const rows: unknown[] = [];
    let cursor: string | null = null;
    const seen = new Set<string>();
    do {
      const response = await this.readPage(cursor);
      rows.push(...response.rows);
      cursor = response.next;
      if (cursor && seen.has(cursor)) throw Error("Repeated OpenCode history cursor");
      if (cursor) seen.add(cursor);
    } while (cursor);
    return rows;
  }
  private decoded(rows: readonly unknown[]) {
    return linkRows(rows);
  }
  private get ordered() {
    return this.facts.linking === "order";
  }
  private learn(rows: readonly OpenCodeHistoryRow[]) {
    for (const row of rows) {
      if (row.type === "assistant" && row.parentID && this.prompts.has(row.parentID))
        this.assistants.set(row.id, row.parentID);
      const pending = this.compaction;
      if (pending) {
        const result = observeCompaction(pending, { kind: "history", row });
        if (result) {
          this.compaction = null;
          this.operation(result, "history");
        }
      }
    }
  }
  private links(rows: readonly OpenCodeHistoryRow[], e: OpenCodeEvent): OpenCodeHistoryLink[] {
    const links: OpenCodeHistoryLink[] = [];
    const sourceId = eventSource(e),
      assistant = eventAssistant(e);
    const source = { ...this.binding, eventId: e.id, sourceId };
    for (const item of rows) {
      if (!item.parentID || (item.type !== "assistant" && item.type !== "idle")) continue;
      const assistantRow = assistant === item.id && item.type === "assistant";
      const explicit = item.sourceEventID === e.id && item.sourceID === sourceId;
      if (!assistantRow && !explicit) continue;
      const root = explicit && item.executionID;
      links.push({
        source,
        relationship: root
          ? { kind: "root", nativeRootTurnId: v.parse(NativeRootTurnIdSchema, root) }
          : { kind: "item", nativeItemId: item.id },
        userItemId: item.parentID,
      });
    }
    const known = assistant ? this.assistants.get(assistant) : undefined;
    if (assistant && known && !links.length)
      links.push({
        source,
        relationship: { kind: "item", nativeItemId: assistant },
        userItemId: known,
      });
    const live = this.live;
    if (!links.length && live?.root && live.user && e.type.startsWith("session.execution."))
      links.push({
        source,
        relationship: { kind: "root", nativeRootTurnId: live.root },
        userItemId: live.user,
      });
    return links;
  }
  private deliver(event: Event) {
    const payload = event.payload;
    const write =
      "deliveryId" in payload
        ? this.writes.get(payload.deliveryId)
        : payload.kind === "steerRead"
          ? [...this.writes.values()].find((w) => w.prompt.messageId === payload.messageId)
          : "attemptId" in payload
            ? [...this.writes.values()].find(
                (w) => w.prompt.subject === "input" && w.prompt.attemptId === payload.attemptId,
              )
            : undefined;
    if (write && !write.committed) write.buffered.push(event);
    else this.emit(event);
  }
  private needsHistory(e: OpenCodeEvent) {
    if (this.ordered) return false;
    if (e.type.startsWith("session.inbox.")) return this.observations.size > 0;
    const assistant = eventAssistant(e);
    if (assistant && this.assistants.has(assistant))
      return !/\.(delta|progress|started)$/.test(e.type) && this.observations.size > 0;
    return true;
  }
  private async onEvent(e: OpenCodeEvent, known?: readonly OpenCodeHistoryRow[]) {
    const observedAt = Date.now();
    let rows: readonly OpenCodeHistoryRow[] = known ?? [];
    if (!known && this.needsHistory(e)) {
      try {
        rows = this.decoded(await this.history());
      } catch {}
    }
    this.learn(rows);
    this.promote(rows);
    if (await this.compactionEvent(e, observedAt)) {
      this.applied.add(e.id);
      return;
    }
    if (this.ordered && (await this.follow(e, rows))) return;
    const closed =
      e.type === "permission.replied"
        ? e.data.requestID
        : e.type === "form.replied" || e.type === "form.cancelled"
          ? e.data.id
          : undefined;
    if (
      this.ordered &&
      (openCodeEventStatus(e.type)?.status === "ignored" ||
        (closed !== undefined && this.answered.delete(closed)))
    ) {
      this.applied.add(e.id);
      return;
    }
    await this.translateEvent(e, rows, observedAt);
    if (this.ordered && /^session\.execution\.(succeeded|failed|interrupted)$/.test(e.type))
      this.live = null;
  }
  private async follow(e: OpenCodeEvent, rows: readonly OpenCodeHistoryRow[]) {
    const live = this.live;
    if (e.type === "session.execution.started") {
      this.live = { started: e, root: null, user: null };
      this.applied.add(e.id);
      return true;
    }
    if (e.type === "session.inbox.delivered" && live && !live.root && e.data.inboxID) {
      const prompt = this.prompts.get(e.data.inboxID);
      if (prompt) {
        live.root = v.parse(NativeRootTurnIdSchema, prompt.itemId);
        live.user = prompt.itemId;
        const started = live.started;
        live.started = null;
        if (started) await this.translateEvent(started, rows, Date.now());
      }
      return false;
    }
    if (live?.started && /^session\.execution\.(succeeded|failed|interrupted)$/.test(e.type)) {
      const started = live.started;
      live.started = null;
      await this.translateEvent(started, rows, Date.now());
    }
    const assistant = eventAssistant(e);
    if (live?.user && assistant && !this.assistants.has(assistant))
      this.assistants.set(assistant, live.user);
    return false;
  }
  private noteTool(e: OpenCodeEvent) {
    const id = e.data.id;
    if (!id || !e.type.startsWith("session.tool.")) return undefined;
    const prior = this.tools.get(id) ?? {};
    if (e.type === "session.tool.input.started" && e.data.name)
      this.tools.set(id, { ...prior, name: e.data.name });
    if (e.type === "session.tool.called" && e.data.input !== undefined)
      this.tools.set(id, { ...prior, input: e.data.input });
    return this.tools.get(id);
  }
  private async translateEvent(
    e: OpenCodeEvent,
    rows: readonly OpenCodeHistoryRow[],
    observedAt: number,
  ) {
    const assistant = eventAssistant(e);
    const tool = this.noteTool(e);
    const frame: OpenCodeNativeFrame = {
      binding: this.binding,
      lease: this.identity,
      source: { kind: "event", event: e },
      observedAt,
      historyLinks: this.links(rows, e),
      ...(this.root && { root: this.root }),
      requests: new Map([...this.requests].map(([id, r]) => [id, r.attemptId])),
      ...(tool?.name !== undefined && { toolName: tool.name }),
      ...(tool?.input !== undefined && { toolInput: tool.input }),
      ...(assistant &&
        e.data.ordinal !== undefined && {
          contentItemId: v.parse(
            NativeItemIdSchema,
            contentKey(
              assistant,
              e.data.ordinal,
              e.type.startsWith("session.reasoning.") ? "reasoning" : "assistant",
            ),
          ),
        }),
    };
    const result = translateOpenCodeFrame(frame, this.state);
    this.state = result.state;
    this.applied.add(e.id);
    if (result.conflict) {
      if (!this.reportedConflicts.has(e.id)) {
        this.reportedConflicts.add(e.id);
        this.emit(
          this.envelope(JSON.stringify([this.identity, e.id, "protocolError"]), {
            kind: "sessionObservation",
            category: "other",
            sourceId: e.id,
            observedAt,
            redactedSummary: "OpenCode protocolError: conflicting event ID",
          }),
        );
      }
      return;
    }
    for (const item of result.events) {
      const p = item.payload;
      if (p.kind === "sessionObservation") {
        this.observations.set(e.id, { event: e, item });
        if ((e.type === "permission.asked" || e.type === "form.created") && e.data.id)
          this.waiting.set(e.data.id, e);
      }
      if (p.kind === "contentDelta") {
        if (p.finalText !== null) {
          if (this.finals.get(p.itemId) === p.finalText) continue;
          this.finals.set(p.itemId, p.finalText);
        } else this.partials.set(p.itemId, (this.partials.get(p.itemId) ?? "") + p.text);
      }
      if (p.kind === "roundStarted") this.root = p.nativeRootTurnId;
      if (p.kind === "requestOpened") this.track(e, p.attemptId);
      if (p.kind === "requestClosed") this.requests.delete(p.requestId);
      this.deliver(item);
      if (!this.ordered && p.kind === "usageUpdated" && e.data.files?.length && assistant)
        await this.fileChanges(assistant, p.attemptId);
    }
  }
  private promote(rows: readonly OpenCodeHistoryRow[]) {
    for (const observation of this.observations.values()) {
      const { item, event } = observation;
      const links = this.links(rows, event),
        link = links[0];
      const prompt = link && this.prompts.get(link.userItemId);
      if (
        !prompt ||
        !link ||
        links.some((l) => !Bun.deepEquals(l, link)) ||
        Bun.deepEquals(link, observation.lastLink)
      )
        continue;
      this.deliver({
        ...item,
        eventId: JSON.stringify([item.eventId, "link"]),
        payload: {
          kind: "sessionObservationLinked",
          attemptId: prompt.attemptId,
          observation: { eventId: item.eventId, sourceId: link.source.sourceId },
          relationship: link.relationship,
        },
      });
      observation.lastLink = link;
      const waiting = this.waiting.get(event.data.id ?? "");
      if (waiting && link.relationship.kind === "item") {
        this.waiting.delete(event.data.id ?? "");
        this.open(waiting, prompt.attemptId, JSON.stringify([item.eventId, "open"]));
      }
    }
  }
  private track(e: OpenCodeEvent, attemptId: AttemptId) {
    const id = e.data.id;
    if (!id) return;
    if (e.type === "permission.asked") {
      const native = v.safeParse(pendingPermission, e.data);
      if (native.success)
        this.requests.set(id, { kind: "permission", attemptId, native: native.output });
    } else if (e.data.questions)
      this.requests.set(id, {
        kind: "form",
        attemptId,
        native: {
          id,
          sessionID: v.parse(NativeSessionIdSchema, e.data.sessionID),
          questions: [...e.data.questions],
          ...(e.data.source && { source: e.data.source }),
        },
      });
  }
  private open(e: OpenCodeEvent, attemptId: AttemptId, eventId: string) {
    const id = e.data.id;
    if (!id) return;
    const opened =
      e.type === "permission.asked" && e.data.action
        ? approvalRequest({
            action: e.data.action,
            resources: e.data.resources ?? [],
            save: e.data.save,
            source: e.data.source,
          })
        : e.data.questions
          ? questionRequest({ questions: e.data.questions })
          : null;
    if (!opened) return;
    this.track(e, attemptId);
    this.deliver(
      this.envelope(eventId, {
        kind: "requestOpened",
        attemptId,
        requestId: v.parse(NativeRequestIdSchema, id),
        ...opened,
      }),
    );
  }
  private async compactionEvent(e: OpenCodeEvent, observedAt: number) {
    const pending = this.compaction;
    if (!pending || !e.type.startsWith("session.compaction.")) return false;
    if (e.type === "session.compaction.started" && e.data.inputID === pending.inputId) {
      pending.started = true;
      return true;
    }
    if (e.type === "session.compaction.failed" && e.data.inputID === pending.inputId) {
      this.compaction = null;
      const result = observeCompaction(pending, {
        kind: "failed",
        at: e.created ?? observedAt,
        reason: e.data.error?.message ?? e.data.error?.type ?? "operationRejected",
      });
      if (result) this.operation(result, e.id);
      return true;
    }
    if (e.type === "session.compaction.ended" && this.compaction === pending) {
      const summary =
        this.ordered && pending.started ? await this.compactionSummary(pending) : null;
      const result = observeCompaction(
        pending,
        summary !== null
          ? { kind: "ended", at: e.created ?? observedAt, summary }
          : { kind: "sessionEnd", at: observedAt },
      );
      if (result?.state.kind === "completed") this.compaction = null;
      if (result) this.operation(result, e.id);
    }
    return false;
  }
  private async compactionSummary(pending: PendingCompaction) {
    try {
      const { data } = v.parse(
        v.object({
          data: v.looseObject({
            id: v.literal(pending.inputId),
            type: v.literal("compaction"),
            status: v.literal("completed"),
            summary: v.string(),
          }),
        }),
        await this.request(this.path("/message/" + encodeURIComponent(pending.inputId))),
      );
      return data.summary;
    } catch {
      return null;
    }
  }
  private async fileChanges(assistant: NativeItemId, attemptId: AttemptId) {
    if (this.diffed.has(assistant)) return;
    this.diffed.add(assistant);
    try {
      const { data } = v.parse(
        diffList,
        await this.request(this.path("/diff?messageID=" + encodeURIComponent(assistant))),
      );
      for (const [index, file] of data.entries())
        this.deliver(
          this.envelope(JSON.stringify([this.identity, "diff", assistant, index]), {
            kind: "fileChanged",
            itemId: assistant,
            attemptId,
            path: file.path,
            change:
              file.status === "added"
                ? "created"
                : file.status === "renamed"
                  ? "moved"
                  : file.status,
            destination: file.destination ?? null,
            patch: file.patch ?? null,
          }),
        );
    } catch {}
  }
  async *events() {
    while (!this.controller.signal.aborted) {
      const next = this.pending.shift();
      if (next) {
        yield next;
        continue;
      }
      this.wake = Promise.withResolvers<void>();
      await this.wake.promise;
    }
  }
  private frame(prompt: FrozenPrompt, receipt: NonNullable<ReturnType<typeof nativeReceipt>>) {
    return {
      lease: this.identity,
      binding: this.binding,
      observedAt: Date.now(),
      historyLinks: [],
      source: { kind: "http", frozenItemId: prompt.itemId, receipt },
    } satisfies OpenCodeNativeFrame;
  }
  private accept(write: Write, raw: unknown) {
    const receipt = nativeReceipt(raw);
    if (!receipt) return false;
    const f = this.frame(write.prompt, receipt);
    if (!correlate(f, this.state).length) return false;
    const result = translateOpenCodeFrame(f, this.state);
    this.state = result.state;
    if (write.committed) return true;
    write.committed = true;
    if (write.command.kind === "deliverInput") for (const e of result.events) this.emit(e);
    for (const e of write.buffered) this.emit(e);
    write.buffered = [];
    return true;
  }
  private async findReceipt(prompt: FrozenPrompt) {
    const matches = (raw: unknown) => {
      const receipt = nativeReceipt(raw);
      return receipt && correlate(this.frame(prompt, receipt), this.state).length ? receipt : null;
    };
    try {
      const inbox = v.parse(
        v.object({ data: v.array(v.unknown()) }),
        await this.request(this.path("/inbox")),
      );
      for (const row of inbox.data) {
        const match = matches(row);
        if (match) return match;
      }
    } catch {}
    try {
      const response = v.parse(
        v.object({
          data: v.looseObject({
            id: v.literal(prompt.itemId),
            type: v.literal("user"),
            text: v.literal(prompt.text),
          }),
        }),
        await this.request(this.path("/message/" + encodeURIComponent(prompt.itemId))),
      );
      const { id, type, text, files, agents, skills } = response.data;
      return matches({
        id,
        type,
        sessionID: this.binding.nativeSessionId,
        delivery: prompt.delivery ?? "steer",
        payload: {
          text,
          ...(files !== undefined && { files }),
          ...(skills !== undefined && { skills }),
          ...(agents !== undefined && { agents }),
        },
      });
    } catch {
      return null;
    }
  }
  async inspect(c: Extract<AdapterCommand, { kind: "inspect" }>): Promise<Result> {
    const write = this.writes.get(c.deliveryId);
    if (!write || write.prompt.subject !== c.subject || write.prompt.attemptId !== c.attemptId)
      return ok({ kind: "inspection", result: { kind: "unknown" } });
    const found = write.committed || (await this.findReceipt(write.prompt));
    return ok({
      kind: "inspection",
      result: found ? { kind: "found", nativeId: write.prompt.itemId } : { kind: "unknown" },
    });
  }
  private executions(rows: readonly OpenCodeHistoryRow[]) {
    const seen = new Map<string, { parent: NativeItemId; end: OpenCodeHistoryRow | null }>();
    for (const row of rows) {
      if (!row.executionID || !row.parentID) continue;
      const prior = seen.get(row.executionID);
      if (prior && prior.parent !== row.parentID) throw Error("Ambiguous OpenCode execution");
      const end = row.type === "idle" && row.time?.completed !== undefined ? row : null;
      seen.set(row.executionID, { parent: row.parentID, end: end ?? prior?.end ?? null });
    }
    return seen;
  }
  async readHistory(target: NativeRootTurnId | null, deliveryId?: DeliveryId): Promise<Result> {
    try {
      const raw = await this.history();
      if (target === null)
        return ok({ kind: "history", rows: v.parse(v.array(json), raw), next: null });
      const rows = this.decoded(raw);
      const execution = this.executions(rows).get(target);
      let recovered = false;
      const itemId = deliveryId && v.parse(NativeItemIdSchema, "msg_" + hex(deliveryId));
      if (itemId && deliveryId && execution?.parent === itemId && !this.prompts.has(itemId)) {
        this.prompts.set(itemId, {
          itemId,
          deliveryId,
          attemptId: this.attemptId,
          messageId: v.parse(MessageIdSchema, deliveryId),
          subject: "input",
          text: "",
        });
        this.root = target;
        this.learn(rows);
        this.promote(rows);
        recovered = true;
      }
      if (!execution?.end) return ok({ kind: "history", rows: [], next: null });
      const end = execution.end,
        endedAt = end.time?.completed ?? Date.now();
      const type =
        end.outcome === "failed"
          ? "session.execution.failed"
          : end.outcome === "interrupted"
            ? "session.execution.interrupted"
            : "session.execution.succeeded";
      const outcome = endOutcome({
        id: end.id,
        type,
        data: {
          sessionID: this.binding.nativeSessionId,
          reason: end.reason,
          ...(end.outcome === "failed" && {
            error: end.error ?? { type: end.reason ?? "unknown" },
          }),
        },
      });
      this.root = target;
      const bodies: Event[] = [];
      if (recovered && itemId)
        for (const row of rows) {
          if (row.type !== "assistant" || row.parentID !== itemId) continue;
          for (const part of row.parts ?? []) {
            const role =
              part.type === "text" ? "assistant" : part.type === "reasoning" ? "reasoning" : null;
            if (!role || part.final === false) continue;
            const key = contentKey(row.id, part.ordinal, role);
            this.finals.set(key, part.text);
            bodies.push(
              this.envelope(JSON.stringify([this.identity, "history", key]), {
                kind: "contentDelta",
                attemptId: this.attemptId,
                itemId: v.parse(NativeItemIdSchema, key),
                role,
                text: "",
                finalText: part.text,
              }),
            );
          }
        }
      this.pending.unshift(
        ...bodies,
        this.envelope(JSON.stringify([this.identity, "history-end", target]), {
          kind: "roundEnded",
          attemptId: this.attemptId,
          nativeRootTurnId: target,
          endedAt,
          endTimeEvidence: {
            source: "executorReported",
            executorEndedAt: endedAt,
            environmentObservedAt: Date.now(),
          },
          outcome,
        }),
      );
      this.wake.resolve();
      return ok({ kind: "history", rows: v.parse(v.array(json), [end]), next: null });
    } catch {
      return denied("operationRejected", "OpenCode history unavailable");
    }
  }
  private async files(
    attachments: Send["input"]["attachments"],
    carriers: readonly AdapterAttachment[] = [],
  ): Promise<PromptFile[] | null> {
    const files: PromptFile[] = [];
    for (const reference of attachments) {
      const carrier = carriers.find((c) => Bun.deepEquals(c.reference, reference));
      if (!carrier) return null;
      const bytes = await Bun.file(carrier.path)
        .bytes()
        .catch(() => null);
      if (
        !bytes ||
        bytes.length !== carrier.byteLength ||
        new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== carrier.digest
      )
        return null;
      files.push({
        uri: this.facts.local
          ? pathToFileURL(carrier.path).href
          : `data:${carrier.mediaType};base64,${Buffer.from(bytes).toString("base64")}`,
        mime: carrier.mediaType,
      });
    }
    return files;
  }
  async send(c: Send): Promise<Result> {
    if (c.attemptId !== this.attemptId) return denied("invalidState");
    if (c.kind === "steer" && c.mode === "restartCurrent") return denied("unsupported");
    if (c.input.references.length) return denied("unsupported");
    const old = this.writes.get(c.deliveryId);
    if (old)
      return !Bun.deepEquals(old.command, c)
        ? denied("idConflict")
        : old.committed
          ? ok({ kind: "written", deliveryId: c.deliveryId })
          : uncertain;
    const files = await this.files(c.input.attachments, c.carriers);
    if (!files) return denied("invalidState", "Attachment bytes are unavailable or changed");
    const itemId = v.parse(NativeItemIdSchema, "msg_" + hex(c.deliveryId));
    const delivery = c.kind === "steer" && c.mode === "queueNext" ? "queue" : "steer";
    const prompt: FrozenPrompt = {
      itemId,
      attemptId: c.attemptId,
      deliveryId: c.deliveryId,
      messageId: c.input.id,
      text: c.input.text,
      subject: c.kind === "steer" ? "steer" : "input",
      ...(delivery === "queue" && { delivery }),
      ...(files.length && { files }),
    };
    const write: Write = { command: c, prompt, buffered: [], committed: false };
    this.writes.set(c.deliveryId, write);
    this.prompts.set(itemId, prompt);
    const body = { id: itemId, text: c.input.text, delivery, ...(files.length && { files }) };
    try {
      const response = v.parse(
        v.object({ data: v.unknown() }),
        await this.request(this.path("/prompt"), body),
      );
      if (this.accept(write, response.data))
        return ok({ kind: "written", deliveryId: c.deliveryId });
    } catch {}
    const found = await this.findReceipt(prompt);
    if (found && this.accept(write, found))
      return ok({ kind: "written", deliveryId: c.deliveryId });
    return uncertain;
  }
  async stop(c: Extract<AdapterCommand, { kind: "stop" }>): Promise<Result> {
    if (c.attemptId !== this.attemptId || !this.root) return denied("invalidState");
    try {
      const reply = v.parse(
        v.object({ interrupted: v.boolean() }),
        await this.request(this.path("/interrupt"), {}),
      );
      return reply.interrupted
        ? ok({ kind: "written", deliveryId: c.deliveryId })
        : denied("operationRejected", "OpenCode reported no running execution");
    } catch {
      return denied("unsafeToRetry", "OpenCode interrupt could not be confirmed");
    }
  }
  async answer(c: Extract<AdapterCommand, { kind: "deliverAnswer" }>): Promise<Result> {
    const request = this.requests.get(c.requestId);
    if (!request || c.answer.attemptId !== c.attemptId || c.answer.deliveryId !== c.deliveryId)
      return denied("requestExpired");
    if (c.answer.content.kind !== "message" || !c.reply) return denied("unsupported");
    let body: unknown;
    if (request.kind === "permission") {
      const choices = approvalRequest(request.native).approval?.choices ?? [];
      const reply = c.reply;
      if (reply.kind !== "approval" || !choices.some((choice) => Bun.deepEquals(choice, reply)))
        return denied("unsupported");
      if (reply.choiceKey === "session") {
        const { data } = v.parse(sessionInfo, await this.request(this.path("")));
        const rules = [
          ...request.native.resources.map((resource) => ({
            action: request.native.action,
            resource,
            effect: "allow",
          })),
          ...data.permissions,
        ];
        const saved = v.parse(
          sessionInfo,
          await this.request(this.path(""), { permissions: rules }, "PATCH"),
        );
        if (!Bun.deepEquals(saved.data.permissions, rules))
          return denied("operationRejected", "OpenCode did not save the session rule");
      }
      body = { decision: reply.choiceKey === "session" ? "once" : reply.choiceKey };
    } else {
      const reply = c.reply,
        questions = request.native.questions;
      if (reply.kind !== "question" || reply.answers.length !== questions.length)
        return denied("unsupported");
      const answers = new Map(reply.answers.map((a) => [a.questionKey, a.answer]));
      if (
        !questions.every((q) => {
          const a = answers.get(q.key);
          return (
            a !== undefined &&
            (q.custom || !q.options?.length || q.options.some((option) => option.value === a))
          );
        })
      )
        return denied("unsupported");
      body = this.ordered
        ? { answer: Object.fromEntries(answers) }
        : { answers: Object.fromEntries(answers) };
    }
    let status: number;
    try {
      ({ status } = await this.http(
        "POST",
        this.path(`/${request.kind}/${encodeURIComponent(c.requestId)}/reply`),
        body,
      ));
    } catch {
      return denied("unsafeToRetry", "OpenCode answer could not be confirmed");
    }
    if (status === 404) {
      this.requests.delete(c.requestId);
      return denied("requestExpired");
    }
    if (status !== 204) return denied("operationRejected", "OpenCode refused the answer");
    this.requests.delete(c.requestId);
    this.answered.add(c.requestId);
    this.emit(
      this.envelope(JSON.stringify([this.identity, "answer", c.deliveryId]), {
        kind: "deliveryReceived",
        deliveryId: c.deliveryId,
        attemptId: c.attemptId,
        receipt: {
          kind: "answer",
          sessionId: this.binding.nativeSessionId,
          requestId: c.requestId,
        },
      }),
    );
    return ok({ kind: "written", deliveryId: c.deliveryId });
  }
  async setPermission(c: Extract<AdapterCommand, { kind: "setPermission" }>): Promise<Result> {
    const order = ["ask", "edits", "open"];
    if (
      !order.includes(c.selected) ||
      order.indexOf(c.selected) > order.indexOf(this.facts.permission.ceiling)
    )
      return denied("unsupported", "Mode is above this instance's ceiling");
    const rules = permissionRules(c.selected);
    try {
      const { data } = v.parse(
        sessionInfo,
        await this.request(this.path(""), { permissions: rules }, "PATCH"),
      );
      if (!Bun.deepEquals(data.permissions, rules))
        return denied("operationRejected", "OpenCode did not confirm the rules");
    } catch {
      return denied("unsafeToRetry", "OpenCode permission change could not be confirmed");
    }
    this.emit(
      this.envelope(JSON.stringify([this.identity, "permission", c.deliveryId]), {
        kind: "permissionApplied",
        attemptId: this.attemptId,
        effectiveAt: "nextTool",
        toolId: null,
        mode: c.selected,
        enforcement: "native",
      }),
    );
    return ok({ kind: "service", result: { selected: c.selected, effectiveAt: "nextTool" } });
  }
  async applyModel(model: SessionSetup["model"]): Promise<{ id: string; variant: string | null }> {
    const variant = typeof model.options.variant === "string" ? model.options.variant : null;
    if (model.id === "default" && variant === null) {
      this.model ??= { id: "default", variant };
      return this.model;
    }
    if (this.ordered) {
      const slash = model.id.indexOf("/");
      if (slash <= 0) throw Error("OpenCode model IDs name their provider");
      const ref = {
        id: model.id.slice(slash + 1),
        providerID: model.id.slice(0, slash),
        ...(variant !== null && { variant }),
      };
      const { status } = await this.http("POST", this.path("/model"), { model: ref });
      if (status !== 200 && status !== 204) throw Error("OpenCode refused the model");
      const { data } = v.parse(sessionInfo, await this.request(this.path("")));
      const applied = data.model ? modelRef(data.model) : null;
      if (applied?.id !== model.id || applied.variant !== variant)
        throw Error("OpenCode confirmed a different model");
      this.model = applied;
      return applied;
    }
    const reply = v.parse(
      v.object({
        data: v.object({ model: v.object({ id: v.string(), variant: v.nullable(v.string()) }) }),
      }),
      await this.request(this.path("/model"), { modelID: model.id, variant }),
    );
    if (reply.data.model.id !== model.id || reply.data.model.variant !== variant)
      throw Error("OpenCode confirmed a different model");
    this.model = reply.data.model;
    return this.model;
  }
  async changeModel(model: SessionSetup["model"]): Promise<Result> {
    try {
      await this.applyModel(model);
      return ok({ kind: "service", result: { model, effectiveAt: "nextTurn" } });
    } catch (error) {
      return denied(
        "operationRejected",
        error instanceof Error ? error.message : "OpenCode refused the model",
      );
    }
  }
  async quiet() {
    if (this.ordered) {
      const { data } = v.parse(
        v.object({ data: v.record(v.string(), v.unknown()) }),
        await this.request("/api/session/active"),
      );
      return !(this.binding.nativeSessionId in data);
    }
    const reply = v.parse(
      v.object({ data: v.object({ active: v.boolean() }) }),
      await this.request(this.path("/active")),
    );
    return !reply.data.active;
  }
  async fork(target: NativeRootTurnId | null): Promise<Result> {
    try {
      if (!(await this.quiet())) return denied("invalidState", "OpenCode session is running");
      const rows = this.decoded(await this.history());
      let before: NativeItemId | undefined;
      if (target !== null) {
        const execution = this.executions(rows).get(target);
        if (!execution) return denied("notFound", "Round is not in OpenCode history");
        const at = rows.findIndex((row) => row.id === execution.parent);
        before = rows
          .slice(at + 1)
          .find((row) => row.type === "user" && (!this.ordered || row.executionID === row.id))?.id;
      }
      const { data } = v.parse(
        sessionInfo,
        await this.request(this.path("/fork"), before === undefined ? {} : { before }),
      );
      if (
        data.id === this.binding.nativeSessionId ||
        data.location.directory !== this.binding.directory
      )
        return denied("operationRejected", "OpenCode returned a foreign fork");
      return ok({ kind: "nativeBinding", nativeSessionId: data.id });
    } catch {
      return denied("unsafeToRetry", "OpenCode fork could not be confirmed");
    }
  }
  async rewind(
    c: Extract<AdapterCommand, { kind: "rewind" }>,
    mayWrite: () => boolean,
  ): Promise<Result> {
    const outcome = (value: "succeeded" | "failed" | "unknown") =>
      ok({ kind: "rewind", outcome: value });
    const roots = async () => {
      const rows = this.decoded(await this.history());
      return { rows, executions: this.executions(rows) };
    };
    const target = c.roots.slice(0, c.keep);
    const tail = (seen: string[], expected: readonly string[]) =>
      Bun.deepEquals(seen.slice(Math.max(0, seen.length - expected.length)), [...expected]);
    let staged = false;
    try {
      const before = await roots(),
        seen = [...before.executions.keys()];
      if (tail(seen, target) && !c.roots.slice(c.keep).some((root) => before.executions.has(root)))
        return outcome("succeeded");
      if (c.inspectOnly) return outcome("unknown");
      const first = c.roots[c.keep],
        boundary = first === undefined ? undefined : before.executions.get(first)?.parent;
      if (!tail(seen, c.roots) || !boundary || !mayWrite() || !(await this.quiet()))
        return outcome("failed");
      const revertedTo = this.ordered
        ? v.parse(
            v.object({ data: v.object({ messageID: v.string() }) }),
            await this.request(this.path("/revert/stage"), { messageID: boundary, files: false }),
          ).data.messageID
        : v.parse(
            sessionInfo,
            await this.request(this.path("/revert"), { messageID: boundary, files: false }),
          ).data.revert?.messageID;
      staged = true;
      if (revertedTo !== boundary || !mayWrite()) {
        await this.settle("DELETE", this.path("/revert"));
        return outcome("failed");
      }
      await this.settle("POST", this.path("/revert/commit"), {});
      const after = await roots();
      return outcome(
        c.roots.slice(c.keep).some((root) => after.executions.has(root)) ? "unknown" : "succeeded",
      );
    } catch {
      return outcome(staged ? "unknown" : "failed");
    }
  }
  async compact(
    deliveryId: DeliveryId,
    request: { instructions: string | null; threadId?: ThreadId },
  ): Promise<
    AdapterCallResult<{
      kind: "contextOperation";
      result: Extract<ContextOperationObservation, { action: "compact" }>;
    }>
  > {
    if (request.instructions !== null)
      return denied("unsupported", "OpenCode compaction takes no custom instructions");
    const threadId = request.threadId;
    if (!threadId || this.compaction) return denied("invalidState");
    const inputId = "msg_" + hex(deliveryId);
    const pending: PendingCompaction = { inputId, deliveryId, threadId, started: false };
    const accepted = () => {
      return {
        kind: "ok",
        value: {
          kind: "contextOperation",
          result: {
            action: "compact",
            threadId,
            deliveryId,
            state: { kind: "accepted", acceptedAt: Date.now() },
          },
        },
      } as const;
    };
    const matches = (raw: unknown) => {
      const receipt = v.safeParse(compactionReceipt, { data: raw });
      return (
        receipt.success &&
        receipt.output.data.id === inputId &&
        receipt.output.data.sessionID === this.binding.nativeSessionId
      );
    };
    this.compaction = pending;
    try {
      const reply = v.parse(
        v.object({ data: v.unknown() }),
        await this.request(this.path("/compact"), { id: inputId, delivery: "steer" }),
      );
      if (matches(reply.data)) return accepted();
    } catch {}
    try {
      const inbox = v.parse(
        v.object({ data: v.array(v.unknown()) }),
        await this.request(this.path("/inbox")),
      );
      if (inbox.data.some(matches)) return accepted();
    } catch {}
    return denied("unsafeToRetry", "OpenCode compaction receipt could not be confirmed");
  }
  async clear(
    deliveryId: DeliveryId,
    threadId: ThreadId | undefined,
  ): Promise<
    AdapterCallResult<{
      kind: "contextOperation";
      result: Extract<ContextOperationObservation, { action: "clear" }>;
    }>
  > {
    if (!threadId) return denied("invalidState");
    const nativeSessionId = v.parse(NativeSessionIdSchema, "ses_" + hex(deliveryId));
    this.pendingClear = { deliveryId, nativeSessionId };
    try {
      const current = v.parse(sessionInfo, await this.request(this.path("")));
      const verify = (raw: unknown) => {
        const { data } = v.parse(sessionInfo, raw);
        return (
          data.id === nativeSessionId &&
          data.location.directory === this.binding.directory &&
          Bun.deepEquals(data.permissions, current.data.permissions)
        );
      };
      const existing = await this.http("GET", this.path("", nativeSessionId));
      if (existing.status === 200) {
        if (!verify(existing.value))
          return denied("idConflict", "The allocated OpenCode session belongs to another target");
      } else if (existing.status !== 404) return denied("unsafeToRetry");
      else if (
        !verify(
          await this.request("/api/session", {
            id: nativeSessionId,
            title: this.facts.title,
            location: { directory: this.binding.directory },
            permissions: current.data.permissions,
          }),
        )
      )
        return denied("operationRejected", "OpenCode returned a different session");
    } catch {
      return denied("unsafeToRetry", "OpenCode session creation could not be confirmed");
    }
    return {
      kind: "ok",
      value: {
        kind: "contextOperation",
        result: {
          action: "clear",
          threadId,
          deliveryId,
          state: { kind: "completed", completedAt: Date.now(), nativeSessionId },
        },
      },
    };
  }
  async provideTools(
    tools: readonly { name: string; configuration: AdapterJsonValue }[],
  ): Promise<Result> {
    if (!this.facts.local)
      return denied("unsupported", "A remote OpenCode service cannot reach this environment");
    const bridge = openToolBridge(tools);
    if (!bridge) return denied("unsupported", "Unknown tool configuration");
    this.bridge?.close();
    this.bridge = bridge;
    const missing = (registered: false | null) =>
      ok({ kind: "service", result: { registered, connection: null, tools: [] } });
    try {
      if (this.ordered) {
        const where = "?location[directory]=" + encodeURIComponent(this.binding.directory);
        const config = { type: "remote", url: bridge.url, headers: bridge.headers, oauth: false };
        const put = await this.http(
          "PUT",
          "/api/experimental/mcp/" + encodeURIComponent(bridge.name) + where,
          { config },
        );
        const listed = v.safeParse(
          v.object({
            data: v.array(
              v.looseObject({ name: v.string(), status: v.looseObject({ status: v.string() }) }),
            ),
          }),
          put.status === 204 || put.status === 200
            ? (await this.http("GET", "/api/mcp" + where)).value
            : null,
        );
        const server = listed.success
          ? listed.output.data.find((entry) => entry.name === bridge.name)
          : undefined;
        if (!server) {
          bridge.close();
          this.bridge = null;
          return missing(false);
        }
        return ok({
          kind: "service",
          result: {
            registered: true,
            connection: server.status.status,
            tools: tools.map((t) => t.name),
          },
        });
      }
      const { status, value } = await this.http("POST", "/api/experimental/mcp", {
        name: bridge.name,
        config: { type: "remote", url: bridge.url, headers: bridge.headers },
      });
      const reply = v.safeParse(
        v.object({ data: v.object({ name: v.literal(bridge.name), status: v.string() }) }),
        value,
      );
      if (status !== 200 || !reply.success) {
        bridge.close();
        this.bridge = null;
        return missing(false);
      }
      return ok({
        kind: "service",
        result: {
          registered: true,
          connection: reply.output.data.status,
          tools: tools.map((t) => t.name),
        },
      });
    } catch {
      return missing(null);
    }
  }
  async usage(kind: "usage" | "cost"): Promise<Result> {
    try {
      const { data } = v.parse(
        v.object({
          data: v.object({
            id: NativeSessionIdSchema,
            cost: v.optional(v.number()),
            tokens: v.optional(
              v.object({
                input: v.optional(v.number()),
                output: v.optional(v.number()),
                reasoning: v.optional(v.number()),
                cache: v.optional(
                  v.object({ read: v.optional(v.number()), write: v.optional(v.number()) }),
                ),
              }),
            ),
          }),
        }),
        await this.request(this.path("")),
      );
      if (kind === "cost")
        return ok({
          kind: "service",
          result: {
            scope: "session",
            nativeSessionId: data.id,
            amounts:
              data.cost === undefined
                ? []
                : [{ amount: data.cost, currency: "USD", priceSource: "reported" }],
          },
        });
      return ok({
        kind: "service",
        result: {
          scope: "session",
          nativeSessionId: data.id,
          counters: usageCounters(data.tokens),
        },
      });
    } catch {
      return denied("operationRejected", "OpenCode session totals unavailable");
    }
  }
  close(reason: CloseReason) {
    this.closing ??= (async () => {
      this.controller.abort();
      this.wake.resolve();
      this.bridge?.close();
      await this.stream;
      await this.lease.release(reason === "shutdown");
    })();
    return this.closing;
  }
}

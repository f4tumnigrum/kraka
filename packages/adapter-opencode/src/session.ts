import * as v from "valibot";
import { setTimeout as delay } from "node:timers/promises";
import { NativeItemIdSchema, type AttemptId } from "@kraka/protocol";
import type {
  AdapterEventEnvelope,
  AdapterCommand,
  AdapterCallResult,
  InvocationResult,
  CloseReason,
} from "@kraka/environment";
import { translateOpenCodeFrame, correlate } from "./translate";
import type {
  FrozenPrompt,
  OpenCodeBinding,
  OpenCodeEvent,
  OpenCodeHistoryLink,
  OpenCodeNativeFrame,
  OpenCodeState,
} from "./native";
import { deadline, type ServiceOwner } from "./service";
import { page, projection, readSse, sessionEvent, nativeReceipt, json } from "./wire";
type Lease = Awaited<ReturnType<ServiceOwner["borrow"]>>;
type Event = AdapterEventEnvelope<"opencode">;
type Send = Extract<AdapterCommand, { kind: "deliverInput" | "steer" }>;
type Write = { prompt: FrozenPrompt; committed: boolean; buffered: Event[]; command: Send };
const uncertain = {
  kind: "rejected",
  reason: "unsafeToRetry",
  message: "OpenCode input could not be confirmed",
} as const;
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
  constructor(
    readonly lease: Lease,
    readonly binding: OpenCodeBinding,
    readonly attemptId: AttemptId,
    readonly identity: string,
  ) {
    this.state = { lease: identity, binding, prompts: this.prompts, sources: new Map() };
  }
  path(suffix: string) {
    return "/api/session/" + encodeURIComponent(this.binding.nativeSessionId) + suffix;
  }
  async request(path: string, body?: unknown) {
    const response = await this.lease.value.request(
      path,
      {
        method: body === undefined ? "GET" : "POST",
        headers: { "x-opencode-directory": this.binding.directory },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      },
      AbortSignal.any([this.controller.signal, AbortSignal.timeout(deadline)]),
    );
    if (response.status !== 200) throw Error("Unexpected OpenCode HTTP status " + response.status);
    return (await response.json()) as unknown;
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
            connected = true;
            backoff = 0;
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
            await this.onEvent(event);
        }
        if (!handshaken) throw Error("OpenCode stream closed before its greeting");
      } catch (error) {
        if (!connected) throw error;
      } finally {
        clearTimeout(cancel);
      }
      if (signal.aborted) break;
      if (backoff) await delay(backoff, undefined, { signal });
      backoff = backoff ? Math.min(8000, backoff * 2) : 1000;
    }
  }
  private emit(event: Event) {
    this.pending.push(event);
    this.wake.resolve();
  }
  private async history() {
    const rows: unknown[] = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    do {
      const response = v.parse(
        page,
        await this.request(
          this.path("/message") + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
        ),
      );
      rows.push(...response.data);
      cursor = response.cursor.next;
      if (cursor && seen.has(cursor)) throw Error("Repeated OpenCode history cursor");
      if (cursor) seen.add(cursor);
    } while (cursor);
    return rows;
  }
  private links(rows: readonly unknown[], e: OpenCodeEvent): OpenCodeHistoryLink[] {
    const links: OpenCodeHistoryLink[] = [];
    const sourceId = e.data.assistantMessageID ?? e.data.inboxID ?? e.id;
    for (const row of rows) {
      const known = v.safeParse(projection, row);
      if (!known.success) continue;
      const item = known.output;
      const assistant = e.data.assistantMessageID === item.id && item.type === "assistant";
      const explicit = item.sourceEventID === e.id && item.sourceID === sourceId;
      if (!assistant && !explicit) continue;
      const relationship =
        explicit && item.executionID
          ? { kind: "root" as const, nativeRootTurnId: item.executionID }
          : { kind: "item" as const, nativeItemId: item.id };
      links.push({
        source: { ...this.binding, eventId: e.id, sourceId },
        relationship,
        userItemId: item.parentID,
      });
    }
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
  private async onEvent(e: OpenCodeEvent) {
    const observedAt = Date.now();
    let rows: unknown[] = [];
    if (this.observations.size || !e.type.startsWith("session.inbox.")) {
      try {
        rows = await this.history();
      } catch {
        /* Missing history leaves session evidence intact. */
      }
    }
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
    }
    const frame: OpenCodeNativeFrame = {
      binding: this.binding,
      lease: this.identity,
      source: { kind: "event", event: e },
      observedAt,
      historyLinks: this.links(rows, e),
      ...(e.data.assistantMessageID &&
        e.data.ordinal !== undefined && {
          contentItemId: v.parse(
            NativeItemIdSchema,
            JSON.stringify([e.data.assistantMessageID, e.data.ordinal, e.type.split(".")[1]]),
          ),
        }),
    };
    const result = translateOpenCodeFrame(frame, this.state);
    this.state = result.state;
    if (result.conflict) {
      if (!this.reportedConflicts.has(e.id)) {
        this.reportedConflicts.add(e.id);
        this.emit({
          family: "opencode",
          instanceId: this.binding.instanceId,
          sessionId: this.binding.nativeSessionId,
          epoch: this.binding.epoch,
          eventId: JSON.stringify([this.identity, e.id, "protocolError"]),
          payload: {
            kind: "sessionObservation",
            category: "other",
            sourceId: e.id,
            observedAt,
            redactedSummary: "OpenCode protocolError: conflicting event ID",
          },
        });
      }
      return;
    }
    for (const item of result.events) {
      if (item.payload.kind === "sessionObservation")
        this.observations.set(e.id, { event: e, item });
      this.deliver(item);
    }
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
  private async findReceipt(prompt: FrozenPrompt) {
    const matches = (raw: unknown) => {
      const receipt = nativeReceipt(raw);
      if (!receipt) return null;
      const frame: OpenCodeNativeFrame = {
        lease: this.identity,
        binding: this.binding,
        observedAt: Date.now(),
        historyLinks: [],
        source: { kind: "http", frozenItemId: prompt.itemId, receipt },
      };
      return correlate(frame, this.state).length ? receipt : null;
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
    } catch {
      /* A promoted user item may still be present in history. */
    }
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
        delivery: "steer",
        payload: { text, files, skills, agents },
      });
    } catch {
      return null;
    }
  }
  async inspect(
    c: Extract<AdapterCommand, { kind: "inspect" }>,
  ): Promise<AdapterCallResult<InvocationResult>> {
    const write = this.writes.get(c.deliveryId);
    if (!write || write.prompt.subject !== c.subject || write.prompt.attemptId !== c.attemptId)
      return { kind: "ok", value: { kind: "inspection", result: { kind: "unknown" } } };
    const found = write.committed || (await this.findReceipt(write.prompt));
    return {
      kind: "ok",
      value: {
        kind: "inspection",
        result: found ? { kind: "found", nativeId: write.prompt.itemId } : { kind: "unknown" },
      },
    };
  }
  async readHistory(): Promise<AdapterCallResult<InvocationResult>> {
    try {
      return {
        kind: "ok",
        value: { kind: "history", rows: v.parse(v.array(json), await this.history()), next: null },
      };
    } catch {
      return {
        kind: "rejected",
        reason: "operationRejected",
        message: "OpenCode history unavailable",
      };
    }
  }
  async send(c: Send): Promise<AdapterCallResult<InvocationResult>> {
    if (c.attemptId !== this.attemptId)
      return { kind: "rejected", reason: "invalidState", message: null };
    if (
      (c.kind === "steer" && c.mode !== "insertCurrent") ||
      c.input.attachments.length ||
      c.input.references.length
    )
      return { kind: "rejected", reason: "unsupported", message: null };
    const old = this.writes.get(c.deliveryId);
    if (old)
      return !Bun.deepEquals(old.command, c)
        ? { kind: "rejected", reason: "idConflict", message: null }
        : old.committed
          ? { kind: "ok", value: { kind: "written", deliveryId: c.deliveryId } }
          : uncertain;
    const itemId = v.parse(NativeItemIdSchema, "msg_" + c.deliveryId.replaceAll("-", ""));
    const prompt: FrozenPrompt = {
      itemId,
      attemptId: c.attemptId,
      deliveryId: c.deliveryId,
      messageId: c.input.id,
      text: c.input.text,
      subject: c.kind === "steer" ? "steer" : "input",
    };
    const write: Write = { command: c, prompt, buffered: [], committed: false };
    this.writes.set(c.deliveryId, write);
    this.prompts.set(itemId, prompt);
    const body = { id: itemId, text: c.input.text, delivery: "steer" };
    const frame = (
      receipt: NonNullable<ReturnType<typeof nativeReceipt>>,
    ): OpenCodeNativeFrame => ({
      lease: this.identity,
      binding: this.binding,
      observedAt: Date.now(),
      historyLinks: [],
      source: { kind: "http", frozenItemId: itemId, receipt },
    });
    const accept = (raw: unknown) => {
      const receipt = nativeReceipt(raw);
      if (!receipt) return false;
      const f = frame(receipt);
      if (!correlate(f, this.state).length) return false;
      const result = translateOpenCodeFrame(f, this.state);
      this.state = result.state;
      write.committed = true;
      // A steer's HTTP result is persisted as submitted. Only its inboxID event proves a read.
      if (c.kind === "deliverInput") for (const e of result.events) this.emit(e);
      for (const e of write.buffered) this.emit(e);
      write.buffered = [];
      return true;
    };
    try {
      const response = v.parse(
        v.object({ data: v.unknown() }),
        await this.request(this.path("/prompt"), body),
      );
      if (accept(response.data))
        return { kind: "ok", value: { kind: "written", deliveryId: c.deliveryId } };
    } catch {
      /* A lost response can still have committed the frozen item. */
    }
    const found = await this.findReceipt(prompt);
    if (found && accept(found))
      return { kind: "ok", value: { kind: "written", deliveryId: c.deliveryId } };
    return uncertain;
  }
  close(reason: CloseReason) {
    this.closing ??= (async () => {
      this.controller.abort();
      this.wake.resolve();
      await this.stream;
      await this.lease.release(reason === "shutdown");
    })();
    return this.closing;
  }
}

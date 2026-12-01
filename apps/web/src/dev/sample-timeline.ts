import {
  type ApprovalData,
  type Conversation,
  type Frame,
  type InputPart,
  type InputView,
  type ItemData,
  type Language,
  type QuestionData,
  type SubagentData,
  type TextView,
  type TimelineEvent,
  type ToolItem,
  type TurnData,
  type WireRow,
  utf8Index,
  utf8Length,
} from "@kraka/interface-core";
import {
  approvalBeats,
  liveScript,
  questionBeats,
  replies,
  scriptsFor,
  type Beat,
} from "./scripts";

export interface Timers {
  readonly set: (run: () => void, ms: number) => unknown;
  readonly clear: (handle: unknown) => void;
}

export interface TimelineFeed {
  readonly close: () => void;
  readonly older: () => Promise<void>;
}

export interface TimelineSampleOptions {
  readonly now: number;
  readonly language: Language;
  readonly conversation: (conv_id: string) => Conversation | undefined;
  readonly ended: (conv_id: string) => void;
  readonly turns?: ReadonlyMap<string, number>;
  readonly timers?: Timers;
  readonly pace?: number;
  readonly window?: number;
}

export interface SampleTimelines {
  readonly open: (
    conv_id: string,
    deliver: (events: readonly TimelineEvent[]) => void,
  ) => TimelineFeed;
  readonly admit: (
    conv_id: string,
    input: readonly InputPart[],
    cause?: string,
  ) => number | undefined;
  readonly perform: (conv_id: string, turn?: number) => void;
  readonly interrupt: (conv_id: string) => void;
  readonly halted: (conv_id: string) => void;
  readonly rows: (conv_id: string) => readonly WireRow[];
}

const tick = 40;
const chunk = 4096;
const segment = 40_960;
const previewBytes = 2048;
const minute = 60_000;

export const realTimers: Timers = {
  set: (run, ms) => globalThis.setTimeout(run, ms),
  clear: (handle) => {
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
  },
};

function preview(text: string): TextView {
  const bytes = utf8Length(text);
  return bytes <= previewBytes
    ? { text, bytes }
    : { text: text.slice(0, utf8Index(text, previewBytes - 3)), bytes };
}

function segmentsOf(text: string): readonly string[] {
  if (utf8Length(text) <= segment) {
    return [text];
  }
  const parts: string[] = [];
  let rest = text;
  while (rest !== "") {
    const cut = utf8Length(rest) <= segment ? rest.length : utf8Index(rest, segment - 3);
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  return parts;
}

function hash(text: string): number {
  let value = 2166136261;
  for (let at = 0; at < text.length; at += 1) {
    value = Math.imul(value ^ text.charCodeAt(at), 16777619);
  }
  return value >>> 0;
}

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

interface Turn {
  readonly seq: number;
  ord: number;
  readonly input: string;
  data: TurnData;
  attempt: number;
  index: number;
  observed: number;
  outputTokens: number;
  toolCalls: number;
  readonly cleanup: Map<string, () => void>;
}

interface OpenBlock {
  readonly turn: number;
  readonly kind: string;
  sent: string;
  covered: number;
}

interface Feed {
  readonly deliver: (events: readonly TimelineEvent[]) => void;
  floor: number;
}

type Pause = number | "hold";

type Loose<T> = T extends unknown
  ? Omit<T, "src" | "origin" | "ts_ms" | "fallback" | "turn_seq">
  : never;

class Log {
  seq = 0;
  at: number;
  step: number;
  live = false;
  unit = 0;
  readonly rows = new Map<string, WireRow>();
  readonly feeds = new Set<Feed>();
  readonly blocks = new Map<string, OpenBlock>();
  readonly turns: Turn[] = [];
  readonly conts = new Map<string, number>();
  readonly observed: boolean;
  readonly id: string;
  #batch: TimelineEvent[] = [];

  constructor(conversation: Conversation, start: number) {
    this.id = conversation.conv_id;
    this.observed = conversation.executor !== "kernel";
    this.at = start;
    this.step = 1500;
  }

  next(): number {
    this.seq += 1;
    this.at = this.live ? Date.now() : this.at + this.step;
    return this.seq;
  }

  base(turn: number | undefined, at: number) {
    return {
      ...(turn === undefined ? {} : { turn_seq: turn }),
      src: { log_id: this.id, seq: at },
      origin: this.observed ? ("observed" as const) : ("kernel" as const),
      ts_ms: this.at,
      fallback: { label: "", text: "", level: "info" as const },
    };
  }

  put(row: Omit<WireRow, "rev">): void {
    const stored: WireRow = { ...row, rev: this.next() };
    this.rows.set(`${row.type}:${row.key}`, stored);
    if (this.feeds.size > 0) {
      const last = this.#batch.at(-1);
      if (last?.kind === "rows") {
        this.#batch[this.#batch.length - 1] = { kind: "rows", rows: [...last.rows, stored] };
      } else {
        this.#batch.push({ kind: "rows", rows: [stored] });
      }
    }
  }

  remove(type: string, key: string): void {
    if (this.rows.delete(`${type}:${key}`) && this.feeds.size > 0) {
      this.#batch.push({ kind: "rows", rows: [{ type, key, rev: this.next(), deleted: true }] });
    }
  }

  item(
    key: string,
    ord: number,
    turn: number | undefined,
    data: Loose<ItemData>,
    more: Partial<WireRow> = {},
  ): void {
    const before = this.rows.get(`item:${key}`)?.data as
      | { src?: unknown; ts_ms?: unknown }
      | undefined;
    const base = this.base(turn, Number(key) || ord);
    const kept =
      before?.src === undefined ? base : { ...base, src: before.src, ts_ms: before.ts_ms };
    this.put({ type: "item", key, ord, data: { ...kept, ...data }, ...more });
  }

  whole(key: string, ord: number, text: string): TextView {
    const parts = segmentsOf(text);
    const held = this.conts.get(key) ?? 0;
    for (let n = 1; n < parts.length; n += 1) {
      const id = `${key}+${String(n)}`;
      const before = this.rows.get(`item:${id}`)?.data as { text?: string } | undefined;
      if (before?.text !== parts[n]) {
        this.put({
          type: "item",
          key: id,
          ord,
          data: { kind: "cont", of: key, n, text: parts[n] ?? "" },
        });
      }
    }
    for (let n = parts.length; n <= held; n += 1) {
      this.remove("item", `${key}+${String(n)}`);
    }
    this.conts.set(key, parts.length - 1);
    const bytes = utf8Length(text);
    return parts.length > 1
      ? { text: parts[0] ?? "", bytes, parts: parts.length }
      : { text, bytes };
  }

  frame(frame: Frame): void {
    if (this.feeds.size > 0) {
      this.#batch.push({ kind: "frame", frame });
    }
  }

  flush(): void {
    if (this.#batch.length === 0) {
      return;
    }
    const events = this.#batch;
    this.#batch = [];
    for (const feed of [...this.feeds]) {
      feed.deliver(events);
    }
  }

  turnRow(turn: Turn): void {
    this.put({
      type: "turn",
      key: String(turn.seq),
      ord: turn.ord,
      ...(turn.data.state === "ended" ? {} : { pin: true }),
      data: turn.data,
    });
  }
}

function inputViews(log: Log, input: readonly InputPart[], at: number): InputView[] {
  return input.map((part, index): InputView => {
    switch (part.kind) {
      case "text":
        return { type: "text", text: preview(part.text) };
      case "file_ref":
        return {
          type: "file_ref",
          path: part.path,
          name: part.path.split("/").at(-1) ?? part.path,
        };
      case "image":
      case "attachment":
        return {
          type: part.kind,
          ...(part.name === undefined ? {} : { name: part.name }),
          ref: {
            via: { log_id: log.id, seq: at },
            pointer: `/input/${String(index)}/blob`,
            bytes: Math.floor((part.data.length * 3) / 4),
            ...(part.media === undefined ? {} : { media: part.media }),
          },
        };
    }
  });
}

function displayOf(beat: Extract<Beat, { do: "tool" }>): NonNullable<ToolItem["display"]> {
  if (beat.display !== undefined) {
    return beat.display;
  }
  const path = typeof beat.input["path"] === "string" ? beat.input["path"] : undefined;
  const command = typeof beat.input["command"] === "string" ? beat.input["command"] : undefined;
  switch (beat.name) {
    case "read_file":
      return { kind: "read", ...(path === undefined ? {} : { paths: [path] }) };
    case "edit_file":
    case "write_file":
      return { kind: "edit", ...(path === undefined ? {} : { paths: [path] }) };
    case "shell":
      return { kind: "execute", ...(command === undefined ? {} : { command }) };
    default:
      return { kind: "other", title: beat.name };
  }
}

export function sampleTimelines(options: TimelineSampleOptions): SampleTimelines {
  const timers = options.timers ?? realTimers;
  const pace = options.pace ?? 420;
  const size = options.window ?? 160;
  const scripts = scriptsFor(options.language);
  const answers = replies(options.language);
  const logs = new Map<string, Log>();
  const running = new Map<
    string,
    { gen: Generator<Pause, void, void>; timer: unknown; turn: Turn }
  >();
  const noise = random(7);

  const admitTurn = (log: Log, input: readonly InputPart[], cause?: string): Turn => {
    const seq = (log.turns.at(-1)?.seq ?? 0) + 1;
    const ord = log.next();
    const turn: Turn = {
      seq,
      ord,
      input: `in${String(seq)}`,
      data: {
        turn_seq: seq,
        state: "queued",
        initiator: cause === undefined ? "user" : "system",
        ...(cause === undefined ? {} : { cause: { kind: cause } }),
        mode: "normal",
        admitted_ts_ms: log.at,
      },
      attempt: 0,
      index: 0,
      observed: 0,
      outputTokens: 0,
      toolCalls: 0,
      cleanup: new Map(),
    };
    log.turns.push(turn);
    log.turnRow(turn);
    log.item(
      turn.input,
      ord,
      seq,
      {
        kind: "user_input",
        initiator: turn.data.initiator,
        ...(cause === undefined ? {} : { cause: { kind: cause } }),
        parts: inputViews(log, input, ord),
      },
      { pin: true },
    );
    return turn;
  };

  const startTurn = (log: Log, turn: Turn): void => {
    const ord = log.next();
    turn.ord = ord;
    turn.data = {
      ...turn.data,
      state: "running",
      started_ts_ms: log.at,
      substate: "waiting_model",
    };
    log.turnRow(turn);
    const input = log.rows.get(`item:${turn.input}`);
    if (input !== undefined) {
      log.put({ type: "item", key: turn.input, ord, data: input.data });
    }
  };

  const update = (log: Log, turn: Turn, patch: Partial<TurnData>): void => {
    const next: { -readonly [K in keyof TurnData]: TurnData[K] } = { ...turn.data, ...patch };
    if (!("waiting_on" in patch)) {
      delete next.waiting_on;
    }
    turn.data = next;
    log.turnRow(turn);
  };

  const endTurn = (log: Log, turn: Turn, outcome: "completed" | "interrupted" | "failed"): void => {
    const next: { -readonly [K in keyof TurnData]: TurnData[K] } = {
      ...turn.data,
      state: "ended",
      terminal: true,
      outcome,
      ended_ts_ms: log.at,
      usage: {
        input_tokens: 18_400 + turn.seq * 610,
        output_tokens: Math.max(1, Math.round(turn.outputTokens)),
        tool_calls: turn.toolCalls,
        basis: log.observed ? "reported" : "exact",
      },
      can_rollback: { ok: outcome === "completed" },
      can_diff: { ok: true },
    };
    delete next.substate;
    delete next.waiting_on;
    delete next.step;
    if (outcome === "interrupted") {
      next.reason = "user";
    }
    if (outcome === "failed") {
      next.error = {
        code: 4203,
        name: "provider.overloaded",
        message: "The provider is overloaded.",
        retryable: true,
      };
    }
    turn.data = next;
    log.turnRow(turn);
  };

  const park = (log: Log, turn: Turn, outcome: "interrupted" | "failed", held: boolean): void => {
    const ord = log.next();
    log.item(String(ord), ord, turn.seq, {
      kind: "parking",
      outcome,
      ...(outcome === "interrupted" ? { reason: "user" as const } : {}),
      ...(turn.data.error === undefined ? {} : { error: turn.data.error }),
      stop_evidence: "confirmed",
      queue_held: held,
    });
  };

  function* streamText(
    log: Log,
    turn: Turn,
    kind: "assistant_text" | "reasoning",
    text: string,
    live: boolean,
  ): Generator<Pause, void, void> {
    turn.attempt += turn.index === 0 ? 1 : 0;
    const index = turn.index;
    turn.index += 1;
    turn.outputTokens += text.length / 4;
    const attempt = { step_seq: turn.attempt, attempt_seq: turn.attempt, index };
    const content = (state: "streaming" | "done" | "incomplete") =>
      log.observed ? { state } : { state, attempt };
    const write = (
      key: string,
      ord: number,
      state: "streaming" | "done" | "incomplete",
      shown: string,
      more: Partial<WireRow>,
    ) => {
      const view = log.whole(key, ord, shown);
      log.item(
        key,
        ord,
        turn.seq,
        kind === "reasoning"
          ? { kind, ...content(state), text: view, form: log.observed ? "summary" : "full" }
          : { kind, ...content(state), text: view },
        more,
      );
    };
    if (!live) {
      const ord = log.next();
      write(String(ord), ord, "done", text, {});
      return;
    }
    turn.observed += log.observed ? 1 : 0;
    const block = log.observed
      ? `o${String(turn.seq)}.${String(turn.observed)}`
      : `${String(turn.attempt)}.${String(index)}`;
    const frameKind = kind === "reasoning" ? "reasoning_delta" : "text_delta";
    const open: OpenBlock = { turn: turn.seq, kind: frameKind, sent: "", covered: 0 };
    log.blocks.set(block, open);
    let key: string | null = null;
    let ord = 0;
    let bytes = 0;
    update(log, turn, { substate: "streaming" });
    turn.cleanup.set(block, () => {
      log.blocks.delete(block);
      log.frame({
        turn_seq: turn.seq,
        block_id: block,
        kind: frameKind,
        offset: bytes,
        end: bytes,
        abandon: true,
      });
      if (key !== null) {
        write(key, ord, "incomplete", text.slice(0, utf8Index(text, open.covered)), {});
      }
    });
    yield tick * 6;
    while (open.sent.length < text.length) {
      const want = Math.max(1, Math.round((pace * tick * (0.55 + noise() * 0.9)) / 1000));
      let end = Math.min(text.length, open.sent.length + want);
      const unit = text.charCodeAt(end - 1);
      if (unit >= 0xd800 && unit <= 0xdbff && end < text.length) {
        end += 1;
      }
      const piece = text.slice(open.sent.length, end);
      const length = utf8Length(piece);
      log.frame({
        turn_seq: turn.seq,
        block_id: block,
        kind: frameKind,
        offset: bytes,
        end: bytes + length,
        data: { text: piece },
      });
      open.sent = text.slice(0, end);
      bytes += length;
      if (bytes - open.covered >= chunk && end < text.length) {
        const cut = utf8Index(text, open.covered + chunk);
        const shown = text.slice(0, cut);
        open.covered = utf8Length(shown);
        if (key === null) {
          ord = log.next();
          key = String(ord);
        }
        write(key, ord, "streaming", shown, {
          pin: true,
          blocks: [{ block_id: block, upto: open.covered, last: false }],
        });
      }
      yield tick;
    }
    turn.cleanup.delete(block);
    log.blocks.delete(block);
    if (key === null) {
      ord = log.next();
      key = String(ord);
    }
    write(key, ord, "done", text, { blocks: [{ block_id: block, upto: bytes, last: true }] });
  }

  function* runTool(
    log: Log,
    turn: Turn,
    beat: Extract<Beat, { do: "tool" }>,
    live: boolean,
    parent?: { readonly call: number; readonly ordinal: number },
  ): Generator<Pause, void, void> {
    turn.toolCalls += 1;
    const index = turn.index;
    if (parent === undefined) {
      turn.attempt += turn.index === 0 ? 1 : 0;
      turn.index += 1;
    }
    const args = JSON.stringify(beat.input);
    const block = `${String(turn.attempt)}.${String(index)}`;
    const composing = live && !log.observed && parent === undefined;
    if (composing) {
      const slot = `p${String(turn.seq)}.i${block}`;
      log.frame({
        turn_seq: turn.seq,
        block_id: slot,
        kind: "progress",
        offset: 0,
        end: 0,
        data: { code: "composing", block_id: block, name: beat.name },
      });
      let sent = 0;
      turn.cleanup.set(block, () => {
        log.frame({
          turn_seq: turn.seq,
          block_id: block,
          kind: "tool_input_delta",
          offset: sent,
          end: sent,
          abandon: true,
        });
      });
      while (sent < args.length) {
        const end = Math.min(
          args.length,
          sent + Math.max(8, Math.round((pace * tick * 2.5) / 1000)),
        );
        const piece = args.slice(sent, end);
        log.frame({
          turn_seq: turn.seq,
          block_id: block,
          kind: "tool_input_delta",
          offset: utf8Length(args.slice(0, sent)),
          end: utf8Length(args.slice(0, end)),
          data: { text: piece },
        });
        sent = end;
        yield tick;
      }
      turn.cleanup.delete(block);
    }
    const ord = log.next();
    const key = String(ord);
    const call = log.next();
    const level = log.observed ? ("os_executor" as const) : ("os_kraka" as const);
    let data: Loose<ToolItem> = {
      kind: "tool",
      state: "called",
      call_seq: call,
      call_id: `call_${String(call)}`,
      name: beat.name,
      ...(log.observed || parent !== undefined
        ? {}
        : { attempt: { step_seq: turn.attempt, attempt_seq: turn.attempt, index } }),
      input: beat.input,
      classes: [
        beat.name === "shell" ? "exec" : beat.name === "read_file" ? "fs_read" : "fs_write",
      ],
      ...(log.observed ? { display: displayOf(beat) } : {}),
      ...(parent === undefined ? {} : { parent_seq: parent.call, ordinal: parent.ordinal }),
      ...(beat.nested === undefined
        ? {}
        : { nested: { total: 0, awaiting_approval: 0, running: 0, ended: 0 } }),
    };
    const write = (patch: Partial<ToolItem>, more: Partial<WireRow> = {}): void => {
      data = { ...data, ...patch };
      log.item(key, ord, turn.seq, data, {
        ...(data.state === "ended" ? {} : { pin: true }),
        ...more,
      });
    };
    write(
      {},
      composing ? { blocks: [{ block_id: block, upto: utf8Length(args), last: true }] } : {},
    );
    const interrupted = (): void => {
      write({
        state: "ended",
        result: {
          seq: log.next(),
          ts_ms: log.at,
          by: "control",
          status: "interrupted",
          interrupted_by: "user",
        },
      });
    };
    if (beat.ask !== undefined) {
      const approval = log.next();
      const command = typeof beat.input["command"] === "string" ? beat.input["command"] : undefined;
      const asked: ApprovalData = {
        approval_seq: approval,
        turn_seq: turn.seq,
        origin: log.observed ? "observed" : "kernel",
        requested_ts_ms: log.at,
        call_seq: call,
        item: key,
        summary: {
          title: beat.ask,
          ...(command === undefined ? {} : { command, cwd: "/srv/example/atlas" }),
        },
        max_scope: "conversation",
        risk: "normal",
        assurance: level,
        in_bounds: false,
        state: "pending",
      };
      log.put({ type: "approval", key: String(approval), ord: approval, pin: true, data: asked });
      write({ state: "awaiting_approval", waits: { approvals: [approval] } });
      update(log, turn, {
        substate: "waiting_approval",
        waiting_on: { approval_seq: approval, call_seq: call },
      });
      turn.cleanup.set(key, () => {
        log.put({
          type: "approval",
          key: String(approval),
          ord: approval,
          data: {
            ...asked,
            state: "ended",
            resolved: { seq: log.next(), ts_ms: log.at, end: "voided", void_reason: "turn_ended" },
          },
        });
        interrupted();
      });
      yield "hold";
      turn.cleanup.delete(key);
      log.put({
        type: "approval",
        key: String(approval),
        ord: approval,
        data: {
          ...asked,
          state: "ended",
          resolved: {
            seq: log.next(),
            ts_ms: log.at,
            end: "resolved",
            decision: "allow",
            scope: "once",
          },
        },
      });
    }
    log.unit += 1;
    const unit = `u.${String(log.unit)}`;
    const started = log.next();
    write({
      state: "running",
      started: {
        seq: started,
        ts_ms: log.at,
        authz: { by: beat.ask === undefined ? "sandbox" : "approval" },
        exec: { assurance: level },
      },
      assurance: { level, basis: log.observed ? "derived" : "exec" },
      ...(beat.output === undefined ? {} : { live: { block_id: unit } }),
    });
    if (live) {
      update(log, turn, { substate: "running_tool", waiting_on: { call_seq: call } });
      turn.cleanup.set(key, interrupted);
    }
    if (beat.nested !== undefined) {
      const counts = { total: 0, awaiting_approval: 0, running: 0, ended: 0 };
      let ordinal = 0;
      for (const child of beat.nested) {
        if (child.do !== "tool") {
          continue;
        }
        ordinal += 1;
        counts.total += 1;
        counts.running = 1;
        write({ nested: { ...counts } });
        yield* runTool(log, turn, child, live, { call, ordinal });
        counts.running = 0;
        counts.ended += 1;
        write({ nested: { ...counts } });
      }
    }
    const duration = beat.ms ?? 300;
    if (live) {
      const lines = beat.output === undefined ? [] : beat.output.split(/(?<=\n)/);
      const steps = Math.max(1, Math.min(lines.length || 1, Math.round(duration / (tick * 3))));
      let offset = 0;
      for (let step = 0; step < steps; step += 1) {
        const from = Math.floor((lines.length * step) / steps);
        const to = Math.floor((lines.length * (step + 1)) / steps);
        const piece = lines.slice(from, to).join("");
        if (piece !== "") {
          const raw = new TextEncoder().encode(piece);
          log.frame({
            turn_seq: turn.seq,
            block_id: unit,
            kind: "output_delta",
            offset,
            end: offset + raw.length,
            data: { b64: btoa(String.fromCharCode(...raw)) },
          });
          offset += raw.length;
        }
        yield Math.round(duration / steps);
      }
    }
    turn.cleanup.delete(key);
    const shown = beat.output ?? beat.text;
    const ended = log.next();
    const next: { -readonly [K in keyof ToolItem]?: ToolItem[K] } = {
      state: "ended",
      result: {
        seq: ended,
        ts_ms: log.at,
        by: log.observed ? "observed" : "kernel",
        status: beat.status ?? "ok",
        ...(shown === undefined
          ? {}
          : { content: [{ kind: "text" as const, text: preview(shown) }] }),
        ...(beat.exit === undefined ? {} : { exit_code: beat.exit }),
        duration_ms: duration,
        ...(beat.files === undefined
          ? {}
          : {
              files: beat.files.map((path) => ({ path, change: "modified" })),
              files_count: beat.files.length,
            }),
      },
    };
    data = { ...data, ...next };
    const rest = { ...data } as { live?: unknown };
    delete rest.live;
    data = rest as Loose<ToolItem>;
    log.item(key, ord, turn.seq, data);
  }

  function* play(
    log: Log,
    turn: Turn,
    beats: readonly Beat[],
    live: boolean,
  ): Generator<Pause, void, void> {
    if (turn.data.cause?.kind === "compact") {
      update(log, turn, { substate: "compacting" });
      yield tick * 40;
      const ord = log.next();
      log.item(String(ord), ord, turn.seq, {
        kind: "compaction",
        trigger: "manual",
        through_seq: ord - 1,
        tokens_before: 184_000,
        tokens_after: 31_000,
      });
      endTurn(log, turn, "completed");
      return;
    }
    for (const beat of beats) {
      switch (beat.do) {
        case "think":
          yield* streamText(log, turn, "reasoning", beat.text, live);
          break;
        case "say":
          yield* streamText(log, turn, "assistant_text", beat.text, live);
          break;
        case "tool":
          yield* runTool(log, turn, beat, live);
          turn.index = 0;
          if (live) {
            update(log, turn, { substate: "waiting_model" });
            yield tick * 10;
          }
          break;
        case "search": {
          const call = `srv_${String(log.seq + 1)}`;
          const asked = log.next();
          log.item(String(asked), asked, turn.seq, {
            kind: "hosted_tool",
            state: "done",
            part: "call",
            call_id: call,
            name: "web_search",
            arguments: preview(JSON.stringify({ query: beat.query })),
          });
          if (live) {
            yield tick * 20;
          }
          const got = log.next();
          log.item(String(got), got, turn.seq, {
            kind: "hosted_tool",
            state: "done",
            part: "result",
            call_id: call,
            name: "web_search",
            status: "ok",
            sources: beat.sources.map(([url, title]) => ({ url, title })),
          });
          break;
        }
        case "ask": {
          const ord = log.next();
          const key = String(ord);
          const call = log.next();
          const question = log.next();
          log.item(
            key,
            ord,
            turn.seq,
            {
              kind: "tool",
              state: "running",
              call_seq: call,
              name: "ask_user",
              input: {},
              waits: { questions: [question] },
            },
            { pin: true },
          );
          const asked: QuestionData = {
            question_seq: question,
            turn_seq: turn.seq,
            origin: log.observed ? "observed" : "kernel",
            asked_ts_ms: log.at,
            call_seq: call,
            item: key,
            questions: beat.questions,
            state: "pending",
          };
          log.put({
            type: "question",
            key: String(question),
            ord: question,
            pin: true,
            data: asked,
          });
          update(log, turn, {
            substate: "waiting_question",
            waiting_on: { question_seq: question, call_seq: call },
          });
          yield "hold";
          break;
        }
      }
    }
    endTurn(log, turn, "completed");
  }

  const drain = (gen: Generator<Pause, void, void>): void => {
    for (let step = gen.next(); step.done !== true; step = gen.next()) {
      if (step.value === "hold") {
        return;
      }
    }
  };

  const build = (conversation: Conversation): Log => {
    const turns = options.turns?.get(conversation.conv_id) ?? 2 + (hash(conversation.conv_id) % 4);
    const start = conversation.last_activity_ts_ms - (turns + 1) * 7 * minute;
    const log = new Log(conversation, start);
    const opened = log.next();
    log.item(String(opened), opened, undefined, {
      kind: "event",
      event: "binding_opened",
      data: {
        binding_seq: 1,
        executor: conversation.executor ?? "kernel",
        assurance: conversation.assurance ?? "none",
        ...(conversation.model === undefined ? {} : { model: conversation.model }),
        ...(conversation.native_model === undefined
          ? {}
          : { native_model: conversation.native_model }),
      },
    });
    const offset = hash(conversation.conv_id);
    const say = (text: string): InputPart[] => [{ kind: "text", text }];
    for (let at = 0; at < turns; at += 1) {
      const script = scripts[(offset + at) % scripts.length];
      if (script === undefined) {
        continue;
      }
      log.at = start + at * 7 * minute;
      const turn = admitTurn(log, say(script.prompt));
      startTurn(log, turn);
      drain(play(log, turn, script.beats, false));
      if (at > 0 && at % 60 === 0) {
        const ord = log.next();
        log.item(String(ord), ord, turn.seq, {
          kind: "compaction",
          trigger: "auto",
          through_seq: ord - 1,
          tokens_before: 812_000,
          tokens_after: 96_000,
        });
      }
    }
    log.at = conversation.last_activity_ts_ms - minute;
    log.step = 800;
    const held = conversation.queue_state === "held";
    const last = (prompt: string, beats: readonly Beat[]): Turn => {
      const turn = admitTurn(log, say(prompt));
      startTurn(log, turn);
      drain(play(log, turn, beats, false));
      return turn;
    };
    const first = scripts[offset % scripts.length];
    const partial = first === undefined ? [] : first.beats.slice(0, 3);
    switch (conversation.status) {
      case "running": {
        const turn = admitTurn(log, say(liveScript(options.language).prompt));
        startTurn(log, turn);
        break;
      }
      case "waiting_user":
        if (conversation.pending.questions > 0) {
          last(scripts[3]?.prompt ?? "", questionBeats(options.language));
        } else {
          last(scripts[1]?.prompt ?? "", approvalBeats(options.language));
        }
        break;
      case "failed": {
        const turn = last(first?.prompt ?? "", partial);
        if (turn.data.state !== "ended") {
          endTurn(log, turn, "failed");
        } else {
          turn.data = {
            ...turn.data,
            outcome: "failed",
            error: {
              code: 4203,
              name: "provider.overloaded",
              message: "The provider is overloaded.",
              retryable: true,
            },
            can_rollback: { ok: false, why: "failed" },
          };
          log.turnRow(turn);
        }
        park(log, turn, "failed", false);
        break;
      }
      case "interrupted":
      case "held": {
        const turn = last(first?.prompt ?? "", partial);
        turn.data = {
          ...turn.data,
          outcome: "interrupted",
          reason: held ? "daemon_restart" : "user",
        };
        log.turnRow(turn);
        park(log, turn, "interrupted", held);
        break;
      }
      case "stopping": {
        const turn = admitTurn(log, say(first?.prompt ?? ""));
        startTurn(log, turn);
        const gen = play(log, turn, partial, false);
        gen.next();
        update(log, turn, {
          state: "stopping",
          interrupt: { seq: log.next(), reason: "user", ts_ms: log.at },
        });
        break;
      }
      case "waiting_agents": {
        const turn = admitTurn(log, say(first?.prompt ?? ""));
        startTurn(log, turn);
        const ord = log.next();
        const call = log.next();
        log.item(
          String(ord),
          ord,
          turn.seq,
          {
            kind: "tool",
            state: "running",
            call_seq: call,
            name: "delegate",
            input: { tasks: 2 },
            spawn_seq: call,
          },
          { pin: true },
        );
        for (const name of ["codex-1", "claude-1"]) {
          const ask = log.next();
          const data: SubagentData = {
            ask_seq: ask,
            spawn_seq: ask,
            turn_seq: turn.seq,
            call_seq: call,
            item: String(ord),
            child_conv_id: conversation.conv_id,
            name,
            to: { executor: name.startsWith("codex") ? "codex" : "claude_code" },
            state: "open",
            asked_ts_ms: log.at,
            preview: preview(
              "Review src/server/auth.rs for timing differences in token comparison.",
            ),
          };
          log.put({ type: "subagent", key: String(ask), ord: ask, pin: true, data });
        }
        update(log, turn, { substate: "running_tool", waiting_on: { call_seq: call } });
        break;
      }
      case "unbound": {
        const ord = log.next();
        log.item(String(ord), ord, undefined, {
          kind: "event",
          event: "binding_closed",
          data: { binding_seq: 1, reason: "executor_unavailable" },
        });
        break;
      }
      case "idle":
        break;
    }
    for (let at = 0; at < conversation.queued; at += 1) {
      const script = scripts[(offset + at + 2) % scripts.length];
      admitTurn(log, say(script?.prompt ?? ""));
    }
    log.live = true;
    return log;
  };

  const logOf = (conv_id: string): Log | null => {
    const held = logs.get(conv_id);
    if (held !== undefined) {
      return held;
    }
    const conversation = options.conversation(conv_id);
    if (conversation === undefined) {
      return null;
    }
    const log = build(conversation);
    logs.set(conv_id, log);
    return log;
  };

  const stepOn = (conv_id: string): void => {
    const log = logs.get(conv_id);
    const show = running.get(conv_id);
    if (log === undefined || show === undefined) {
      return;
    }
    const step = show.gen.next();
    log.flush();
    if (step.done === true) {
      running.delete(conv_id);
      options.ended(conv_id);
      return;
    }
    if (step.value === "hold") {
      return;
    }
    show.timer = timers.set(() => {
      stepOn(conv_id);
    }, step.value);
  };

  const perform = (conv_id: string, wanted?: number): void => {
    const log = logOf(conv_id);
    if (log === null || running.has(conv_id)) {
      return;
    }
    let turn = log.turns.find((known) => known.data.state === "running");
    let beats: readonly Beat[];
    if (turn === undefined) {
      turn =
        log.turns.find((known) => known.data.state === "queued" && known.seq === wanted) ??
        log.turns.find((known) => known.data.state === "queued");
      if (turn === undefined) {
        turn = admitTurn(log, []);
      }
      startTurn(log, turn);
      beats = answers[(turn.seq + hash(conv_id)) % answers.length] ?? [];
    } else {
      beats = liveScript(options.language).beats;
    }
    running.set(conv_id, { gen: play(log, turn, beats, true), timer: null, turn });
    log.flush();
    stepOn(conv_id);
  };

  return {
    rows: (conv_id) => [...(logOf(conv_id)?.rows.values() ?? [])],
    admit: (conv_id, input, cause) => {
      const log = logOf(conv_id);
      if (log === null) {
        return undefined;
      }
      const turn = admitTurn(log, input, cause);
      log.flush();
      return turn.seq;
    },
    perform,
    interrupt: (conv_id) => {
      const log = logs.get(conv_id);
      const show = running.get(conv_id);
      const turn = show?.turn ?? log?.turns.find((known) => known.data.state === "running");
      if (log === undefined || turn === undefined) {
        return;
      }
      if (show !== undefined) {
        timers.clear(show.timer);
      }
      update(log, turn, {
        state: "stopping",
        interrupt: { seq: log.next(), reason: "user", ts_ms: log.at },
      });
      log.flush();
    },
    halted: (conv_id) => {
      const log = logs.get(conv_id);
      const show = running.get(conv_id);
      const turn = show?.turn ?? log?.turns.find((known) => known.data.state === "stopping");
      if (log === undefined || turn === undefined) {
        return;
      }
      show?.gen.return();
      running.delete(conv_id);
      for (const finish of [...turn.cleanup.values()].reverse()) {
        finish();
      }
      turn.cleanup.clear();
      endTurn(log, turn, "interrupted");
      park(
        log,
        turn,
        "interrupted",
        log.turns.some((known) => known.data.state === "queued"),
      );
      log.flush();
    },
    open: (conv_id, deliver) => {
      const log = logOf(conv_id);
      if (log === null) {
        deliver([{ kind: "reset", rows: [], older: false }]);
        return { close: () => undefined, older: () => Promise.resolve() };
      }
      const all = [...log.rows.values()];
      const ords = all
        .flatMap((row) => (row.pin === true || row.ord === undefined ? [] : [row.ord]))
        .sort((a, b) => b - a);
      const floor = ords[Math.min(size, ords.length) - 1] ?? 0;
      const feed: Feed = { deliver, floor };
      const window = all.filter((row) => row.pin === true || (row.ord ?? 0) >= floor);
      const events: TimelineEvent[] = [
        { kind: "reset", rows: window, older: ords.length > size },
        { kind: "live", blocks: [...log.blocks.keys()] },
      ];
      for (const [block, open] of log.blocks) {
        const text = open.sent.slice(utf8Index(open.sent, open.covered));
        if (text !== "") {
          events.push({
            kind: "frame",
            frame: {
              turn_seq: open.turn,
              block_id: block,
              kind: open.kind,
              offset: open.covered,
              end: utf8Length(open.sent),
              data: { text },
            },
          });
        }
      }
      deliver(events);
      log.feeds.add(feed);
      if (options.conversation(conv_id)?.status === "running" && !running.has(conv_id)) {
        perform(conv_id);
      }
      return {
        close: () => {
          log.feeds.delete(feed);
        },
        older: () =>
          new Promise<void>((resolve) => {
            timers.set(() => {
              const older = [...log.rows.values()]
                .filter((row) => row.pin !== true && row.ord !== undefined && row.ord < feed.floor)
                .sort((first, second) => (second.ord ?? 0) - (first.ord ?? 0));
              const cut = older[Math.min(100, older.length) - 1]?.ord ?? 0;
              const page = older.filter((row) => (row.ord ?? 0) >= cut);
              feed.floor = cut;
              if (log.feeds.has(feed)) {
                feed.deliver([{ kind: "page", rows: page, older: page.length < older.length }]);
              }
              resolve();
            }, 140);
          }),
      };
    },
  };
}

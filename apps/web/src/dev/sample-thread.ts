import {
  type Conversation,
  type DiffFile,
  type InputPart,
  type Language,
  type ThreadSnapshot,
  type ToolKind,
  countPatch,
  emptyThread,
  sayIn,
} from "@kraka/interface-core";
import {
  CheckpointCaptureSchema,
  ChildStatusSchema,
  ContextOperationSchema,
  DiffResultSchema,
  MessageSchema,
  RoundSchema,
  TimelineItemSchema,
  TodoReplyContentSchema,
  TodoRequestSchema,
  ToolActivityBodySchema,
  UsageBucketSchema,
} from "@kraka/protocol";
import * as v from "valibot";
import { Store } from "../lib/store";
import type { ThreadSession } from "../platform/contract";
import {
  type AttachmentFacts,
  type ChildFacts,
  type DescendantFacts,
  type ThreadObjects,
  projectDiff,
  projectThread,
  projectToolDetail,
} from "../platform/thread-projection";
import {
  type Beat,
  approvalBeats,
  liveScript,
  questionBeats,
  replies,
  scriptsFor,
} from "./scripts";

export interface Timers {
  readonly set: (run: () => void, ms: number) => unknown;
  readonly clear: (handle: unknown) => void;
}

export const realTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export interface ThreadSampleOptions {
  readonly now: number;
  readonly language: Language;
  readonly conversation: (conv_id: string) => Conversation | undefined;
  readonly ended: (conv_id: string) => void;
  readonly resumed: (conv_id: string) => void;
  readonly queued: (conv_id: string, count: number) => void;
  readonly send: (conv_id: string, input: readonly InputPart[]) => Promise<void>;
  readonly stop: (conv_id: string) => Promise<void>;
  readonly release: (conv_id: string) => Promise<void>;
  readonly fork: (conv_id: string) => Promise<string>;
  readonly read: (conv_id: string) => void;
  readonly scenes?: ReadonlyMap<string, Scene>;
  readonly turns?: ReadonlyMap<string, number>;
  readonly timers?: Timers;
  readonly pace?: number;
}

export type Scene = "limit" | "plan";

export interface SampleThreads {
  readonly open: (conv_id: string) => ThreadSession;
  readonly admit: (conv_id: string, input: readonly InputPart[]) => string | undefined;
  readonly perform: (conv_id: string, round?: string) => void;
  readonly compact: (conv_id: string) => void;
  readonly interrupt: (conv_id: string) => void;
  readonly halted: (conv_id: string) => void;
}

type Message = v.InferOutput<typeof MessageSchema>;
type Round = v.InferOutput<typeof RoundSchema>;
type TimelineItem = v.InferOutput<typeof TimelineItemSchema>;
type TodoRequest = v.InferOutput<typeof TodoRequestSchema>;
type Capture = v.InferOutput<typeof CheckpointCaptureSchema>;
type Operation = v.InferOutput<typeof ContextOperationSchema>;
type Usage = v.InferOutput<typeof UsageBucketSchema>;
type Reply = v.InferOutput<typeof TodoReplyContentSchema>;
type Body = v.InferOutput<typeof ToolActivityBodySchema>;
type Pause = number | "hold";

const tick = 40;
const minute = 60_000;
const cwd = "/srv/example/atlas";

function hash(text: string): number {
  let value = 2166136261;
  for (let at = 0; at < text.length; at += 1) {
    value = Math.imul(value ^ text.charCodeAt(at), 16777619);
  }
  return value >>> 0;
}

function hex(seed: number): string {
  let out = "";
  let value = seed >>> 0;
  while (out.length < 40) {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    out += value.toString(16).padStart(8, "0");
  }
  return out.slice(0, 40);
}

interface Run {
  readonly roundId: string;
  readonly attemptId: string;
  readonly deliveryId: string;
  readonly messageId: string;
  readonly rootId: string;
  readonly place: number;
  beganAt: number | null;
  tokens: number;
  changes: DiffFile[];
  steering: { attemptId: string; messageId: string; state: "pending" | "completed" }[];
  undone: boolean;
}

interface Verdict {
  readonly request: string;
  readonly allowed: boolean;
}

const toolKinds: Readonly<Record<string, ToolKind>> = {
  read_file: "read",
  history_search: "search",
  tool_search: "search",
  edit_file: "edit",
  write_file: "edit",
  apply_patch: "edit",
  shell: "command",
  code: "command",
  web_fetch: "fetch",
  web_search: "webSearch",
  delegate: "agent",
};

const toolNames: Readonly<Record<string, string>> = {
  read_file: "Read",
  edit_file: "Edit",
  write_file: "Write",
  apply_patch: "Edit",
  shell: "Bash",
  code: "Bash",
  web_fetch: "WebFetch",
  web_search: "WebSearch",
  delegate: "Task",
};

function subjectOf(input: Readonly<Record<string, unknown>>): string | null {
  for (const key of ["command", "path", "file_path", "query", "url", "pattern", "source"]) {
    const value = input[key];
    if (typeof value === "string" && value !== "") {
      return value.split("\n", 1)[0] ?? value;
    }
  }
  return null;
}

function patchOf(path: string, input: Readonly<Record<string, unknown>>): DiffFile {
  const before = typeof input["old_string"] === "string" ? input["old_string"] : "";
  const after = typeof input["new_string"] === "string" ? input["new_string"] : "";
  const removed = before === "" ? [] : before.split("\n");
  const added = after === "" || after === "…" ? ["    // …"] : after.split("\n");
  const patch = [
    `@@ -${String(40 + (hash(path) % 60))},${String(removed.length + 2)} +${String(40 + (hash(path) % 60))},${String(added.length + 2)} @@`,
    " ",
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
    " ",
  ].join("\n");
  return {
    path,
    previousPath: null,
    change: before === "" && after !== "" ? "added" : "modified",
    ...countPatch(patch),
    patch,
  };
}

function bodyOf(
  input: Readonly<Record<string, unknown>>,
  output: string | null,
  status: "running" | "completed" | "failed" | "unknown",
  exitCode: number | null,
  changes: readonly DiffFile[],
): Body {
  return v.parse(ToolActivityBodySchema, {
    input: { kind: "captured", json: JSON.stringify(input, null, 2) },
    output: output === null ? { kind: "unobserved" } : { kind: "complete", text: output },
    status,
    exitCode,
    success: status === "completed" ? true : status === "failed" ? false : null,
    fileCoverage: "unknown",
    changes: changes.map((file) => ({
      path: file.path,
      change: file.change === "added" ? "created" : "modified",
      destination: null,
      patch: file.patch,
    })),
  });
}

function diffOf(
  roundId: string,
  files: readonly DiffFile[],
): v.InferOutput<typeof DiffResultSchema> {
  const end = (boundary: "before" | "after") => ({
    kind: "round",
    captureId: `${roundId}-cap`,
    boundary,
    commit: hex(hash(`${roundId}:${boundary}`)),
  });
  return v.parse(
    DiffResultSchema,
    files.length === 0
      ? { kind: "empty", from: end("before"), to: end("after") }
      : {
          kind: "changed",
          from: end("before"),
          to: end("after"),
          files: files.map((file) => ({
            path: file.path,
            previousPath: null,
            change: file.change === "added" ? "added" : "modified",
            owner: { kind: "unknown", reason: "noObservation" },
          })),
          patch: files
            .map((file) => `diff --git a/${file.path} b/${file.path}\n${file.patch}`)
            .join("\n"),
          next: null,
        },
  );
}

class Book {
  readonly store = new Store<ThreadSnapshot>(emptyThread);
  readonly messages = new Map<string, Message>();
  readonly rounds = new Map<string, Round>();
  readonly requests = new Map<string, TodoRequest>();
  readonly items = new Map<string, TimelineItem>();
  readonly captures = new Map<string, Capture>();
  readonly operations = new Map<string, Operation>();
  readonly children = new Map<string, ChildFacts>();
  readonly descendants = new Map<string, DescendantFacts>();
  review: () => string | null = () => null;
  readonly usage = new Map<string, Usage>();
  readonly limits = new Map<string, number | null>();
  readonly replies = new Map<string, Reply>();
  readonly attachments = new Map<string, AttachmentFacts>();
  readonly streaming = new Set<string>();
  readonly stopping = new Set<string>();
  readonly details = new Map<string, Body>();
  readonly diffs = new Map<string, readonly DiffFile[]>();
  readonly runs: Run[] = [];
  readonly texts = new Map<string, string>();
  readonly heard = new Map<string, Set<() => void>>();
  readonly session: string;
  readonly instance: string;
  readonly model: string;
  seq = 0;
  step = 0;
  live = false;
  verdict: Verdict | null = null;

  constructor(
    readonly threadId: string,
    public at: number,
    conversation: Conversation,
  ) {
    this.session = `${threadId}-session`;
    this.instance = conversation.executor ?? "kernel";
    this.model = conversation.model?.model_id ?? conversation.native_model ?? "sample-model";
  }

  id(prefix: string): string {
    this.seq += 1;
    return `${this.threadId}-${prefix}${String(this.seq)}`;
  }

  clock(): number {
    this.at = this.live ? Math.max(this.at + 1, Date.now()) : this.at + this.step;
    return this.at;
  }

  position(): string {
    this.seq += 1;
    return String(this.seq);
  }

  objects(): ThreadObjects {
    return {
      ready: true,
      older: false,
      lineage: null,
      messages: [...this.messages.values()],
      rounds: [...this.rounds.values()],
      requests: [...this.requests.values()],
      items: [...this.items.values()],
      captures: [...this.captures.values()],
      operations: [...this.operations.values()],
      switches: [],
      children: [...this.children.values()],
      descendants: [...this.descendants.values()],
      review: this.review(),
      usage: [...this.usage.values()],
      limits: this.limits,
      replies: this.replies,
      attachments: this.attachments,
      streaming: this.streaming,
      stopping: this.stopping,
      unresponsive: new Set(),
    };
  }

  flush(): void {
    this.store.set(projectThread(this.objects(), this.store.get()));
  }

  say(id: string, text: string): void {
    this.texts.set(id, text);
    for (const listener of [...(this.heard.get(id) ?? [])]) {
      listener();
    }
  }

  message(
    id: string,
    author: "person" | "executor",
    text: string,
    roundId: string | null,
    attachments: readonly { id: string; kind: "text" | "image" | "file" }[] = [],
    references: readonly string[] = [],
  ): Message {
    const before = this.messages.get(id);
    const message = v.parse(MessageSchema, {
      id,
      threadId: this.threadId,
      roundId,
      author:
        author === "person"
          ? { kind: "person", id: "owner" }
          : { kind: "executor", id: this.instance },
      text,
      references: references.map((path) => ({ kind: "mention", path, availability: "available" })),
      attachments: attachments.map((attachment) => ({ ...attachment, version: "1" })),
      createdAt: before?.createdAt ?? this.clock(),
      version: String(Number(before?.version ?? 0) + 1),
    });
    this.messages.set(id, message);
    return message;
  }

  round(run: Run, phase: unknown): void {
    const before = this.rounds.get(run.roundId);
    this.rounds.set(
      run.roundId,
      v.parse(RoundSchema, {
        id: run.roundId,
        threadId: this.threadId,
        messageId: run.messageId,
        place: String(run.place),
        attempt: { attemptId: run.attemptId, deliveryId: run.deliveryId, phase },
        ...(run.steering.length === 0 ? {} : { steering: run.steering }),
        ...(run.undone ? { rolledBackBy: `${run.roundId}-undo` } : {}),
        version: String(Number(before?.version ?? 0) + 1),
      }),
    );
  }

  root(run: Run): unknown {
    return {
      root: { sessionId: this.session, id: run.rootId, beganAt: run.beganAt },
      receipt: null,
    };
  }

  item(raw: Readonly<Record<string, unknown>>): void {
    const id = raw["id"] as string;
    const before = this.items.get(id);
    this.items.set(
      id,
      v.parse(TimelineItemSchema, {
        ...raw,
        threadId: this.threadId,
        createdPosition: before?.createdPosition ?? this.position(),
        version: String(Number(before?.version ?? 0) + 1),
      }),
    );
  }

  source(event: string): Readonly<Record<string, unknown>> {
    return {
      instanceId: this.instance,
      nativeSessionId: this.session,
      epoch: 1,
      eventId: event,
      sourceId: "sample",
    };
  }

  assignment(run: Run, native: string): unknown {
    return {
      kind: "attempt",
      attemptId: run.attemptId,
      relationship: { kind: "item", nativeItemId: native },
    };
  }
}

export function sampleThreads(options: ThreadSampleOptions): SampleThreads {
  const timers = options.timers ?? realTimers;
  const pace = options.pace ?? 420;
  const t = sayIn(options.language);
  const scripts = scriptsFor(options.language);
  const answers = replies(options.language);
  const books = new Map<string, Book>();
  const playing = new Map<
    string,
    { gen: Generator<Pause, void, void>; timer: unknown; run: Run }
  >();

  const admit = (book: Book, input: readonly InputPart[], held = false): Run => {
    const place = book.runs.length + 1;
    const roundId = book.id("r");
    const run: Run = {
      roundId,
      attemptId: `${roundId}-a1`,
      deliveryId: `${roundId}-d1`,
      messageId: `${roundId}-m`,
      rootId: `${roundId}-root`,
      place,
      beganAt: null,
      tokens: 0,
      changes: [],
      steering: [],
      undone: false,
    };
    const attachments: { id: string; kind: "text" | "image" | "file" }[] = [];
    const references: string[] = [];
    const texts: string[] = [];
    for (const part of input) {
      switch (part.kind) {
        case "text":
          texts.push(part.text);
          break;
        case "file_ref":
          references.push(part.path);
          break;
        case "image":
        case "attachment": {
          const id = book.id("f");
          const image = part.kind === "image";
          attachments.push({ id, kind: image ? "image" : "file" });
          book.attachments.set(id, {
            name: part.name ?? null,
            bytes:
              Math.floor((part.data.length * 3) / 4) - (part.data.match(/=+$/u)?.[0].length ?? 0),
            url: image ? `data:${part.media};base64,${part.data}` : null,
          });
          break;
        }
      }
    }
    book.message(run.messageId, "person", texts.join("\n"), roundId, attachments, references);
    book.round(run, { kind: "filed", gate: held ? "held" : "eligible" });
    book.runs.push(run);
    return run;
  };

  const start = (book: Book, run: Run): void => {
    run.beganAt = book.clock();
    book.round(run, { kind: "working", ...(book.root(run) as object) });
  };

  const account = (book: Book, run: Run): void => {
    book.usage.set(
      run.roundId,
      v.parse(UsageBucketSchema, {
        instanceId: book.instance,
        threadId: book.threadId,
        nativeSessionId: book.session,
        sourceId: "sample",
        scope: { kind: "round", roundId: run.roundId },
        model: book.model,
        observedAt: book.at,
        counters: {
          uncachedInput: 18_400 + run.place * 610,
          cacheRead: null,
          cacheWrite: null,
          output: Math.max(1, Math.round(run.tokens)),
          reasoning: null,
          total: 18_400 + run.place * 610 + Math.max(1, Math.round(run.tokens)),
        },
        amount: null,
        currency: null,
        priceSource: "unknown",
        priceVersion: null,
        unpricedRecords: 0,
      }),
    );
  };

  const end = (
    book: Book,
    run: Run,
    outcome: "finished" | "failed" | "stopped" | "interrupted",
  ): void => {
    const endedAt = book.clock();
    const root = book.root(run) as object;
    account(book, run);
    if (run.changes.length > 0) {
      book.diffs.set(run.roundId, run.changes);
    }
    switch (outcome) {
      case "finished": {
        const captureId = `${run.roundId}-cap`;
        book.captures.set(
          captureId,
          v.parse(CheckpointCaptureSchema, {
            id: captureId,
            roundId: run.roundId,
            attemptId: run.attemptId,
            result: {
              kind: "ready",
              worktreeId: `${book.threadId}-tree`,
              comparison: {
                before: hex(hash(`${run.roundId}:before`)),
                after: hex(hash(`${run.roundId}:after`)),
                summary:
                  run.changes.length === 0
                    ? { kind: "empty" }
                    : { kind: "changed", fileCount: run.changes.length },
              },
            },
            version: "1",
          }),
        );
        book.round(run, { kind: "finished", ...root, endedAt, captureId });
        break;
      }
      case "failed":
        book.round(run, {
          kind: "endedEarly",
          ...root,
          endedAt,
          reason: "failed",
          failure: { kind: "provider.overloaded", message: t("say.sample.failure_overloaded") },
        });
        break;
      case "stopped":
        book.round(run, { kind: "endedEarly", ...root, endedAt, reason: "stopped" });
        break;
      case "interrupted":
        book.round(run, {
          kind: "interrupted",
          ...root,
          observedAt: endedAt,
          failure: { kind: "unexpectedExit", code: null, signal: "SIGKILL" },
        });
        break;
    }
  };

  function* stream(
    book: Book,
    run: Run,
    id: string,
    text: string,
    live: boolean,
  ): Generator<Pause, void, void> {
    if (!live) {
      return;
    }
    const size = 6 + (hash(id) % 5);
    for (let at = 0; at < text.length; at += size) {
      book.say(id, text.slice(0, at + size));
      run.tokens += size / 3.4;
      yield tick;
    }
  }

  function* play(
    book: Book,
    run: Run,
    beats: readonly Beat[],
    live: boolean,
    finish = true,
  ): Generator<Pause, void, void> {
    for (const beat of beats) {
      switch (beat.do) {
        case "think": {
          const native = book.id("n");
          const id = `${native}-t`;
          const base = {
            kind: "reasoning",
            id,
            source: { ...book.source(native), itemId: native },
            assignment: book.assignment(run, native),
            truncated: false,
            createdAt: book.clock(),
          };
          if (live) {
            book.item({ ...base, text: "", state: "streaming" });
            yield tick * 4;
            yield* stream(book, run, id, beat.text, live);
          }
          book.item({ ...base, text: beat.text, state: "final" });
          book.texts.delete(id);
          run.tokens += beat.text.length / 3.4;
          break;
        }
        case "say": {
          const id = book.id("m");
          if (live) {
            book.message(id, "executor", "", run.roundId);
            book.streaming.add(id);
            yield tick * 4;
            yield* stream(book, run, id, beat.text, live);
            book.streaming.delete(id);
          }
          book.message(id, "executor", beat.text, run.roundId);
          book.texts.delete(id);
          run.tokens += beat.text.length / 3.4;
          break;
        }
        case "plan": {
          const at = book.clock();
          book.item({
            kind: "plan",
            id: `${run.roundId}-plan`,
            roundId: run.roundId,
            attemptId: run.attemptId,
            steps: beat.steps.map(([text, state], index) => ({ id: String(index), text, state })),
            createdAt: at,
            updatedAt: at,
          });
          break;
        }
        case "search":
        case "tool": {
          const native = book.id("c");
          const id = `${native}-i`;
          const name = beat.do === "search" ? "web_search" : beat.name;
          const input = beat.do === "search" ? { query: beat.query } : beat.input;
          const kind = toolKinds[name] ?? "other";
          const subject = beat.do === "tool" ? (beat.display?.command ?? null) : null;
          const createdAt = book.clock();
          const output =
            beat.do === "search"
              ? beat.sources.map(([url, title]) => `${title}\n${url}`).join("\n\n")
              : (beat.output ?? beat.text ?? null);
          const base = {
            kind: "toolActivity",
            id,
            source: { ...book.source(native), callId: native },
            assignment: book.assignment(run, native),
            inputSummary: JSON.stringify(input).slice(0, 240),
            createdAt,
            tool: {
              name: toolNames[name] ?? name,
              kind,
              subject: subject ?? subjectOf(input),
            },
          };
          book.item({
            ...base,
            phase: "started",
            outputSummary: null,
            endedAt: null,
            status: "running",
            exitCode: null,
            changedFiles: 0,
          });
          book.details.set(id, bodyOf(input, null, "running", null, []));
          let denied = false;
          if (beat.do === "tool" && beat.ask !== undefined) {
            const request = `${native}-q`;
            book.requests.set(
              request,
              v.parse(TodoRequestSchema, {
                id: request,
                threadId: book.threadId,
                roundId: run.roundId,
                body: {
                  kind: "approval",
                  tool: kind === "command" ? "command" : kind === "edit" ? "file" : "other",
                  requestedTool: { id: native, target: subjectOf(input) ?? name },
                  choices: [
                    { key: "once", scope: "once", allowsEdit: false },
                    { key: "session", scope: "session", allowsEdit: false },
                  ],
                  detail: {
                    title: beat.ask,
                    command: typeof input["command"] === "string" ? input["command"] : null,
                    cwd,
                    paths: [],
                    reason: null,
                  },
                },
                state: {
                  kind: "open",
                  route: {
                    kind: "live",
                    subject: "approval",
                    sessionId: book.session,
                    requestId: request,
                    fallback: { kind: "expire" },
                  },
                },
                version: "1",
              }),
            );
            yield "hold";
            denied = book.verdict?.request === request && !book.verdict.allowed;
            book.verdict = null;
          }
          if (live && !denied) {
            yield Math.min(beat.do === "tool" ? (beat.ms ?? pace) : tick * 20, 2400);
          }
          const failed = denied || (beat.do === "tool" && beat.status === "error");
          const files = beat.do === "tool" && !denied ? (beat.files ?? []) : [];
          const changes = files.map((path) => patchOf(path, input));
          run.changes = [...run.changes.filter((known) => !files.includes(known.path)), ...changes];
          const exit = beat.do === "tool" ? (beat.exit ?? null) : null;
          const endedAt = Math.max(
            book.clock(),
            createdAt + (beat.do === "tool" ? (beat.ms ?? 0) : 0),
          );
          book.at = Math.max(book.at, endedAt);
          book.item({
            ...base,
            phase: "ended",
            outputSummary: output === null ? null : output.slice(0, 240),
            endedAt,
            status: failed ? "failed" : "completed",
            exitCode: exit,
            changedFiles: changes.length,
          });
          book.details.set(
            id,
            bodyOf(input, output, failed ? "failed" : "completed", exit, changes),
          );
          if (beat.do === "tool" && beat.nested !== undefined && !denied) {
            yield* play(book, run, beat.nested, live, false);
          }
          break;
        }
        case "ask": {
          const request = book.id("q");
          book.requests.set(
            request,
            v.parse(TodoRequestSchema, {
              id: request,
              threadId: book.threadId,
              roundId: run.roundId,
              body: {
                kind: "question",
                questions: beat.questions.map((question) => ({
                  key: question.id,
                  text: question.text,
                  choices: (question.options ?? []).map((option) => option.label),
                  ...(question.header === undefined ? {} : { header: question.header }),
                  multiple: question.multi === true,
                  options: (question.options ?? []).map((option) => ({
                    label: option.label,
                    description: option.description ?? null,
                  })),
                })),
              },
              state: {
                kind: "open",
                route: {
                  kind: "live",
                  subject: "question",
                  sessionId: book.session,
                  requestId: request,
                  fallback: { kind: "expire" },
                },
              },
              version: "1",
            }),
          );
          yield "hold";
          book.verdict = null;
          break;
        }
      }
      if (live) {
        yield tick * 3;
      }
    }
    if (finish) {
      end(book, run, "finished");
    }
  }

  const drain = (gen: Generator<Pause, void, void>): void => {
    for (let step = gen.next(); step.done !== true; step = gen.next()) {
      if (step.value === "hold") {
        return;
      }
    }
  };

  const text = (value: string): InputPart[] => [{ kind: "text", text: value }];

  const build = (conversation: Conversation): Book => {
    const turns = options.turns?.get(conversation.conv_id) ?? 2 + (hash(conversation.conv_id) % 4);
    const begin = conversation.last_activity_ts_ms - (turns + 1) * 7 * minute;
    const book = new Book(conversation.conv_id, begin, conversation);
    book.step = 900;
    const offset = hash(conversation.conv_id);
    for (let at = 0; at < turns; at += 1) {
      const script = scripts[(offset + at) % scripts.length];
      if (script === undefined) {
        continue;
      }
      book.at = begin + at * 7 * minute;
      const run = admit(book, text(script.prompt));
      start(book, run);
      drain(play(book, run, script.beats, false));
    }
    book.at = conversation.last_activity_ts_ms - minute;
    const held = conversation.queue_state === "held";
    const last = (prompt: string, beats: readonly Beat[]): Run => {
      const run = admit(book, text(prompt));
      start(book, run);
      drain(play(book, run, beats, false));
      return run;
    };
    const first = scripts[offset % scripts.length];
    const partial = first === undefined ? [] : first.beats.slice(0, 3);
    const route = (request: string) => ({
      kind: "live",
      subject: "approval",
      sessionId: book.session,
      requestId: request,
      fallback: { kind: "expire" },
    });
    const choices = [
      { key: "once", scope: "once", allowsEdit: false },
      { key: "session", scope: "session", allowsEdit: false },
    ];
    const begun = (): Run => {
      const run = admit(book, text(first?.prompt ?? ""));
      start(book, run);
      drain(play(book, run, partial, false, false));
      return run;
    };
    const scene = options.scenes?.get(conversation.conv_id);
    const planned = (): void => {
      const run = admit(book, text(t("say.sample.plan_title")));
      start(book, run);
      drain(play(book, run, partial.slice(0, 1), false, false));
      const request = book.id("q");
      book.requests.set(
        request,
        v.parse(TodoRequestSchema, {
          id: request,
          threadId: book.threadId,
          roundId: run.roundId,
          body: {
            kind: "approval",
            tool: "other",
            requestedTool: { id: `${request}-call`, target: "ExitPlanMode" },
            choices: choices.slice(0, 1),
            detail: {
              title: null,
              command: null,
              cwd: null,
              paths: [],
              reason: null,
              plan: t("say.sample.plan_body"),
            },
          },
          state: { kind: "open", route: route(request) },
          version: "1",
        }),
      );
    };
    const approving = (): void => {
      const run = last(scripts[1]?.prompt ?? "", approvalBeats(options.language));
      if (conversation.pending.approvals > 1) {
        const threadId = `${book.threadId}-child`;
        const request = `${threadId}-q1`;
        const taskId = `${run.roundId}-task`;
        book.children.set(taskId, {
          status: v.parse(ChildStatusSchema, {
            taskId,
            childCommandId: `${taskId}-cmd`,
            threadId,
            state: { kind: "waitingApproval", roundId: `${threadId}-r1`, requestId: request },
          }),
          title: t("say.sample.child_review"),
          roundId: run.roundId,
          startedAt: book.clock(),
          endedAt: null,
        });
        book.descendants.set(threadId, {
          threadId,
          title: t("say.sample.child_review"),
          requests: [
            v.parse(TodoRequestSchema, {
              id: request,
              threadId,
              roundId: `${threadId}-r1`,
              body: {
                kind: "approval",
                tool: "command",
                requestedTool: { id: `${request}-call`, target: "cargo test -p auth" },
                choices,
                detail: {
                  title: t("say.sample.child_approval"),
                  command: "cargo test -p auth",
                  cwd: `${cwd}/crates/auth`,
                  paths: [],
                  reason: null,
                },
              },
              state: { kind: "open", route: route(request) },
              version: "1",
            }),
          ],
        });
      }
    };
    if (scene === "plan") {
      planned();
    } else if (scene === "limit") {
      const run = begun();
      end(book, run, "failed");
      book.limits.set(run.roundId, options.now + 42 * minute);
    } else {
      switch (conversation.status) {
        case "running": {
          const run = admit(book, text(liveScript(options.language).prompt));
          start(book, run);
          break;
        }
        case "waiting_user":
          if (conversation.pending.questions > 0) {
            last(scripts[3]?.prompt ?? "", questionBeats(options.language));
          } else {
            approving();
          }
          break;
        case "failed":
          end(book, begun(), "failed");
          break;
        case "interrupted":
        case "held":
          end(book, begun(), held ? "interrupted" : "stopped");
          break;
        case "stopping":
          book.stopping.add(begun().attemptId);
          break;
        case "waiting_agents": {
          const run = begun();
          [0, 1].forEach((index) => {
            const taskId = `${run.roundId}-task${String(index)}`;
            book.children.set(taskId, {
              status: v.parse(ChildStatusSchema, {
                taskId,
                childCommandId: `${taskId}-cmd`,
                threadId: conversation.conv_id,
                state: { kind: index === 0 ? "working" : "queued" },
              }),
              title: t(index === 0 ? "say.sample.child_review" : "say.sample.child_tests"),
              roundId: run.roundId,
              startedAt: book.clock(),
              endedAt: null,
            });
          });
          break;
        }
        default:
          break;
      }
    }
    for (let at = 0; at < conversation.queued; at += 1) {
      const script = scripts[(offset + at + 2) % scripts.length];
      admit(book, text(script?.prompt ?? ""), held);
    }
    book.live = true;
    book.review = () => {
      const current = options.conversation(book.threadId);
      if (current === undefined || !current.unread || current.status !== "idle") {
        return null;
      }
      return (
        [...book.runs].reverse().find((run) => !run.undone && phaseOf(book, run) === "finished")
          ?.roundId ?? null
      );
    };
    book.flush();
    return book;
  };

  const bookOf = (conv_id: string): Book | null => {
    const held = books.get(conv_id);
    if (held !== undefined) {
      return held;
    }
    const conversation = options.conversation(conv_id);
    if (conversation === undefined) {
      return null;
    }
    const book = build(conversation);
    books.set(conv_id, book);
    return book;
  };

  const phaseOf = (book: Book, run: Run): string | undefined =>
    book.rounds.get(run.roundId)?.attempt.phase.kind;

  const stepOn = (conv_id: string): void => {
    const book = books.get(conv_id);
    const show = playing.get(conv_id);
    if (book === undefined || show === undefined) {
      return;
    }
    const step = show.gen.next();
    book.flush();
    if (step.done === true) {
      playing.delete(conv_id);
      options.ended(conv_id);
      book.flush();
      return;
    }
    if (step.value === "hold") {
      return;
    }
    show.timer = timers.set(() => {
      stepOn(conv_id);
    }, step.value);
  };

  const perform = (conv_id: string, wanted?: string): void => {
    const book = bookOf(conv_id);
    if (book === null || playing.has(conv_id)) {
      return;
    }
    let run = book.runs.find((known) => phaseOf(book, known) === "working");
    let beats: readonly Beat[];
    if (run === undefined) {
      const waiting = book.runs.filter((known) => phaseOf(book, known) === "filed");
      run = waiting.find((known) => known.roundId === wanted) ?? waiting[0];
      if (run === undefined) {
        return;
      }
      start(book, run);
      beats = answers[(run.place + hash(conv_id)) % answers.length] ?? [];
    } else {
      beats = liveScript(options.language).beats;
    }
    playing.set(conv_id, { gen: play(book, run, beats, true), timer: null, run });
    book.flush();
    stepOn(conv_id);
  };

  const count = (book: Book): number =>
    book.runs.filter((run) => phaseOf(book, run) === "filed").length;

  const resolve = (book: Book, request: string, reply: Reply, allowed: boolean): void => {
    for (const descendant of book.descendants.values()) {
      if (descendant.requests.some((held) => held.id === request)) {
        book.descendants.set(descendant.threadId, {
          ...descendant,
          requests: descendant.requests.filter((held) => held.id !== request),
        });
        for (const [taskId, child] of book.children) {
          if (child.status.threadId === descendant.threadId) {
            book.children.set(taskId, {
              ...child,
              status: v.parse(ChildStatusSchema, {
                ...child.status,
                state: { kind: allowed ? "working" : "cancelled" },
              }),
            });
          }
        }
        book.flush();
        return;
      }
    }
    const known = book.requests.get(request);
    if (known === undefined || known.state.kind !== "open") {
      return;
    }
    const run = book.runs.find((held) => held.roundId === known.roundId);
    if (run === undefined) {
      return;
    }
    const answer = book.id("m");
    book.message(answer, "person", "", run.roundId);
    book.replies.set(request, reply);
    book.requests.set(
      request,
      v.parse(TodoRequestSchema, {
        ...known,
        state: {
          kind: "answered",
          route: known.state.route,
          answer: {
            authorId: "owner",
            at: book.at,
            attemptId: run.attemptId,
            deliveryId: `${request}-d`,
            content: { kind: "message", messageId: answer },
          },
          arrival: { kind: "recorded" },
          previousAttempts: [],
        },
        version: String(Number(known.version) + 1),
      }),
    );
    book.verdict = { request, allowed };
    options.resumed(book.threadId);
    const show = playing.get(book.threadId);
    if (show === undefined) {
      const rest = answers[(run.place + hash(book.threadId)) % answers.length] ?? [];
      const tail = rest.filter((beat) => beat.do === "say").slice(-1);
      const item = [...book.items.values()].find(
        (held) =>
          held.kind === "toolActivity" &&
          known.body.kind === "approval" &&
          held.source.callId === known.body.requestedTool?.id,
      );
      if (item !== undefined && item.kind === "toolActivity") {
        const detail = book.details.get(item.id);
        book.item({
          ...item,
          phase: "ended",
          endedAt: book.clock(),
          status: allowed ? "completed" : "failed",
          exitCode: allowed ? 0 : null,
          outputSummary: null,
        });
        if (detail !== undefined) {
          book.details.set(
            item.id,
            v.parse(ToolActivityBodySchema, {
              ...detail,
              status: allowed ? "completed" : "failed",
              exitCode: allowed ? 0 : null,
              success: allowed,
            }),
          );
        }
      }
      book.verdict = null;
      playing.set(book.threadId, { gen: play(book, run, tail, true), timer: null, run });
    }
    book.flush();
    stepOn(book.threadId);
  };

  const operate = (book: Book, action: "compact" | "clear"): void => {
    const deliveryId = book.id("op");
    const acceptedAt = book.clock();
    const put = (state: unknown): void => {
      book.operations.set(
        deliveryId,
        v.parse(ContextOperationSchema, {
          threadId: book.threadId,
          deliveryId,
          version: String(Number(book.operations.get(deliveryId)?.version ?? 0) + 1),
          action,
          state,
        }),
      );
      book.flush();
    };
    put({ kind: "accepted", acceptedAt });
    timers.set(
      () => {
        put(
          action === "compact"
            ? {
                kind: "completed",
                acceptedAt,
                completedAt: book.clock(),
                summary: null,
                firstKeptEntryId: null,
              }
            : {
                kind: "completed",
                acceptedAt,
                completedAt: book.clock(),
                nativeSessionId: `${book.session}-${deliveryId}`,
              },
        );
      },
      action === "compact" ? 1400 : 300,
    );
  };

  const later = <T>(value: () => T, ms = 140): Promise<T> =>
    new Promise((done) => {
      timers.set(() => {
        done(value());
      }, ms);
    });

  const halted = (conv_id: string): void => {
    const book = books.get(conv_id);
    const show = playing.get(conv_id);
    const run = show?.run ?? book?.runs.find((known) => book.stopping.has(known.attemptId));
    if (book === undefined || run === undefined) {
      return;
    }
    show?.gen.return();
    if (show !== undefined) {
      timers.clear(show.timer);
    }
    playing.delete(conv_id);
    for (const id of [...book.streaming]) {
      const message = book.messages.get(id);
      if (message !== undefined) {
        book.message(id, "executor", book.texts.get(id) ?? message.text, message.roundId);
      }
    }
    book.streaming.clear();
    for (const item of [...book.items.values()]) {
      if (item.kind === "toolActivity" && item.phase !== "ended") {
        book.item({ ...item, phase: "ended", endedAt: book.clock(), status: "unknown" });
      } else if (item.kind === "reasoning" && item.state === "streaming") {
        book.item({ ...item, text: book.texts.get(item.id) ?? item.text, state: "final" });
      }
    }
    for (const request of [...book.requests.values()]) {
      if (request.state.kind === "open") {
        book.requests.set(
          request.id,
          v.parse(TodoRequestSchema, {
            ...request,
            state: { kind: "expired", reason: "roundEnded" },
            version: String(Number(request.version) + 1),
          }),
        );
      }
    }
    book.stopping.delete(run.attemptId);
    end(book, run, "stopped");
    book.flush();
  };

  return {
    admit: (conv_id, input) => {
      const book = bookOf(conv_id);
      if (book === null) {
        return undefined;
      }
      const run = admit(book, input, options.conversation(conv_id)?.queue_state === "held");
      book.flush();
      return run.roundId;
    },
    perform,
    compact: (conv_id) => {
      const book = bookOf(conv_id);
      if (book !== null) {
        operate(book, "compact");
      }
    },
    interrupt: (conv_id) => {
      const book = books.get(conv_id);
      const show = playing.get(conv_id);
      const run = show?.run ?? book?.runs.find((known) => phaseOf(book, known) === "working");
      if (book === undefined || run === undefined) {
        return;
      }
      if (show !== undefined) {
        timers.clear(show.timer);
      }
      book.stopping.add(run.attemptId);
      book.flush();
    },
    halted,
    open: (conv_id) => {
      const book = bookOf(conv_id);
      if (book === null) {
        const store = new Store<ThreadSnapshot>({ ...emptyThread, ready: true });
        const refuse = (): Promise<never> => Promise.reject(new Error("not found"));
        return {
          state: store,
          live: { get: () => "", subscribe: () => () => undefined },
          close: () => undefined,
          older: () => Promise.resolve(),
          send: refuse,
          stop: refuse,
          forceStop: refuse,
          decide: refuse,
          answer: refuse,
          submitSecret: refuse,
          sendQueuedNow: refuse,
          editQueued: refuse,
          cancelQueued: refuse,
          releaseQueue: refuse,
          revert: refuse,
          fork: refuse,
          diff: refuse,
          toolDetail: refuse,
          retry: refuse,
          compact: refuse,
          clear: refuse,
          markReviewed: refuse,
        };
      }
      if (options.conversation(conv_id)?.status === "running" && !playing.has(conv_id)) {
        perform(conv_id);
      }
      const queuedRun = (roundId: string): Run | undefined =>
        book.runs.find((run) => run.roundId === roundId && phaseOf(book, run) === "filed");
      const drop = (run: Run): void => {
        book.rounds.delete(run.roundId);
        book.runs.splice(book.runs.indexOf(run), 1);
      };
      return {
        state: book.store,
        live: {
          get: (id) => book.texts.get(id) ?? "",
          subscribe: (id, listener) => {
            const set = book.heard.get(id) ?? new Set();
            book.heard.set(id, set);
            set.add(listener);
            return () => {
              set.delete(listener);
              if (set.size === 0) {
                book.heard.delete(id);
              }
            };
          },
        },
        close: () => undefined,
        older: () => Promise.resolve(),
        send: (input) => options.send(conv_id, input),
        stop: () => options.stop(conv_id),
        forceStop: () => {
          halted(conv_id);
          return Promise.resolve();
        },
        decide: (requestId, decision) => {
          resolve(
            book,
            requestId,
            v.parse(TodoReplyContentSchema, {
              kind: "approval",
              choiceKey: decision.key,
              decision: decision.decision,
              scope: decision.scope,
            }),
            decision.decision === "allow",
          );
          return Promise.resolve();
        },
        answer: (requestId, given) => {
          resolve(
            book,
            requestId,
            v.parse(TodoReplyContentSchema, {
              kind: "question",
              answers: given.map((entry) => ({
                questionKey: entry.key,
                answer: entry.answer,
                ...(entry.selected === undefined ? {} : { selected: entry.selected }),
              })),
            }),
            true,
          );
          return Promise.resolve();
        },
        submitSecret: () => Promise.resolve(),
        sendQueuedNow: (roundId) => {
          const run = queuedRun(roundId);
          const current = playing.get(conv_id)?.run;
          if (run === undefined) {
            return Promise.resolve();
          }
          if (current === undefined) {
            perform(conv_id, roundId);
            return Promise.resolve();
          }
          const message = book.messages.get(run.messageId);
          drop(run);
          if (message !== undefined) {
            book.messages.delete(run.messageId);
            const id = book.id("m");
            book.message(id, "person", message.text, current.roundId);
            const steer = {
              attemptId: current.attemptId,
              messageId: id,
              state: "pending" as const,
            };
            current.steering.push(steer);
            const round = book.rounds.get(current.roundId);
            if (round !== undefined) {
              book.round(current, round.attempt.phase);
            }
            timers.set(() => {
              current.steering = current.steering.map((known) =>
                known === steer ? { ...known, state: "completed" } : known,
              );
              const held = book.rounds.get(current.roundId);
              if (held !== undefined) {
                book.round(current, held.attempt.phase);
                book.flush();
              }
            }, 1600);
          }
          options.queued(conv_id, count(book));
          book.flush();
          return Promise.resolve();
        },
        editQueued: (roundId, next) => {
          const run = queuedRun(roundId);
          if (run !== undefined) {
            book.message(run.messageId, "person", next, roundId);
            book.flush();
          }
          return Promise.resolve();
        },
        cancelQueued: (roundId) => {
          const run = queuedRun(roundId);
          if (run !== undefined) {
            drop(run);
            book.messages.delete(run.messageId);
            options.queued(conv_id, count(book));
            book.flush();
          }
          return Promise.resolve();
        },
        releaseQueue: () => options.release(conv_id),
        revert: (roundId) => {
          const from = book.runs.findIndex((run) => run.roundId === roundId);
          if (from === -1 || playing.has(conv_id)) {
            return Promise.reject(new Error("busy"));
          }
          for (const run of book.runs.slice(from)) {
            const round = book.rounds.get(run.roundId);
            if (round !== undefined && round.attempt.phase.kind !== "filed") {
              run.undone = true;
              book.round(run, round.attempt.phase);
            }
          }
          book.flush();
          return later(() => book.messages.get(book.runs[from]?.messageId ?? "")?.text ?? "");
        },
        fork: () => options.fork(conv_id),
        diff: (roundId) => later(() => projectDiff(diffOf(roundId, book.diffs.get(roundId) ?? []))),
        toolDetail: (itemId) =>
          later(() =>
            projectToolDetail(book.details.get(itemId) ?? bodyOf({}, null, "unknown", null, [])),
          ),
        retry: (roundId) => {
          const run = book.runs.find((known) => known.roundId === roundId);
          const prompt = run === undefined ? undefined : book.messages.get(run.messageId);
          return prompt === undefined
            ? Promise.reject(new Error("not found"))
            : options.send(conv_id, [{ kind: "text", text: prompt.text }]);
        },
        compact: () => {
          operate(book, "compact");
          return Promise.resolve();
        },
        clear: () => {
          operate(book, "clear");
          return Promise.resolve();
        },
        markReviewed: () => {
          options.read(conv_id);
          book.flush();
          return Promise.resolve();
        },
      };
    },
  };
}

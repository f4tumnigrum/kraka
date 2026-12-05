import {
  type Checkout,
  type DiffFile,
  type ExecutorInstance,
  type ExecutorPick,
  type InputDraft,
  type Language,
  type PermissionMode,
  type ProjectBranches,
  Refusal,
  type RepoState,
  type SwitchPreview,
  type ThreadFacts,
  type ThreadSnapshot,
  type ThreadState,
  type ToolKind,
  completePick,
  countPatch,
  emptyThread,
  isImage,
  modelOf,
  samePick,
  sayIn,
  usableExecutor,
  withinCeiling,
} from "@kraka/interface-core";
import {
  CheckpointCaptureSchema,
  ChildStatusSchema,
  ContextOperationSchema,
  DiffResultSchema,
  MessageSchema,
  RoundSchema,
  ThreadLineageSchema,
  TimelineItemSchema,
  TodoReplyContentSchema,
  TodoRequestSchema,
  ThreadContextSchema,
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
  type OriginFacts,
  type SessionSwitch,
  type ThreadObjects,
  projectDiff,
  projectThread,
  projectToolDetail,
} from "../platform/thread-projection";
import type { Brood, Kin } from "./family-sample";
import { type RepoProject, type RepoSeed, sampleRepos, unversioned } from "./sample-repo";
import {
  type Beat,
  type Script,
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

export const scenes = [
  "idle",
  "running",
  "approval",
  "approvals",
  "question",
  "plan",
  "limit",
  "failed",
  "stopped",
  "interrupted",
  "uncertain",
  "stopping",
  "agents",
  "review",
] as const;

export type Scene = (typeof scenes)[number];

export interface ThreadSeed {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly createdAt: number;
  readonly lastActivityAt: number;
  readonly scene: Scene;
  readonly executor: ExecutorPick | null;
  readonly mode: PermissionMode;
  readonly checkout?: Checkout;
  readonly branch?: string;
  readonly base?: string;
  readonly repo?: RepoSeed;
  readonly scripts?: readonly Script[];
  readonly turns?: number;
  readonly queued?: number;
  readonly held?: boolean;
  readonly pinned?: boolean;
  readonly archived?: boolean;
  readonly parentId?: string;
  readonly broods?: readonly Brood[];
}

export interface NewThread {
  readonly projectId: string;
  readonly title: string;
  readonly executor: ExecutorPick | null;
  readonly mode: PermissionMode;
  readonly checkout: Checkout;
  readonly branch?: string;
  readonly base?: string;
}

export interface ThreadStatus {
  readonly state: ThreadState;
  readonly openTodos: number;
  readonly activeRounds: number;
  readonly lastActivityAt: number;
}

export interface ThreadSampleOptions {
  readonly now: number;
  readonly language: Language;
  readonly seeds: readonly ThreadSeed[];
  readonly executors: readonly ExecutorInstance[];
  readonly project: (projectId: string) => RepoProject | null;
  readonly changed: (threadId: string) => void;
  readonly timers?: Timers;
  readonly pace?: number;
  readonly context?: { readonly share: number; readonly about: boolean } | null;
}

export interface SampleThreads {
  readonly now: () => number;
  readonly seeds: () => readonly ThreadSeed[];
  readonly stateOf: (threadId: string) => ThreadStatus;
  readonly open: (threadId: string) => ThreadSession;
  readonly branches: (projectId: string) => ProjectBranches;
  readonly create: (thread: NewThread) => string;
  readonly rename: (threadId: string, title: string) => boolean;
  readonly remove: (threadId: string) => boolean;
}

export function sampleId(prefix: string, serial: number): string {
  return `${prefix}_01KA${String(serial).padStart(22, "0")}`;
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
type Lineage = v.InferOutput<typeof ThreadLineageSchema>;
type TaskState =
  | { readonly kind: "queued" | "working" | "cancelled" }
  | { readonly kind: "waitingApproval"; readonly roundId: string; readonly requestId: string }
  | { readonly kind: "completed"; readonly result: string }
  | { readonly kind: "failed"; readonly reason: string };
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
  place: number;
  beganAt: number | null;
  model: string | null;
  tokens: number;
  changes: DiffFile[];
  steering: { attemptId: string; messageId: string; state: "pending" | "completed" }[];
  undone: boolean;
}

interface Verdict {
  readonly request: string;
  readonly allowed: boolean;
}

interface Task {
  readonly id: string;
  readonly parentId: string;
  readonly parentRound: string;
  readonly threadId: string;
  readonly roundId: string;
  readonly title: string;
  readonly instruction: string;
  readonly executor: { readonly instanceId: string; readonly model: string | null } | null;
  readonly mode: PermissionMode;
  readonly isolated: boolean;
  startedAt: number | null;
  endedAt: number | null;
  result: string;
  memo: { readonly key: string; readonly facts: ChildFacts } | null;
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
  grep: "search",
  glob: "search",
  todo_write: "plan",
  exit_plan: "plan",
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
  grep: "Grep",
  glob: "Glob",
  todo_write: "TodoWrite",
  exit_plan: "ExitPlanMode",
};

function subjectOf(input: Readonly<Record<string, unknown>>): string | null {
  for (const key of [
    "command",
    "pattern",
    "query",
    "url",
    "file_path",
    "path",
    "description",
    "source",
  ]) {
    const value = input[key];
    if (typeof value === "string" && value !== "") {
      return value.split("\n", 1)[0] ?? value;
    }
  }
  return null;
}

const hunks: Readonly<Record<string, readonly (readonly string[])[]>> = {
  rs: [
    [
      "@@ -41,9 +41,12 @@ impl Bucket {",
      "     fn refill(&mut self, now: Instant) {",
      "-        let elapsed = now - self.last;",
      "-        self.tokens += elapsed.as_secs() as u32 * self.rate;",
      "+        let elapsed = now.saturating_duration_since(self.last);",
      "+        let earned = elapsed.as_secs_f64() * f64::from(self.rate);",
      "+        self.tokens = (self.tokens + earned).min(f64::from(self.burst));",
      "         self.last = now;",
      "     }",
    ],
    [
      "@@ -12,6 +12,13 @@ mod tests {",
      "     use super::*;",
      " ",
      "+    #[test]",
      "+    fn refills_fractions() {",
      "+        let mut bucket = Bucket::new(10, 20);",
      "+        bucket.refill(bucket.last + Duration::from_millis(1500));",
      "+        assert_eq!(bucket.tokens, 15.0);",
      "+    }",
      "+",
      "     #[test]",
      "     fn starts_full() {",
    ],
    [
      "@@ -76,7 +76,9 @@ impl Session {",
      "     pub async fn reconnect(&mut self) -> Result<(), Error> {",
      "-        self.attempts = 0;",
      "-        self.dial().await",
      "+        let delay = self.backoff.next(self.attempts);",
      "+        self.attempts += 1;",
      "+        sleep(delay).await;",
      "+        self.dial().await.inspect(|_| self.attempts = 0)",
      "     }",
      " }",
    ],
  ],
  ts: [
    [
      "@@ -18,7 +18,11 @@ export function migrate(raw: unknown): Settings {",
      "   const parsed = parse(raw);",
      "-  return parsed;",
      "+  if (parsed.version === current) {",
      "+    return parsed;",
      "+  }",
      "+  return upgrade(parsed, current);",
      " }",
      " ",
      " function parse(raw: unknown): Stored {",
    ],
    [
      '@@ -3,6 +3,7 @@ import { read } from "./storage";',
      " ",
      " export interface Stored {",
      "+  readonly version: number;",
      "   readonly theme: string;",
      '   readonly density: "compact" | "cozy";',
      " }",
    ],
  ],
  md: [
    [
      "@@ -8,6 +8,9 @@ ## Unreleased",
      " ",
      " - Reconnects after sleep without losing the queue.",
      "+- Settings are stored with a version and migrate on first read.",
      "+- The rate limiter now credits fractions of an interval.",
      "+",
      " ## 0.4.1",
      " ",
    ],
  ],
  toml: [
    [
      "@@ -11,7 +11,7 @@ [dependencies]",
      ' serde = { version = "1", features = ["derive"] }',
      '-tokio = { version = "1.44", features = ["rt", "time"] }',
      '+tokio = { version = "1.47", features = ["rt", "time", "sync"] }',
      ' tracing = "0.1"',
    ],
  ],
  json: [
    [
      "@@ -14,7 +14,7 @@",
      '   "dependencies": {',
      '-    "valibot": "^1.4.0",',
      '+    "valibot": "^1.5.0",',
      '     "zustand": "^5.0.2"',
      "   },",
    ],
  ],
  text: [
    [
      "@@ -1,4 +1,5 @@",
      " # Notes",
      " ",
      "-Draft.",
      "+Reviewed.",
      "+See the follow-up for the remaining cases.",
      " ",
    ],
  ],
};

function patchOf(path: string, input: Readonly<Record<string, unknown>>): DiffFile {
  const before = typeof input["old_string"] === "string" ? input["old_string"] : "";
  const after = typeof input["new_string"] === "string" ? input["new_string"] : "";
  const extension = path.slice(path.lastIndexOf(".") + 1);
  const family =
    extension === "tsx" ? "ts" : extension === "lock" || extension === "yaml" ? "toml" : extension;
  const known = hunks[family] ?? hunks["text"] ?? [];
  const content = typeof input["content"] === "string" ? input["content"] : null;
  if (content !== null) {
    const rows = content.split("\n");
    const patch = [`@@ -0,0 +1,${String(rows.length)} @@`, ...rows.map((row) => `+${row}`)].join(
      "\n",
    );
    return { path, previousPath: null, change: "added", ...countPatch(patch), patch };
  }
  const written = after !== "" && after !== "…";
  const seeded = known[hash(path) % Math.max(1, known.length)] ?? [];
  const lines = written
    ? [
        `@@ -${String(40 + (hash(path) % 60))},${String(before.split("\n").length)} +${String(40 + (hash(path) % 60))},${String(after.split("\n").length)} @@`,
        ...(before === "" ? [] : before.split("\n").map((line) => `-${line}`)),
        ...after.split("\n").map((line) => `+${line}`),
      ]
    : seeded;
  const patch = lines.join("\n");
  return {
    path,
    previousPath: null,
    change: written && before === "" ? "added" : "modified",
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
  extra: {
    readonly errors?: string | undefined;
    readonly sources?: readonly (readonly [url: string, title: string])[] | undefined;
  } = {},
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
    ...(extra.errors === undefined
      ? {}
      : { streams: { stdout: output ?? "", stderr: extra.errors } }),
    ...(extra.sources === undefined
      ? {}
      : { sources: extra.sources.map(([url, title]) => ({ url, title })) }),
  });
}

function factsOf(
  kind: ToolKind,
  input: Readonly<Record<string, unknown>>,
  done: { readonly changes: readonly DiffFile[]; readonly sources: number | null } | null,
): Readonly<Record<string, unknown>> | null {
  const text = (key: string): string | null => {
    const value = input[key];
    return typeof value === "string" ? value.slice(0, 240) : null;
  };
  const count = (key: string): number | null => {
    const value = input[key];
    return typeof value === "number" ? value : null;
  };
  switch (kind) {
    case "command":
      return {
        kind,
        cwd: null,
        background: input["run_in_background"] === true,
        durationMs: null,
      };
    case "edit":
      return {
        kind,
        insertions: done?.changes.reduce((sum, file) => sum + file.added, 0) ?? null,
        deletions: done?.changes.reduce((sum, file) => sum + file.removed, 0) ?? null,
      };
    case "read":
      return {
        kind,
        path: text("file_path") ?? text("path"),
        startLine: count("offset"),
        lineCount: count("limit"),
      };
    case "search":
      return {
        kind,
        pattern: text("pattern") ?? text("query"),
        scope: text("path"),
        matches: null,
      };
    case "webSearch":
      return { kind, query: text("query"), sources: done?.sources ?? null };
    case "fetch":
      return { kind, url: text("url"), status: null };
    case "agent":
      return { kind, childThreadId: null, taskId: null };
    default:
      return null;
  }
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

const activeChildren: ReadonlySet<string> = new Set(["queued", "working", "waitingApproval"]);

function planning(request: TodoRequest): boolean {
  return request.body.kind === "approval" && (request.body.detail?.plan ?? null) !== null;
}

const waitingScenes: ReadonlySet<Scene> = new Set(["idle", "review", "stopped"]);

const sceneStates: Readonly<Record<Scene, ThreadState>> = {
  idle: "ready",
  review: "check",
  stopped: "ready",
  running: "work",
  stopping: "work",
  approval: "approval",
  approvals: "approval",
  question: "answer",
  plan: "plan",
  limit: "quota",
  failed: "failure",
  interrupted: "unknown",
  uncertain: "unknown",
  agents: "wait",
};

const sceneTodos: Readonly<Partial<Record<Scene, number>>> = {
  approval: 1,
  approvals: 2,
  question: 1,
  plan: 1,
};

const activeScenes: ReadonlySet<Scene> = new Set([
  "running",
  "stopping",
  "approval",
  "approvals",
  "question",
  "plan",
  "agents",
]);

function sceneStatus(seed: ThreadSeed): ThreadStatus {
  const prepared = seed.held === true && (seed.queued ?? 0) > 0 && waitingScenes.has(seed.scene);
  return {
    state: prepared ? "preparation" : sceneStates[seed.scene],
    openTodos: sceneTodos[seed.scene] ?? 0,
    activeRounds: activeScenes.has(seed.scene) ? 1 : 0,
    lastActivityAt: seed.lastActivityAt,
  };
}

function sameStatus(first: ThreadStatus, second: ThreadStatus): boolean {
  return (
    first.state === second.state &&
    first.openTodos === second.openTodos &&
    first.activeRounds === second.activeRounds &&
    first.lastActivityAt === second.lastActivityAt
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
  readonly scripts = new Map<string, readonly Beat[]>();
  readonly paused = new Map<string, Generator<Pause, void, void>>();
  children: () => readonly ChildFacts[] = () => [];
  descendants: () => readonly DescendantFacts[] = () => [];
  review: () => string | null = () => null;
  lineage: Lineage | null = null;
  origin: OriginFacts | null = null;
  parked = false;
  readonly usage = new Map<string, Usage>();
  readonly limits = new Map<string, number | null>();
  readonly replies = new Map<string, Reply>();
  readonly returns = new Map<string, string>();
  readonly attachments = new Map<string, AttachmentFacts>();
  readonly streaming = new Set<string>();
  readonly stopping = new Set<string>();
  readonly details = new Map<string, Body>();
  readonly diffs = new Map<string, readonly DiffFile[]>();
  readonly runs: Run[] = [];
  readonly texts = new Map<string, string>();
  readonly heard = new Map<string, Set<() => void>>();
  readonly previews = new Map<string, SwitchPreview>();
  readonly threadId: string;
  switches: readonly SessionSwitch[] = [];
  facts: ThreadFacts;
  session: string;
  instance: string;
  model: string;
  lastActivityAt: number;
  held: boolean;
  unreviewed: boolean;
  sessions = 1;
  resumes = false;
  placed = 0;
  seq = 0;
  step = 0;
  live = false;
  verdict: Verdict | null = null;
  contextShare: { readonly share: number; readonly about: boolean } | null = null;

  constructor(
    seed: ThreadSeed,
    public at: number,
    model: string,
    readonly now: () => number,
  ) {
    this.threadId = seed.id;
    this.session = `${seed.id}-session`;
    this.instance = seed.executor?.instanceId ?? "unassigned";
    this.model = model;
    this.facts = {
      projectId: seed.projectId,
      worktreeId: null,
      mode: seed.mode,
      modeChange: true,
      executor: seed.executor,
    };
    this.lastActivityAt = seed.lastActivityAt;
    this.held = seed.held === true;
    this.unreviewed = seed.scene === "review";
  }

  id(prefix: string): string {
    this.seq += 1;
    return `${this.threadId}-${prefix}${String(this.seq)}`;
  }

  clock(): number {
    this.at = this.live ? Math.max(this.at + 1, this.now()) : this.at + this.step;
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
      facts: this.facts,
      lineage: this.lineage,
      origin: this.origin,
      messages: [...this.messages.values()],
      rounds: [...this.rounds.values()],
      requests: [...this.requests.values()],
      items: [...this.items.values()],
      captures: [...this.captures.values()],
      operations: [...this.operations.values()],
      switches: this.switches,
      children: this.children(),
      returns: this.returns,
      descendants: this.descendants(),
      review: this.review(),
      usage: [...this.usage.values()],
      limits: this.limits,
      replies: this.replies,
      attachments: this.attachments,
      streaming: this.streaming,
      stopping: this.stopping,
      unresponsive: new Set(),
      context:
        this.contextShare === null
          ? null
          : v.parse(ThreadContextSchema, {
              threadId: this.threadId,
              instanceId: this.instance,
              model: this.model,
              usedTokens: Math.round(this.contextShare.share * 200_000),
              windowTokens: 200_000,
              windowSource: this.contextShare.about ? "estimated" : "catalog",
              autoCompactAt: 190_000,
              observedAt: this.at,
              version: "1",
            }),
      pending: [],
      returned: [],
      problem: null,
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
    instance = this.instance,
  ): Message {
    const before = this.messages.get(id);
    const message = v.parse(MessageSchema, {
      id,
      threadId: this.threadId,
      roundId,
      author:
        author === "person" ? { kind: "person", id: "owner" } : { kind: "executor", id: instance },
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
  const origin = Date.now();
  const now = (): number => options.now + (Date.now() - origin);
  const t = sayIn(options.language);
  const scripts = scriptsFor(options.language);
  const answers = replies(options.language);
  const catalog = { projects: [], executors: options.executors };
  const seeds = new Map(options.seeds.map((seed) => [seed.id, seed]));
  const books = new Map<string, Book>();
  const known = new Map<string, ThreadStatus>();
  const playing = new Map<
    string,
    { gen: Generator<Pause, void, void>; timer: unknown; run: Run }
  >();
  const tasks = new Map<string, Task>();
  const born = new Map<string, Task>();
  const closing = new Set<string>();
  let serial = 1_000;
  let kids = 0;

  const pick = (zh: string, en: string): string => (options.language === "zh" ? zh : en);

  const repos = sampleRepos({
    timers,
    pace,
    project: options.project,
    threads: () => [...seeds.values()],
    rounds: (threadId) => books.get(threadId)?.diffs ?? new Map<string, readonly DiffFile[]>(),
    round: (threadId, roundId) =>
      projectDiff(diffOf(roundId, books.get(threadId)?.diffs.get(roundId) ?? [])),
    moved: (threadId, branch) => {
      const move = (id: string): void => {
        const seed = seeds.get(id);
        if (seed === undefined) {
          return;
        }
        seeds.set(id, { ...seed, branch });
        for (const task of tasksOf(id)) {
          if (!task.isolated) {
            move(task.threadId);
          }
        }
      };
      if (seeds.has(threadId)) {
        move(threadId);
        options.changed(threadId);
      }
    },
  });

  const refuse = (key: string, args: Readonly<Record<string, string | number>> = {}) =>
    Promise.reject<never>(new Refusal(key, args));

  const text = (value: string): InputDraft => ({ text: value, mentions: [], attachments: [] });

  const instanceOf = (pick: ExecutorPick | null): ExecutorInstance | undefined =>
    pick === null ? undefined : options.executors.find((held) => held.id === pick.instanceId);

  const phaseOf = (book: Book, run: Run): string | undefined =>
    book.rounds.get(run.roundId)?.attempt.phase.kind;

  const runningOf = (book: Book): Run | undefined =>
    book.runs.find((run) => phaseOf(book, run) === "working");

  const waitingOf = (book: Book): Run[] =>
    book.runs
      .filter((run) => phaseOf(book, run) === "filed")
      .sort((first, second) => first.place - second.place);

  const lastOf = (book: Book): Run | undefined => {
    for (let at = book.runs.length - 1; at >= 0; at -= 1) {
      const run = book.runs[at];
      if (run !== undefined && !run.undone && phaseOf(book, run) !== "filed") {
        return run;
      }
    }
    return undefined;
  };

  const tasksOf = (threadId: string): Task[] =>
    [...tasks.values()].filter((task) => task.parentId === threadId);

  const taskState = (task: Task): TaskState => {
    const book = books.get(task.threadId);
    const phase = book?.rounds.get(task.roundId)?.attempt.phase;
    if (book === undefined || phase === undefined) {
      return { kind: "cancelled" };
    }
    switch (phase.kind) {
      case "filed":
        return { kind: "queued" };
      case "working": {
        const open = [...book.requests.values()].find(
          (request) => request.roundId === task.roundId && request.state.kind === "open",
        );
        return open === undefined
          ? { kind: "working" }
          : { kind: "waitingApproval", roundId: task.roundId, requestId: open.id };
      }
      case "finished":
        return { kind: "completed", result: task.result };
      case "endedEarly":
        return phase.reason === "failed"
          ? { kind: "failed", reason: phase.failure?.message ?? t("say.sample.failure_overloaded") }
          : { kind: "cancelled" };
      default:
        return { kind: "cancelled" };
    }
  };

  const unfinished = (task: Task): boolean => activeChildren.has(taskState(task).kind);

  const activityOf = (book: Book): ChildFacts["activity"] => {
    if ([...book.requests.values()].some((request) => request.state.kind === "open")) {
      return "waiting";
    }
    return runningOf(book) === undefined ? "idle" : "working";
  };

  const childrenOf = (threadId: string): ChildFacts[] =>
    tasksOf(threadId).map((task) => {
      const state = taskState(task);
      const book = books.get(task.threadId);
      const activity = book === undefined ? "idle" : activityOf(book);
      const title = seeds.get(task.threadId)?.title ?? task.title;
      const key = JSON.stringify([state, activity, title, task.startedAt, task.endedAt]);
      if (task.memo?.key !== key) {
        task.memo = {
          key,
          facts: {
            status: v.parse(ChildStatusSchema, {
              taskId: task.id,
              childCommandId: `${task.id}-cmd`,
              threadId: task.threadId,
              state,
            }),
            title,
            roundId: task.parentRound,
            startedAt: task.startedAt,
            endedAt: task.endedAt,
            instruction: task.instruction,
            activity,
            executor: task.executor,
            mode: task.mode,
            isolated: task.isolated,
          },
        };
      }
      return task.memo.facts;
    });

  const descendantsOf = (threadId: string): DescendantFacts[] =>
    tasksOf(threadId).flatMap((task) => {
      const book = books.get(task.threadId);
      const open =
        book === undefined
          ? []
          : [...book.requests.values()].filter((request) => request.state.kind === "open");
      const own: DescendantFacts[] =
        open.length === 0
          ? []
          : [
              {
                threadId: task.threadId,
                childTaskId: task.id,
                title: seeds.get(task.threadId)?.title ?? task.title,
                requests: open,
                targets: new Map(),
              },
            ];
      return [
        ...own,
        ...descendantsOf(task.threadId).map((deeper) => ({ ...deeper, childTaskId: task.id })),
      ];
    });

  const ownerOf = (threadId: string, request: string): Book | null => {
    for (const task of tasksOf(threadId)) {
      const book = books.get(task.threadId);
      if (book?.requests.get(request)?.state.kind === "open") {
        return book;
      }
      const deeper = ownerOf(task.threadId, request);
      if (deeper !== null) {
        return deeper;
      }
    }
    return null;
  };

  const delegating = (book: Book, run: Run): boolean =>
    !playing.has(book.threadId) &&
    !book.stopping.has(run.attemptId) &&
    tasksOf(book.threadId).some((task) => task.parentRound === run.roundId && unfinished(task));

  const stateOf = (book: Book): ThreadStatus => {
    const todos = [
      ...book.requests.values(),
      ...book.descendants().flatMap((descendant) => descendant.requests),
    ].filter((request) => request.state.kind === "open");
    const running = runningOf(book);
    const last = lastOf(book);
    const phase = last === undefined ? undefined : book.rounds.get(last.roundId)?.attempt.phase;
    const state = ((): ThreadState => {
      if (todos.some((request) => request.body.kind === "approval" && !planning(request))) {
        return "approval";
      }
      if (todos.some((request) => request.body.kind !== "approval")) {
        return "answer";
      }
      if (todos.length > 0) {
        return "plan";
      }
      if (last !== undefined && phase?.kind === "endedEarly" && phase.reason === "failed") {
        return book.limits.has(last.roundId) ? "quota" : "failure";
      }
      if (phase?.kind === "interrupted" || phase?.kind === "uncertain") {
        return "unknown";
      }
      if (running !== undefined) {
        return delegating(book, running) ? "wait" : "work";
      }
      if (book.held && waitingOf(book).length > 0) {
        return "preparation";
      }
      return book.unreviewed && phase?.kind === "finished" ? "check" : "ready";
    })();
    return {
      state,
      openTodos: todos.length,
      activeRounds: running === undefined ? 0 : 1,
      lastActivityAt: book.lastActivityAt,
    };
  };

  const publish = (book: Book): void => {
    book.flush();
    const next = stateOf(book);
    const before = known.get(book.threadId);
    known.set(book.threadId, next);
    if (before === undefined || !sameStatus(before, next)) {
      options.changed(book.threadId);
    }
    const task = born.get(book.threadId);
    const parent = task === undefined ? undefined : books.get(task.parentId);
    if (parent !== undefined) {
      publish(parent);
    }
  };

  const admit = (book: Book, input: InputDraft, held = false, from: string | null = null): Run => {
    book.placed += 1;
    const roundId = book.id("r");
    const run: Run = {
      roundId,
      attemptId: `${roundId}-a1`,
      deliveryId: `${roundId}-d1`,
      messageId: `${roundId}-m`,
      rootId: `${roundId}-root`,
      place: book.placed,
      beganAt: null,
      model: null,
      tokens: 0,
      changes: [],
      steering: [],
      undone: false,
    };
    const attachments = input.attachments.map((staged) => {
      const id = book.id("f");
      const image = isImage(staged.media);
      book.attachments.set(id, {
        name: staged.name,
        bytes: staged.bytes,
        url: image ? `data:${staged.media};base64,${staged.data}` : null,
      });
      return { id, kind: image ? ("image" as const) : ("file" as const) };
    });
    if (from === null) {
      book.message(run.messageId, "person", input.text, roundId, attachments, input.mentions);
    } else {
      book.message(run.messageId, "executor", input.text, roundId, [], [], from);
    }
    book.round(run, { kind: "filed", gate: held ? "held" : "eligible" });
    book.runs.push(run);
    return run;
  };

  const start = (book: Book, run: Run): void => {
    run.beganAt = book.clock();
    run.model = book.model;
    book.round(run, { kind: "working", ...(book.root(run) as object) });
    const task = born.get(book.threadId);
    if (task !== undefined && task.roundId === run.roundId) {
      task.startedAt = run.beganAt;
    }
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
        model: run.model ?? book.model,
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
    failure = t("say.sample.failure_overloaded"),
  ): void => {
    const endedAt = book.clock();
    const root = book.root(run) as object;
    account(book, run);
    if (run.changes.length > 0) {
      book.diffs.set(run.roundId, run.changes);
      repos.touched(book.threadId);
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
                    : {
                        kind: "changed",
                        fileCount: run.changes.length,
                        insertions: run.changes.reduce((sum, file) => sum + file.added, 0),
                        deletions: run.changes.reduce((sum, file) => sum + file.removed, 0),
                      },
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
          failure: { kind: "provider.overloaded", message: failure },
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
    const task = born.get(book.threadId);
    if (task !== undefined && task.roundId === run.roundId) {
      settle(task, book, run, outcome === "finished");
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
    parent: string | null = null,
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
            ...(parent === null ? {} : { parentItemId: parent }),
          };
          const known = factsOf(kind, input, null);
          const early = known === null ? {} : { facts: known };
          book.item({
            ...base,
            ...early,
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
            const wait = Math.min(beat.do === "tool" ? (beat.ms ?? pace) : tick * 20, 2400);
            const rows = kind === "command" && output !== null ? output.split("\n") : [];
            const steps = rows.length > 3 ? 3 : 1;
            for (let step = 1; step <= steps; step += 1) {
              yield Math.round(wait / steps);
              if (step < steps) {
                const partial = rows.slice(0, Math.ceil((rows.length * step) / steps)).join("\n");
                book.details.set(id, bodyOf(input, partial, "running", null, []));
                book.item({
                  ...base,
                  ...early,
                  phase: "progress",
                  outputSummary: partial.slice(0, 240),
                  endedAt: null,
                  status: "running",
                  exitCode: null,
                  changedFiles: 0,
                });
              }
            }
          }
          if (beat.do === "tool" && beat.nested !== undefined && !denied) {
            yield* play(book, run, beat.nested, live, false, id);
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
          const settled = factsOf(kind, input, {
            changes,
            sources: beat.do === "search" ? beat.sources.length : null,
          });
          book.item({
            ...base,
            ...(settled === null ? {} : { facts: settled }),
            phase: "ended",
            outputSummary: output === null ? null : output.slice(0, 240),
            endedAt,
            status: failed ? "failed" : "completed",
            exitCode: exit,
            changedFiles: changes.length,
          });
          book.details.set(
            id,
            bodyOf(input, output, failed ? "failed" : "completed", exit, changes, {
              errors: beat.do === "tool" ? beat.errors : undefined,
              sources: beat.do === "search" ? beat.sources : undefined,
            }),
          );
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

  const bind = (book: Book): Book => {
    book.children = () => childrenOf(book.threadId);
    book.descendants = () => descendantsOf(book.threadId);
    book.contextShare = options.context ?? null;
    books.set(book.threadId, book);
    return book;
  };

  const wake = (book: Book): void => {
    book.live = true;
    book.review = () => {
      if (!book.unreviewed || runningOf(book) !== undefined) {
        return null;
      }
      const run = lastOf(book);
      return run !== undefined && phaseOf(book, run) === "finished" ? run.roundId : null;
    };
  };

  const spawn = (parent: Book, run: Run, kin: Kin, base: ThreadSeed): (() => void) => {
    kids += 1;
    const threadId = sampleId("cnv", 700 + kids);
    const taskId = `${run.roundId}-task${String(kids)}`;
    const executor = completePick(catalog, kin.executor);
    const model = modelOf(instanceOf(executor), executor.model);
    const at = parent.clock();
    const seed: ThreadSeed = {
      id: threadId,
      projectId: base.projectId,
      title: kin.title,
      createdAt: at,
      lastActivityAt: at,
      scene: "idle",
      executor,
      mode: kin.mode,
      parentId: base.id,
      ...(kin.isolated
        ? {
            checkout: "new",
            branch: kin.branch ?? `kraka/agent-${String(kids)}`,
            ...(base.branch === undefined ? {} : { base: base.branch }),
          }
        : {
            ...(base.checkout === undefined ? {} : { checkout: base.checkout }),
            ...(base.branch === undefined ? {} : { branch: base.branch }),
            ...(base.base === undefined ? {} : { base: base.base }),
          }),
    };
    seeds.set(threadId, seed);
    const book = bind(new Book(seed, at, model?.id ?? "sample-model", now));
    book.step = 900;
    book.lineage = v.parse(ThreadLineageSchema, { kind: "child", parentThreadId: base.id });
    book.facts = { ...book.facts, modeChange: false };
    book.origin = { taskId, roundId: run.roundId, mode: kin.mode };
    book.parked = kin.outcome === "queued";
    const first = admit(book, text(kin.instruction), false, parent.instance);
    const task: Task = {
      id: taskId,
      parentId: base.id,
      parentRound: run.roundId,
      threadId,
      roundId: first.roundId,
      title: kin.title,
      instruction: kin.instruction,
      executor: { instanceId: executor.instanceId, model: executor.model?.id ?? null },
      mode: kin.mode,
      isolated: kin.isolated,
      startedAt: null,
      endedAt: null,
      result: "",
      memo: null,
    };
    tasks.set(taskId, task);
    born.set(threadId, task);
    if (kin.outcome === "queued") {
      book.scripts.set(first.roundId, [...kin.beats, ...(kin.rest ?? [])]);
      wake(book);
      return () => undefined;
    }
    start(book, first);
    return () => {
      const beats = play(book, first, kin.beats, false, false);
      drain(beats);
      for (const grow of (kin.kin ?? []).map((inner) => spawn(book, first, inner, seed))) {
        grow();
      }
      switch (kin.outcome) {
        case "working":
          book.scripts.set(first.roundId, kin.rest ?? []);
          book.resumes = !tasksOf(threadId).some(unfinished);
          break;
        case "waiting":
          book.scripts.set(first.roundId, kin.rest ?? []);
          book.paused.set(first.roundId, beats);
          break;
        case "completed":
          end(book, first, "finished");
          break;
        case "failed":
          end(book, first, "failed", kin.reason);
          break;
        case "cancelled": {
          const item = [...book.items.values()].at(-1);
          const detail = item === undefined ? undefined : book.details.get(item.id);
          if (item !== undefined && item.kind === "toolActivity" && detail !== undefined) {
            book.item({ ...item, status: "unknown", exitCode: null });
            book.details.set(
              item.id,
              v.parse(ToolActivityBodySchema, { ...detail, status: "unknown", success: null }),
            );
          }
          end(book, first, "stopped");
          break;
        }
      }
      for (const script of kin.follow ?? []) {
        book.at += 3 * minute;
        const next = admit(book, text(script.prompt));
        start(book, next);
        drain(play(book, next, script.beats, false));
      }
      book.lastActivityAt = book.at;
      wake(book);
    };
  };

  const build = (seed: ThreadSeed): Book => {
    const pool = seed.scripts ?? scripts;
    const turns = seed.scripts?.length ?? seed.turns ?? 2 + (hash(seed.id) % 4);
    const begin = seed.lastActivityAt - (turns + 1) * 7 * minute;
    const model = modelOf(instanceOf(seed.executor), seed.executor?.model ?? null);
    const book = bind(new Book(seed, begin, model?.id ?? "sample-model", now));
    book.step = 900;
    const offset = hash(seed.id);
    for (let at = 0; at < turns; at += 1) {
      const script = pool[(seed.scripts === undefined ? offset + at : at) % pool.length];
      if (script === undefined) {
        continue;
      }
      book.at = begin + at * 7 * minute;
      const run = admit(book, text(script.prompt));
      start(book, run);
      drain(play(book, run, script.beats, false));
    }
    book.at = seed.lastActivityAt - minute;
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
    const approving = (delegated: boolean): void => {
      const run = last(scripts[1]?.prompt ?? "", approvalBeats(options.language));
      if (!delegated) {
        return;
      }
      for (const grow of (seed.broods?.[0]?.kin ?? []).map((kin) => spawn(book, run, kin, seed))) {
        grow();
      }
    };
    switch (seed.scene) {
      case "idle":
      case "review":
        break;
      case "running": {
        const run = admit(book, text(liveScript(options.language).prompt));
        start(book, run);
        book.resumes = true;
        break;
      }
      case "approval":
        approving(false);
        break;
      case "approvals":
        approving(true);
        break;
      case "question":
        last(scripts[3]?.prompt ?? "", questionBeats(options.language));
        break;
      case "plan":
        planned();
        break;
      case "limit": {
        const run = begun();
        end(book, run, "failed");
        book.limits.set(run.roundId, options.now + 42 * minute);
        break;
      }
      case "failed":
        end(book, begun(), "failed");
        break;
      case "stopped":
        end(book, begun(), "stopped");
        break;
      case "interrupted":
        end(book, begun(), "interrupted");
        break;
      case "uncertain": {
        const run = admit(book, text(first?.prompt ?? ""));
        book.round(run, { kind: "uncertain", next: "inspectInput" });
        break;
      }
      case "stopping":
        book.stopping.add(begun().attemptId);
        break;
      case "agents": {
        const broods = seed.broods ?? [{ kin: [] }];
        broods.forEach((brood, index) => {
          book.at = seed.lastActivityAt - minute - (broods.length - 1 - index) * 9 * minute;
          const run = admit(book, text(brood.prompt ?? first?.prompt ?? ""));
          start(book, run);
          drain(play(book, run, brood.beats ?? partial, false, false));
          for (const grow of brood.kin.map((kin) => spawn(book, run, kin, seed))) {
            grow();
          }
          const waits =
            brood.kin.length === 0 ||
            tasksOf(seed.id).some((task) => task.parentRound === run.roundId && unfinished(task));
          if (waits) {
            book.scripts.set(run.roundId, brood.close ?? []);
          } else {
            drain(play(book, run, brood.close ?? [], false));
          }
        });
        break;
      }
    }
    for (let at = 0; at < (seed.queued ?? 0); at += 1) {
      const script = scripts[(offset + at + 2) % scripts.length];
      admit(book, text(script?.prompt ?? ""), book.held);
    }
    wake(book);
    return book;
  };

  const bookOf = (threadId: string): Book | null => {
    const held = books.get(threadId);
    if (held !== undefined) {
      return held;
    }
    const seed = seeds.get(threadId);
    if (seed === undefined) {
      return null;
    }
    const book = build(seed);
    known.set(threadId, sceneStatus(seed));
    publish(book);
    return book;
  };

  const stepOn = (threadId: string): void => {
    const book = books.get(threadId);
    const show = playing.get(threadId);
    if (book === undefined || show === undefined) {
      return;
    }
    const step = show.gen.next();
    if (step.done === true) {
      playing.delete(threadId);
      book.lastActivityAt = now();
      if (book.held || !advance(book)) {
        book.unreviewed = born.get(threadId)?.roundId !== show.run.roundId;
        publish(book);
      }
      return;
    }
    publish(book);
    if (step.value === "hold") {
      return;
    }
    show.timer = timers.set(() => {
      stepOn(threadId);
    }, step.value);
  };

  const stage = (book: Book, run: Run, beats: readonly Beat[]): void => {
    playing.set(book.threadId, { gen: play(book, run, beats, true), timer: null, run });
    publish(book);
    stepOn(book.threadId);
  };

  function advance(book: Book, wanted?: string): boolean {
    if (book.parked || playing.has(book.threadId) || runningOf(book) !== undefined) {
      return false;
    }
    const waiting = waitingOf(book);
    const run = waiting.find((held) => held.roundId === wanted) ?? waiting[0];
    if (run === undefined) {
      return false;
    }
    start(book, run);
    book.unreviewed = false;
    book.lastActivityAt = now();
    stage(book, run, answers[(run.place + hash(book.threadId)) % answers.length] ?? []);
    return true;
  }

  function launch(task: Task): void {
    const book = books.get(task.threadId);
    const run = book?.runs.find((held) => held.roundId === task.roundId);
    if (book === undefined || run === undefined || phaseOf(book, run) !== "filed") {
      return;
    }
    const beats = book.scripts.get(run.roundId) ?? [];
    book.scripts.delete(run.roundId);
    book.parked = false;
    start(book, run);
    book.unreviewed = false;
    book.lastActivityAt = now();
    stage(book, run, beats);
  }

  function conclude(book: Book, roundId: string): void {
    const run = book.runs.find((held) => held.roundId === roundId);
    const beats = book.scripts.get(roundId);
    if (
      run === undefined ||
      beats === undefined ||
      closing.has(book.threadId) ||
      playing.has(book.threadId) ||
      book.paused.has(roundId) ||
      book.stopping.has(run.attemptId) ||
      phaseOf(book, run) !== "working"
    ) {
      return;
    }
    const mine = tasksOf(book.threadId).filter((task) => task.parentRound === roundId);
    if (mine.some(unfinished)) {
      return;
    }
    book.scripts.delete(roundId);
    book.lastActivityAt = now();
    stage(
      book,
      run,
      mine.some((task) => taskState(task).kind === "completed")
        ? beats
        : [
            {
              do: "say",
              text: pick(
                "交出去的任务都没有交回结果，这一轮先到这里。",
                "None of the delegated tasks returned a result, so this round ends here.",
              ),
            },
          ],
    );
  }

  function settle(task: Task, book: Book, run: Run, finished: boolean): void {
    task.endedAt = book.at;
    const parent = books.get(task.parentId);
    if (parent === undefined) {
      return;
    }
    parent.at = Math.max(parent.at, book.at);
    if (finished) {
      for (const message of book.messages.values()) {
        if (
          message.roundId === run.roundId &&
          message.id !== run.messageId &&
          message.author.kind === "executor" &&
          message.text !== ""
        ) {
          task.result = message.text;
        }
      }
      if (task.result !== "" && parent.rounds.has(task.parentRound)) {
        const returned = parent.id("m");
        parent.returns.set(returned, task.id);
        parent.message(returned, "executor", task.result, task.parentRound, [], [], book.instance);
      }
    }
    if (!parent.live || closing.has(parent.threadId)) {
      return;
    }
    parent.lastActivityAt = now();
    const next = tasksOf(parent.threadId).find((held) => taskState(held).kind === "queued");
    if (next !== undefined) {
      launch(next);
    }
    conclude(parent, task.parentRound);
  }

  function cancel(task: Task): void {
    const book = books.get(task.threadId);
    if (book === undefined) {
      return;
    }
    const run = book.runs.find((held) => held.roundId === task.roundId);
    if (run !== undefined && phaseOf(book, run) === "filed") {
      book.parked = false;
      book.scripts.delete(run.roundId);
      start(book, run);
    }
    halt(book);
  }

  const hold = (book: Book, held: boolean): void => {
    book.held = held;
    for (const run of waitingOf(book)) {
      book.round(run, { kind: "filed", gate: held ? "held" : "eligible" });
    }
  };

  const resolve = (book: Book, request: string, reply: Reply, allowed: boolean): void => {
    const owner = ownerOf(book.threadId, request);
    if (owner !== null) {
      book.lastActivityAt = now();
      resolve(owner, request, reply, allowed);
      return;
    }
    const open = book.requests.get(request);
    if (open === undefined || open.state.kind !== "open") {
      return;
    }
    const run = book.runs.find((held) => held.roundId === open.roundId);
    if (run === undefined) {
      return;
    }
    const answer = book.id("m");
    book.message(answer, "person", "", run.roundId);
    book.replies.set(request, reply);
    book.requests.set(
      request,
      v.parse(TodoRequestSchema, {
        ...open,
        state: {
          kind: "answered",
          route: open.state.route,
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
        version: String(Number(open.version) + 1),
      }),
    );
    book.verdict = { request, allowed };
    book.lastActivityAt = now();
    const paused = book.paused.get(run.roundId);
    if (!playing.has(book.threadId) && paused !== undefined) {
      const scripted = book.scripts.get(run.roundId) ?? [];
      book.paused.delete(run.roundId);
      book.scripts.delete(run.roundId);
      drain(paused);
      book.verdict = null;
      playing.set(book.threadId, {
        gen: play(
          book,
          run,
          allowed
            ? scripted
            : [
                {
                  do: "say",
                  text: pick(
                    "这条命令没有获得批准，所以我没有运行它，先停在这里。",
                    "The command was not approved, so I did not run it and stopped here.",
                  ),
                },
              ],
          true,
        ),
        timer: null,
        run,
      });
    } else if (!playing.has(book.threadId)) {
      const rest = answers[(run.place + hash(book.threadId)) % answers.length] ?? [];
      const tail = rest.filter((beat) => beat.do === "say").slice(-1);
      const item = [...book.items.values()].find(
        (held) =>
          held.kind === "toolActivity" &&
          open.body.kind === "approval" &&
          held.source.callId === open.body.requestedTool?.id,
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
    publish(book);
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

  const halt = (book: Book): void => {
    const show = playing.get(book.threadId);
    const run = show?.run ?? runningOf(book);
    if (run === undefined) {
      return;
    }
    show?.gen.return();
    if (show !== undefined) {
      timers.clear(show.timer);
    }
    playing.delete(book.threadId);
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
    closing.add(book.threadId);
    for (const task of tasksOf(book.threadId)) {
      if (task.parentRound === run.roundId && unfinished(task)) {
        cancel(task);
      }
    }
    closing.delete(book.threadId);
    for (const held of book.paused.values()) {
      held.return();
    }
    book.paused.clear();
    book.scripts.delete(run.roundId);
    book.resumes = false;
    book.stopping.delete(run.attemptId);
    end(book, run, "stopped");
    if (waitingOf(book).length > 0) {
      hold(book, true);
    }
    book.lastActivityAt = now();
    publish(book);
  };

  const interrupt = (book: Book): boolean => {
    const show = playing.get(book.threadId);
    const run = show?.run ?? runningOf(book);
    if (run === undefined) {
      return false;
    }
    if (show !== undefined) {
      timers.clear(show.timer);
    }
    book.stopping.add(run.attemptId);
    publish(book);
    timers.set(() => {
      if (book.stopping.has(run.attemptId) && phaseOf(book, run) === "working") {
        halt(book);
      }
    }, 600);
    return true;
  };

  const preview = (book: Book, pick: ExecutorPick): SwitchPreview => {
    const instance = instanceOf(pick);
    const model = modelOf(instance, pick.model);
    const rejected: SwitchPreview = {
      id: book.id("sw"),
      kind: "reject",
      executor: pick,
      effectiveAt: null,
      refusal: "targetUnavailable",
      coverage: null,
      omitted: null,
      carried: 0,
      historyTokens: null,
      windowTokens: null,
    };
    if (
      instance === undefined ||
      !usableExecutor(instance) ||
      model === null ||
      model.unavailable !== null
    ) {
      return rejected;
    }
    const executor = completePick(catalog, pick);
    const accepted = { ...rejected, executor, refusal: null };
    const current = book.facts.executor;
    if (samePick(current, executor)) {
      return { ...accepted, kind: "reuseSession" };
    }
    if (current?.instanceId === executor.instanceId) {
      return {
        ...accepted,
        kind: "changeModel",
        effectiveAt: runningOf(book) === undefined ? "now" : "nextTurn",
      };
    }
    const written = [...book.messages.values()].reduce(
      (total, message) => total + message.text.length,
      0,
    );
    return {
      ...accepted,
      kind: "createWithHandoff",
      coverage: "complete",
      omitted: 0,
      carried: book.messages.size,
      historyTokens: Math.round(written / 3.4) + book.runs.length * 220,
      windowTokens: 200_000,
    };
  };

  const adopt = (book: Book, chosen: SwitchPreview): void => {
    const instance = instanceOf(chosen.executor);
    const model = modelOf(instance, chosen.executor.model);
    const at = book.clock();
    book.facts = { ...book.facts, executor: chosen.executor };
    const seed = seeds.get(book.threadId);
    if (seed !== undefined) {
      seeds.set(book.threadId, { ...seed, executor: chosen.executor });
      options.changed(book.threadId);
    }
    book.model = model?.id ?? "sample-model";
    if (chosen.kind === "createWithHandoff") {
      book.sessions += 1;
      book.instance = chosen.executor.instanceId;
      book.session = `${book.threadId}-session${String(book.sessions)}`;
    }
    const name =
      chosen.kind === "changeModel"
        ? (model?.name ?? book.model)
        : [instance?.name, model?.name].filter((part) => part !== undefined).join(" · ");
    book.switches = [...book.switches, { id: chosen.id, at, name }];
    book.lastActivityAt = now();
    publish(book);
  };

  const absent = (): ThreadSession => {
    const missing = (): Promise<never> => refuse("err.conv.not_found");
    return {
      state: new Store<ThreadSnapshot>({ ...emptyThread, ready: true }),
      live: { get: () => "", subscribe: () => () => undefined },
      close: () => undefined,
      older: () => Promise.resolve(),
      send: missing,
      stop: missing,
      forceStop: missing,
      decide: missing,
      answer: missing,
      readReply: missing,
      submitSecret: missing,
      sendQueuedNow: missing,
      editQueued: missing,
      cancelQueued: missing,
      reorderQueue: missing,
      releaseQueue: missing,
      revert: missing,
      fork: missing,
      repo: new Store<RepoState>(unversioned),
      changes: missing,
      branches: missing,
      createBranch: missing,
      checkoutBranch: missing,
      pullBranch: missing,
      publish: missing,
      linkPull: missing,
      unlinkPull: missing,
      watchPull: missing,
      checkLog: missing,
      toolDetail: missing,
      cancelChild: missing,
      stopChildren: missing,
      retry: missing,
      compact: missing,
      previewSwitch: missing,
      switchSession: missing,
      clear: missing,
      markReviewed: missing,
      takeReturned: missing,
      setMode: missing,
    };
  };

  const create = (thread: NewThread, turns?: number): string => {
    serial += 1;
    const id = sampleId("cnv", serial);
    const at = now();
    seeds.set(id, {
      id,
      projectId: thread.projectId,
      title: thread.title,
      createdAt: at,
      lastActivityAt: at,
      scene: "idle",
      executor: thread.executor,
      mode: thread.mode,
      checkout: thread.checkout,
      ...(thread.branch === undefined ? {} : { branch: thread.branch }),
      ...(thread.base === undefined ? {} : { base: thread.base }),
      ...(turns === undefined ? {} : { turns }),
    });
    options.changed(id);
    return id;
  };

  const sessionOf = (book: Book): ThreadSession => {
    const threadId = book.threadId;
    const queuedRun = (roundId: string): Run | undefined =>
      waitingOf(book).find((run) => run.roundId === roundId);
    const drop = (run: Run): void => {
      book.rounds.delete(run.roundId);
      book.runs.splice(book.runs.indexOf(run), 1);
    };
    const assigned = (roundId: string): Task | undefined => {
      const task = born.get(threadId);
      return task !== undefined && task.roundId === roundId && book.parked ? task : undefined;
    };
    const send = (input: InputDraft): Promise<void> => {
      if (input.text === "" && input.mentions.length === 0 && input.attachments.length === 0) {
        return refuse("err.proto.invalid_params", { path: "input" });
      }
      const busy = runningOf(book) !== undefined;
      const run = admit(book, input, book.held);
      book.lastActivityAt = now();
      if (busy || !advance(book, run.roundId)) {
        publish(book);
      }
      return Promise.resolve();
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
      send,
      stop: () => (interrupt(book) ? Promise.resolve() : refuse("err.turn.not_running")),
      forceStop: () => {
        halt(book);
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
        if (run === undefined) {
          return Promise.resolve();
        }
        const own = assigned(roundId);
        if (own !== undefined) {
          launch(own);
          return Promise.resolve();
        }
        const current = runningOf(book);
        if (current === undefined) {
          advance(book, roundId);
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
            current.steering = current.steering.map((sent) =>
              sent === steer ? { ...sent, state: "completed" } : sent,
            );
            const held = book.rounds.get(current.roundId);
            if (held !== undefined) {
              book.round(current, held.attempt.phase);
              book.flush();
            }
          }, 1600);
        }
        publish(book);
        return Promise.resolve();
      },
      editQueued: (roundId, next) => {
        const run = queuedRun(roundId);
        if (run !== undefined && assigned(roundId) === undefined) {
          book.message(run.messageId, "person", next, roundId);
          book.flush();
        }
        return Promise.resolve();
      },
      cancelQueued: (roundId) => {
        const run = queuedRun(roundId);
        const own = assigned(roundId);
        if (own !== undefined) {
          cancel(own);
        } else if (run !== undefined) {
          drop(run);
          book.messages.delete(run.messageId);
          publish(book);
        }
        return Promise.resolve();
      },
      reorderQueue: (roundIds) => {
        const waiting = waitingOf(book);
        const wanted = roundIds.flatMap((roundId) => {
          const run = waiting.find((held) => held.roundId === roundId);
          return run === undefined ? [] : [run];
        });
        if (wanted.length !== waiting.length || new Set(wanted).size !== waiting.length) {
          return refuse("err.queue.changed");
        }
        const places = waiting.map((run) => run.place);
        wanted.forEach((run, index) => {
          const place = places[index];
          const round = book.rounds.get(run.roundId);
          if (place !== undefined && round !== undefined && run.place !== place) {
            run.place = place;
            book.round(run, round.attempt.phase);
          }
        });
        publish(book);
        return Promise.resolve();
      },
      releaseQueue: () => {
        if (!book.held) {
          return refuse("err.queue.not_held");
        }
        hold(book, false);
        if (!advance(book)) {
          publish(book);
        }
        return Promise.resolve();
      },
      revert: (roundId) => {
        const from = book.runs.findIndex((run) => run.roundId === roundId);
        if (from === -1) {
          return refuse("err.conv.not_found");
        }
        if (runningOf(book) !== undefined) {
          return refuse("err.conv.turn_active");
        }
        for (const run of book.runs.slice(from)) {
          const round = book.rounds.get(run.roundId);
          if (round !== undefined && round.attempt.phase.kind !== "filed") {
            run.undone = true;
            book.round(run, round.attempt.phase);
          }
        }
        publish(book);
        return later(() => book.messages.get(book.runs[from]?.messageId ?? "")?.text ?? "");
      },
      fork: () => {
        const seed = seeds.get(threadId);
        if (seed === undefined) {
          return refuse("err.conv.not_found");
        }
        return Promise.resolve(
          create({
            projectId: seed.projectId,
            title: seed.title,
            executor: book.facts.executor,
            mode: seed.mode,
            checkout: seed.checkout ?? "current",
          }),
        );
      },
      ...repos.session(threadId),
      toolDetail: (itemId) =>
        later(() =>
          projectToolDetail(book.details.get(itemId) ?? bodyOf({}, null, "unknown", null, [])),
        ),
      cancelChild: (taskId) => {
        const task = tasks.get(taskId);
        if (task === undefined || task.parentId !== threadId) {
          return refuse("err.conv.not_found");
        }
        cancel(task);
        return Promise.resolve();
      },
      stopChildren: () => {
        const mine = tasksOf(threadId).filter(unfinished);
        closing.add(threadId);
        for (const task of mine) {
          cancel(task);
        }
        closing.delete(threadId);
        for (const roundId of new Set(mine.map((task) => task.parentRound))) {
          conclude(book, roundId);
        }
        return Promise.resolve(mine.length);
      },
      retry: (roundId) => {
        const run = book.runs.find((held) => held.roundId === roundId);
        const prompt = run === undefined ? undefined : book.messages.get(run.messageId);
        return prompt === undefined ? refuse("err.conv.not_found") : send(text(prompt.text));
      },
      compact: () => {
        operate(book, "compact");
        return Promise.resolve();
      },
      previewSwitch: (pick) => {
        const made = preview(book, pick);
        book.previews.set(made.id, made);
        return later(() => made, 120);
      },
      switchSession: (previewId) => {
        const chosen = book.previews.get(previewId);
        if (chosen === undefined) {
          return refuse("err.handoff.preview_stale");
        }
        book.previews.delete(previewId);
        if (chosen.kind === "reject") {
          return refuse("err.binding.executor_unavailable");
        }
        if (chosen.kind !== "reuseSession") {
          book.previews.clear();
          adopt(book, chosen);
        }
        return Promise.resolve();
      },
      clear: () => {
        operate(book, "clear");
        return Promise.resolve();
      },
      markReviewed: () => {
        book.unreviewed = false;
        publish(book);
        return Promise.resolve();
      },
      takeReturned: () => refuse("err.conv.not_found"),
      readReply: () => Promise.resolve(),
      setMode: (mode) => {
        if (book.lineage?.kind === "child") {
          return refuse("err.mode.delegation");
        }
        const ceiling = instanceOf(book.facts.executor)?.ceiling ?? "ask";
        if (!withinCeiling(mode, ceiling) && !withinCeiling(mode, book.facts.mode ?? "ask")) {
          return refuse("err.mode.executor");
        }
        book.facts = { ...book.facts, mode };
        const seed = seeds.get(threadId);
        if (seed !== undefined) {
          seeds.set(threadId, { ...seed, mode });
          options.changed(threadId);
        }
        publish(book);
        return Promise.resolve();
      },
    };
  };

  const forget = (threadId: string): void => {
    for (const task of tasksOf(threadId)) {
      forget(task.threadId);
    }
    const show = playing.get(threadId);
    if (show !== undefined) {
      show.gen.return();
      timers.clear(show.timer);
      playing.delete(threadId);
    }
    const own = born.get(threadId);
    if (own !== undefined) {
      tasks.delete(own.id);
      born.delete(threadId);
    }
    seeds.delete(threadId);
    books.delete(threadId);
    known.delete(threadId);
    repos.removed(threadId);
  };

  for (const seed of options.seeds) {
    if (seed.broods !== undefined) {
      build(seed);
    }
  }
  for (const book of books.values()) {
    book.flush();
    known.set(book.threadId, stateOf(book));
  }

  return {
    now,
    seeds: () => [...seeds.values()],
    stateOf: (threadId) => {
      const book = books.get(threadId);
      if (book !== undefined) {
        return stateOf(book);
      }
      const seed = seeds.get(threadId);
      return seed === undefined
        ? { state: "ready", openTodos: 0, activeRounds: 0, lastActivityAt: 0 }
        : sceneStatus(seed);
    },
    open: (threadId) => {
      const book = bookOf(threadId);
      if (book === null) {
        return absent();
      }
      const run = runningOf(book);
      if (book.resumes && run !== undefined) {
        const scripted = book.scripts.get(run.roundId);
        book.resumes = false;
        book.scripts.delete(run.roundId);
        stage(book, run, scripted ?? liveScript(options.language).beats);
      }
      return sessionOf(book);
    },
    branches: repos.branches,
    create: (thread) => create(thread, 0),
    rename: (threadId, title) => {
      const seed = seeds.get(threadId);
      if (seed === undefined) {
        return false;
      }
      seeds.set(threadId, { ...seed, title });
      const book = books.get(threadId);
      if (book !== undefined && born.has(threadId)) {
        publish(book);
      }
      options.changed(threadId);
      return true;
    },
    remove: (threadId) => {
      if (!seeds.has(threadId)) {
        return false;
      }
      const task = born.get(threadId);
      if (task !== undefined && unfinished(task)) {
        cancel(task);
      }
      forget(threadId);
      const parent = task === undefined ? undefined : books.get(task.parentId);
      if (parent !== undefined) {
        publish(parent);
      }
      options.changed(threadId);
      return true;
    },
  };
}

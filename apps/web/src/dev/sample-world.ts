import { type Cast, type Family, familyOf } from "./family-sample";
import { markdownScript } from "./markdown-sample";
import { sampleQuotas } from "./quota-sample";
import { sampleUsage } from "./usage-sample";
import { toolsScripts } from "./tools-sample";
import {
  type Catalog,
  type Checkout,
  type Connection,
  type ExecutorInstance,
  type ExecutorPick,
  type FileHit,
  type Language,
  type ListChange,
  type ListLifecycle,
  type ListRow,
  type ListThread,
  type MessageKey,
  type ModelOption,
  type PermissionMode,
  Refusal,
  type ThreadState,
  type WorkFile,
  type WorkProject,
  maxTitle,
  missingOf,
  plainDetail,
  readyReadiness,
  sayIn,
  snoozedUntil,
} from "@kraka/interface-core";
import { Store } from "../lib/store";
import { sampleDevices, samplePairing } from "./sample-devices";
import { sampleExecutorSetup, sampleExecutorsClient } from "./sample-executors";
import { type SampleFlags, defaultFlags } from "./sample-flags";
import type { MachineScope, ThreadList, ThreadListClient, WorkClient } from "../platform/contract";
import { type SampleAccess, sampleProjects } from "./sample-projects";
import type { RepoProject, RepoSeed } from "./sample-repo";
import {
  type Scene,
  type ThreadSeed,
  type ThreadStatus,
  type Timers,
  realTimers,
  sampleId,
  sampleThreads,
} from "./sample-thread";

export interface SampleShape {
  readonly environmentId: string;
  readonly projects: readonly WorkProject[];
  readonly scratch: string;
  readonly recent: readonly Draft[];
  readonly earlier: readonly Draft[];
  readonly local: boolean | null;
}

export interface SampleOptions {
  readonly language: Language;
  readonly shape?: SampleShape;
  readonly now?: number;
  readonly timers?: Timers;
  readonly pace?: number;
  readonly access?: SampleAccess;
  readonly flags?: SampleFlags;
}

type SampleTitle = Exclude<
  Extract<MessageKey, `say.sample.${string}`>,
  `say.sample.script_${string}`
>;

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const recentSettled = 25;

const project = {
  atlas: sampleId("prj", 1),
  harbor: sampleId("prj", 2),
  notes: sampleId("prj", 3),
  tidepool: sampleId("prj", 4),
  scratch: sampleId("prj", 5),
} as const;

const projects: readonly WorkProject[] = [
  {
    id: project.atlas,
    name: "atlas",
    root: "/srv/example/atlas",
    repository: true,
    scratch: false,
  },
  {
    id: project.harbor,
    name: "Harbor API",
    root: "/srv/example/harbor",
    repository: true,
    scratch: false,
  },
  {
    id: project.notes,
    name: "field-notes",
    root: "/srv/example/field-notes",
    repository: false,
    scratch: false,
  },
  {
    id: project.tidepool,
    name: "tidepool",
    root: "/srv/example/tidepool",
    repository: true,
    scratch: false,
  },
  { id: project.scratch, name: "scratch", root: null, repository: false, scratch: true },
];

type Repository = Omit<RepoProject, "root">;

const untracked: Repository = {
  forge: { kind: "unavailable", reason: "noRemote" },
  head: "main",
  branches: [{ name: "main", remote: null }],
};

const repositories: Readonly<Record<string, Repository>> = {
  [project.atlas]: {
    forge: { kind: "ready", repository: "northwind/atlas", account: "sample-user" },
    head: "main",
    branches: [
      { name: "main", remote: { ahead: 0, behind: 3 } },
      { name: "release/0.4", remote: { ahead: 0, behind: 0 } },
      { name: "feature/offline-cache", remote: { ahead: 2, behind: 1 } },
      { name: "fix/cursor-drift", remote: null },
      { name: "spike/wasm-parser", remote: null },
    ],
  },
  [project.harbor]: {
    forge: { kind: "unavailable", reason: "notLoggedIn" },
    head: "main",
    branches: [
      { name: "main", remote: { ahead: 0, behind: 0 } },
      { name: "develop", remote: { ahead: 0, behind: 2 } },
      { name: "feature/rate-limits", remote: { ahead: 1, behind: 0 } },
      { name: "fix/pool-timeouts", remote: null },
    ],
  },
  [project.tidepool]: {
    ...untracked,
    branches: [
      ...untracked.branches,
      { name: "develop", remote: null },
      { name: "feature/tide-tables", remote: null },
      { name: "fix/sensor-drift", remote: null },
    ],
  },
};

const instance = {
  claude: sampleId("exe", 1),
  codex: sampleId("exe", 2),
  opencode: sampleId("exe", 3),
  pi: sampleId("exe", 4),
  acp: sampleId("exe", 5),
} as const;

const effort: ModelOption = { key: "effort", kind: "enum", values: ["low", "medium", "high"] };
const thinking: ModelOption = { key: "thinking", kind: "boolean", values: [] };

const capabilities = [
  "startSession",
  "resumeSessionAfterProcessExit",
  "submitTextInput",
  "submitImageInput",
  "submitFileInput",
  "streamResponse",
  "exposeReasoning",
  "reportToolActivity",
  "reportRoundEnd",
  "reportFileChanges",
  "updatePlan",
  "stopRound",
  "steerCurrentRound",
  "queueNextInput",
  "requestCommandApproval",
  "requestFileApproval",
  "askStructuredQuestion",
  "answerApprovalChoices",
  "selectPermissionMode",
  "forkAtRound",
  "rollbackRounds",
  "compactContext",
  "clearSession",
  "readHistory",
  "reportChildWork",
  "listModels",
  "changeModel",
  "setModelOptions",
  "reportTokenUsage",
] as const;

function executorsOf(language: Language): readonly ExecutorInstance[] {
  const unreachable = sayIn(language)("why.model.endpoint_unreachable");
  const listed: readonly Omit<ExecutorInstance, "readiness" | "detail">[] = [
    {
      id: instance.claude,
      family: "claude-code",
      name: "Claude Code",
      enabled: true,
      signedIn: "yes",
      ceiling: "open",
      mode: "edits",
      models: [
        {
          id: "claude-opus-5-5",
          name: "Claude Opus 5.5",
          isDefault: true,
          contextWindowTokens: null,
          options: [effort],
          unavailable: null,
        },
        {
          id: "claude-sonnet-5-5",
          name: "Claude Sonnet 5.5",
          isDefault: false,
          contextWindowTokens: null,
          options: [effort],
          unavailable: null,
        },
        {
          id: "claude-haiku-5",
          name: "Claude Haiku 5",
          isDefault: false,
          contextWindowTokens: null,
          options: [thinking],
          unavailable: null,
        },
      ],
      capabilities,
    },
    {
      id: instance.codex,
      family: "codex",
      name: "Codex",
      enabled: true,
      signedIn: "yes",
      ceiling: "open",
      mode: "ask",
      models: [
        {
          id: "gpt-5.5",
          name: "GPT-5.5",
          isDefault: true,
          contextWindowTokens: null,
          options: [effort],
          unavailable: null,
        },
        {
          id: "gpt-5.5-mini",
          name: "GPT-5.5 mini",
          isDefault: false,
          contextWindowTokens: null,
          options: [effort],
          unavailable: null,
        },
      ],
      capabilities,
    },
    {
      id: instance.opencode,
      family: "opencode",
      name: "OpenCode",
      enabled: true,
      signedIn: "yes",
      ceiling: "edits",
      mode: "edits",
      models: [
        {
          id: "anthropic/claude-sonnet-5-5",
          name: "Claude Sonnet 5.5",
          isDefault: true,
          contextWindowTokens: null,
          options: [],
          unavailable: null,
        },
        {
          id: "openai/gpt-5.5",
          name: "GPT-5.5",
          isDefault: false,
          contextWindowTokens: null,
          options: [],
          unavailable: null,
        },
        {
          id: "local/qwen3-coder-30b",
          name: "Qwen3 Coder 30B",
          isDefault: false,
          contextWindowTokens: null,
          options: [],
          unavailable: unreachable,
        },
      ],
      capabilities,
    },
    {
      id: instance.pi,
      family: "pi",
      name: "Pi",
      enabled: true,
      signedIn: "no",
      ceiling: "ask",
      mode: "ask",
      models: [
        {
          id: "claude-sonnet-5-5",
          name: "Claude Sonnet 5.5",
          isDefault: true,
          contextWindowTokens: null,
          options: [thinking],
          unavailable: null,
        },
        {
          id: "gpt-5.5",
          name: "GPT-5.5",
          isDefault: false,
          contextWindowTokens: null,
          options: [],
          unavailable: null,
        },
      ],
      capabilities,
    },
    {
      id: instance.acp,
      family: "acp",
      name: "Gemini CLI",
      enabled: true,
      signedIn: "yes",
      ceiling: "edits",
      mode: "ask",
      models: [
        {
          id: "gemini-3-pro",
          name: "Gemini 3 Pro",
          isDefault: true,
          contextWindowTokens: null,
          options: [],
          unavailable: null,
        },
        {
          id: "gemini-3-flash",
          name: "Gemini 3 Flash",
          isDefault: false,
          contextWindowTokens: null,
          options: [],
          unavailable: null,
        },
      ],
      capabilities: capabilities.filter(
        (capability) => capability !== "forkAtRound" && capability !== "compactContext",
      ),
    },
  ];
  return listed.map((held) => ({ ...held, readiness: readyReadiness, detail: plainDetail }));
}

const opus: ExecutorPick = {
  instanceId: instance.claude,
  model: { id: "claude-opus-5-5", options: { effort: "high" } },
};
const sonnet: ExecutorPick = {
  instanceId: instance.claude,
  model: { id: "claude-sonnet-5-5", options: {} },
};
const codex: ExecutorPick = { instanceId: instance.codex, model: null };
const opencode: ExecutorPick = { instanceId: instance.opencode, model: null };
const pi: ExecutorPick = { instanceId: instance.pi, model: null };
const acp: ExecutorPick = { instanceId: instance.acp, model: null };

const cast: Cast = {
  opus,
  sonnet,
  haiku: { instanceId: instance.claude, model: { id: "claude-haiku-5", options: {} } },
  codex,
  mini: { instanceId: instance.codex, model: { id: "gpt-5.5-mini", options: {} } },
  opencode: { instanceId: instance.opencode, model: { id: "openai/gpt-5.5", options: {} } },
  gemini: acp,
  flash: { instanceId: instance.acp, model: { id: "gemini-3-flash", options: {} } },
};

export interface Draft {
  readonly title: SampleTitle | readonly [zh: string, en: string];
  readonly project: string;
  readonly ago: number;
  readonly scene: Scene;
  readonly executor: ExecutorPick | null;
  readonly mode: PermissionMode;
  readonly checkout?: Checkout;
  readonly branch?: string;
  readonly repo?: RepoSeed;
  readonly showcase?: "markdown" | "tools";
  readonly family?: Family;
  readonly turns?: number;
  readonly queued?: number;
  readonly held?: boolean;
  readonly pinned?: boolean;
  readonly archived?: boolean;
}

const recent: readonly Draft[] = [
  {
    title: "say.sample.fix_reconnect_after_sleep",
    project: project.atlas,
    ago: 2 * minute,
    scene: "running",
    executor: sonnet,
    mode: "edits",
  },
  {
    title: "say.sample.migrate_the_settings_store",
    project: project.atlas,
    ago: 6 * minute,
    scene: "approvals",
    executor: codex,
    mode: "edits",
    checkout: "new",
    branch: "kraka/settings-store",
    family: "approval",
  },
  {
    title: "say.sample.add_rate_limiting_to_the_gateway",
    project: project.harbor,
    ago: 14 * minute,
    scene: "limit",
    executor: codex,
    mode: "ask",
  },
  {
    title: "say.sample.bump_the_parser",
    project: project.harbor,
    ago: 19 * minute,
    scene: "uncertain",
    executor: codex,
    mode: "ask",
  },
  {
    title: "say.sample.why_is_the_cold_start_slow",
    project: project.atlas,
    ago: 25 * minute,
    scene: "question",
    executor: sonnet,
    mode: "edits",
  },
  {
    title: "say.sample.review_the_auth_middleware",
    project: project.harbor,
    ago: 40 * minute,
    scene: "agents",
    executor: sonnet,
    mode: "open",
    family: "review",
  },
  {
    title: "say.sample.design_the_conversation_sidebar",
    project: project.atlas,
    ago: 55 * minute,
    scene: "idle",
    executor: opus,
    mode: "edits",
    pinned: true,
    repo: { committed: true },
  },
  {
    title: "say.sample.refactor_the_row_projection",
    project: project.atlas,
    ago: 2 * hour,
    scene: "interrupted",
    executor: opus,
    mode: "edits",
    turns: 400,
    queued: 2,
    held: true,
  },
  {
    title: "say.sample.tune_the_connection_pool",
    project: project.harbor,
    ago: 3 * hour,
    scene: "stopping",
    executor: opencode,
    mode: "edits",
  },
  {
    title: "say.sample.bump_dependencies",
    project: project.atlas,
    ago: 5 * hour,
    scene: "plan",
    executor: acp,
    mode: "ask",
    checkout: "new",
    branch: "kraka/bump-dependencies-2026-12",
    repo: {
      committed: true,
      pushed: true,
      pulls: [
        {
          number: 131,
          state: "open",
          checks: [
            ["build", "passed"],
            ["test", "failed"],
            ["lint", "passed"],
          ],
          comments: 4,
          watching: true,
        },
      ],
    },
  },
  {
    title: "say.sample.port_the_scheduler_tests",
    project: project.harbor,
    ago: 8 * hour,
    scene: "stopped",
    executor: opus,
    mode: "edits",
    queued: 3,
    held: true,
  },
  {
    title: "say.sample.convert_these_pngs_to_webp",
    project: project.scratch,
    ago: 26 * hour,
    scene: "review",
    executor: sonnet,
    mode: "edits",
  },
  {
    title: "say.sample.explain_the_retry_budget",
    project: project.harbor,
    ago: 2 * day,
    scene: "idle",
    executor: null,
    mode: "ask",
  },
  {
    title: "say.sample.summarize_the_week_s_notes",
    project: project.notes,
    ago: 2 * day + 3 * hour,
    scene: "idle",
    executor: sonnet,
    mode: "edits",
  },
  {
    title: "say.sample.draft_the_release_notes",
    project: project.atlas,
    ago: 3 * day,
    scene: "idle",
    executor: pi,
    mode: "ask",
    checkout: "new",
    branch: "release-notes",
    repo: {
      committed: true,
      publishing: {
        branch: { kind: "skipped", reason: "omitted" },
        commit: { kind: "done" },
        push: { kind: "failed", reason: "remote rejected (protected branch hook declined)" },
        pull: { kind: "waiting" },
      },
    },
  },
  {
    title: "say.sample.regex_for_log_timestamps",
    project: project.scratch,
    ago: 5 * day,
    scene: "idle",
    executor: sonnet,
    mode: "edits",
  },
  {
    title: "say.sample.spike_a_sqlite_replica",
    project: project.atlas,
    ago: 6 * day,
    scene: "idle",
    executor: opus,
    mode: "edits",
    archived: true,
  },
  {
    title: "say.sample.onboarding_walkthrough",
    project: project.notes,
    ago: 9 * day,
    scene: "idle",
    executor: null,
    mode: "ask",
    showcase: "markdown",
  },
  {
    title: ["发布 2.9 前把网关检查一遍", "Get the gateway ready for the 2.9 release"],
    project: project.harbor,
    ago: 4 * minute,
    scene: "agents",
    executor: opus,
    mode: "open",
    family: "release",
    turns: 0,
  },
  {
    title: ["把 64 个模块迁到新的错误类型", "Migrate 64 modules to the new error type"],
    project: project.harbor,
    ago: 3 * minute,
    scene: "agents",
    executor: opus,
    mode: "edits",
    family: "swarm",
    turns: 0,
  },
];

const earlier: readonly Draft[] = [
  {
    title: "say.sample.split_the_build_into_stages",
    project: project.atlas,
    ago: 16 * day,
    scene: "idle",
    executor: opus,
    mode: "edits",
    checkout: "new",
    branch: "kraka/build-stages",
    repo: {
      committed: true,
      pushed: true,
      pulls: [
        {
          number: 119,
          state: "merged",
          checks: [
            ["build", "passed"],
            ["test", "passed"],
            ["lint", "passed"],
          ],
          comments: 2,
          watching: false,
        },
      ],
    },
  },
  {
    title: "say.sample.trace_the_slow_health_check",
    project: project.harbor,
    ago: 23 * day,
    scene: "idle",
    executor: opus,
    mode: "edits",
    showcase: "tools",
  },
  {
    title: "say.sample.outline_the_migration_guide",
    project: project.notes,
    ago: 41 * day,
    scene: "idle",
    executor: sonnet,
    mode: "edits",
  },
];

function seedsOf(
  drafts: readonly Draft[],
  first: number,
  now: number,
  language: Language,
): ThreadSeed[] {
  return drafts.map((draft, index) => {
    const { title, project: projectId, ago, showcase, family, ...rest } = draft;
    return {
      ...rest,
      ...(showcase === undefined
        ? {}
        : { scripts: showcase === "tools" ? toolsScripts(language) : [markdownScript(language)] }),
      ...(family === undefined ? {} : { broods: familyOf(family, language, cast) }),
      id: sampleId("cnv", first + index),
      projectId,
      title: typeof title === "string" ? sayIn(language)(title) : title[language === "zh" ? 0 : 1],
      createdAt: now - ago - hour,
      lastActivityAt: now - ago,
    };
  });
}

const directory = (name: string): WorkFile => ({ name, kind: "directory" });
const file = (name: string): WorkFile => ({ name, kind: "file" });

const files: Readonly<Record<string, readonly WorkFile[]>> = {
  "": [
    directory(".github"),
    directory("docs"),
    directory("src"),
    directory("tests"),
    file("Cargo.toml"),
    file("README.md"),
    file("package.json"),
  ],
  ".github": [directory("workflows")],
  ".github/workflows": [file("ci.yml"), file("release.yml")],
  docs: [file("architecture.md"), file("protocol.md"), file("sidebar.md")],
  src: [directory("client"), directory("server"), file("lib.rs"), file("main.rs")],
  "src/client": [file("connection.rs"), file("pool.rs"), file("reconnect.rs"), file("retry.rs")],
  "src/server": [file("auth.rs"), file("middleware.rs"), file("routes.rs")],
  tests: [file("pool.rs"), file("reconnect.rs"), file("scheduler.rs")],
};

const needing: ReadonlySet<ThreadState> = new Set([
  "approval",
  "answer",
  "failure",
  "quota",
  "unknown",
  "plan",
  "check",
]);

const blocking: ReadonlySet<ThreadState> = new Set(["approval", "work", "preparation"]);

function firstLifecycle(seed: ThreadSeed, status: ThreadStatus, now: number): ListLifecycle {
  const archivedAt = seed.archived === true ? status.lastActivityAt : null;
  const idle =
    status.state === "ready" && seed.pinned !== true && now - status.lastActivityAt > 7 * day;
  return idle
    ? {
        archivedAt,
        state: { kind: "settled", at: status.lastActivityAt + 7 * day, reason: "idle" },
      }
    : {
        archivedAt,
        state: {
          kind: "active",
          pinnedAt: seed.pinned === true ? seed.createdAt : null,
          pinPosition: null,
          manualPosition: null,
          snoozedUntil: null,
        },
      };
}

function position(value: string | null): bigint | null {
  return value === null ? null : BigInt(value);
}

function compare(a: ListThread, b: ListThread): number {
  const x = a.lifecycle.state;
  const y = b.lifecycle.state;
  if (x.kind !== y.kind) {
    return x.kind === "active" ? -1 : 1;
  }
  if (x.kind === "settled" && y.kind === "settled" && x.at !== y.at) {
    return y.at - x.at;
  }
  if (x.kind === "active" && y.kind === "active") {
    if ((x.pinnedAt === null) !== (y.pinnedAt === null)) {
      return x.pinnedAt === null ? 1 : -1;
    }
    const pinned = x.pinnedAt !== null;
    const u = position(pinned ? x.pinPosition : x.manualPosition);
    const v = position(pinned ? y.pinPosition : y.manualPosition);
    if (u !== v) {
      if (u === null) {
        return pinned ? 1 : -1;
      }
      if (v === null) {
        return pinned ? -1 : 1;
      }
      return u < v ? -1 : 1;
    }
    const time = pinned ? b.createdAt - a.createdAt : b.lastActivityAt - a.lastActivityAt;
    if (time !== 0) {
      return time;
    }
  }
  return a.threadId < b.threadId ? -1 : a.threadId > b.threadId ? 1 : 0;
}

function changed(
  current: ListLifecycle,
  change: ListChange,
  now: number,
  blocked: boolean,
): ListLifecycle | null {
  switch (change.kind) {
    case "archive":
      return { ...current, archivedAt: current.archivedAt ?? now };
    case "unarchive":
      return { ...current, archivedAt: null };
    case "settle":
      return current.state.kind === "settled"
        ? current
        : { ...current, state: { kind: "settled", reason: "manual", at: now } };
    case "reopen":
      return current.state.kind === "active"
        ? current
        : {
            ...current,
            state: {
              kind: "active",
              pinnedAt: null,
              pinPosition: null,
              manualPosition: null,
              snoozedUntil: null,
            },
          };
  }
  const state = current.state;
  if (state.kind !== "active") {
    return null;
  }
  switch (change.kind) {
    case "pin":
      return {
        ...current,
        state: { ...state, pinnedAt: state.pinnedAt ?? now, pinPosition: change.position },
      };
    case "unpin":
      return { ...current, state: { ...state, pinnedAt: null, pinPosition: null } };
    case "order":
      return { ...current, state: { ...state, manualPosition: change.position } };
    case "wake":
      return { ...current, state: { ...state, snoozedUntil: null } };
    case "snooze":
      return change.until > now && !blocked
        ? { ...current, state: { ...state, snoozedUntil: change.until } }
        : null;
  }
}

export const samplePicks = { opus, sonnet, codex, opencode, pi, acp } as const;

export function sampleWork(options: SampleOptions): MachineScope {
  const shape: SampleShape = options.shape ?? {
    environmentId: "env_sample",
    projects,
    scratch: project.scratch,
    recent,
    earlier,
    local: null,
  };
  const timers = options.timers ?? realTimers;
  const started = options.now ?? Date.now();
  const flags = options.flags ?? {
    ...defaultFlags,
    executors: "ready",
    owner: options.access !== "limited",
  };
  const connection = new Store<Connection>({
    link: "connected",
    environmentId: shape.environmentId,
    local: shape.local ?? flags.owner,
    version: "0.1.0",
    permissions: [
      "thread.view",
      "thread.send",
      "thread.reply",
      "term.view",
      "term.input",
      "workspace.change",
      ...(flags.owner ? (["settings.change", "access.give", "owner.decide"] as const) : []),
    ],
    problem: null,
    pairing: null,
  });
  const executors = sampleExecutorSetup(executorsOf(options.language), flags.executors);
  const catalog = new Store<Catalog>({
    projects: flags.projects ? shape.projects : shape.projects.filter((held) => held.scratch),
    executors,
  });
  const quotas = new Store(sampleQuotas(instance, Date.now()));
  const lifecycles = new Map<string, ListLifecycle>();
  const versions = new Map<string, bigint>();
  let earlierPages = 0;
  let wake: unknown = null;
  let serial = 1_000;
  let branches = 0;

  const engine = sampleThreads({
    now: started,
    language: options.language,
    seeds: flags.projects
      ? [
          ...seedsOf(shape.recent, 1, started, options.language),
          ...seedsOf(shape.earlier, 500, started, options.language),
        ]
      : [],
    executors,
    context: flags.context,
    project: (projectId) => {
      const held = catalog.get().projects.find((known) => known.id === projectId);
      return held === undefined || !held.repository || held.root === null
        ? null
        : { root: held.root, ...(repositories[projectId] ?? untracked) };
    },
    changed: () => {
      publish();
    },
    timers,
    ...(options.pace === undefined ? {} : { pace: options.pace }),
  });

  const versionOf = (id: string): string => String(versions.get(id) ?? 1n);

  const rowOf = (seed: ThreadSeed, now: number): ListRow => {
    const status = engine.stateOf(seed.id);
    const version = versionOf(seed.id);
    const held = lifecycles.get(seed.id);
    const lifecycle = held ?? firstLifecycle(seed, status, now);
    if (held === undefined) {
      lifecycles.set(seed.id, lifecycle);
    }
    return {
      summary: {
        threadId: seed.id,
        projectId: seed.projectId,
        parentThreadId: seed.parentId ?? null,
        version,
        threadVersion: version,
        lineage: seed.parentId === undefined ? "root" : "child",
        title: seed.title,
        createdAt: seed.createdAt,
        lastActivityAt: status.lastActivityAt,
        lifecycle,
        openTodos: status.openTodos,
        activeRounds: status.activeRounds,
        branch: seed.branch ?? null,
        executor:
          seed.executor === null
            ? null
            : { instanceId: seed.executor.instanceId, model: seed.executor.model?.id ?? null },
      },
      state: status.state,
      needsHuman: needing.has(status.state),
    };
  };

  const summaries = (now: number): ListRow[] => engine.seeds().map((seed) => rowOf(seed, now));

  const build = (): ThreadList => {
    const now = engine.now();
    const all = summaries(now);
    const counts = { active: 0, pinned: 0, snoozed: 0, settled: 0, archived: 0 };
    const members = new Set<string>();
    const settled: ListRow[] = [];
    const present = new Set(
      all.flatMap((row) =>
        row.summary.lifecycle.archivedAt === null ? [row.summary.threadId] : [],
      ),
    );
    for (const row of all) {
      const { lifecycle, threadId, parentThreadId } = row.summary;
      const counted = parentThreadId !== null && present.has(parentThreadId) ? 0 : 1;
      if (lifecycle.archivedAt !== null) {
        counts.archived += counted;
      } else if (lifecycle.state.kind === "active") {
        counts.active += counted;
        if (lifecycle.state.pinnedAt !== null) {
          counts.pinned += counted;
        }
        if (snoozedUntil(row.summary, now) !== null) {
          counts.snoozed += counted;
        }
        members.add(threadId);
      } else {
        counts.settled += counted;
        settled.push(row);
      }
    }
    settled.sort((a, b) => compare(a.summary, b.summary));
    for (const row of settled.slice(0, recentSettled)) {
      members.add(row.summary.threadId);
    }
    const older = settled.filter((row) => !members.has(row.summary.threadId));
    const shown = older.slice(0, earlierPages * recentSettled);
    if (wake !== null) {
      timers.clear(wake);
    }
    const wakes = all
      .map((row) => snoozedUntil(row.summary, now))
      .filter((until): until is number => until !== null);
    wake =
      wakes.length === 0
        ? null
        : timers.set(publish, Math.min(Math.min(...wakes) - now + 1, 2_147_000_000));
    return {
      link: "current",
      rows: all
        .filter((row) => members.has(row.summary.threadId))
        .sort((a, b) => compare(a.summary, b.summary)),
      counts,
      earlier: shown.map((row) => row.summary),
      moreEarlier: shown.length < older.length,
    };
  };

  const state = new Store<ThreadList>(build());
  function publish(): void {
    state.set(build());
  }

  const refuse = (key: string, args: Readonly<Record<string, string | number>> = {}) =>
    Promise.reject<never>(new Refusal(key, args));

  const known = (projectId: string): boolean =>
    catalog.get().projects.some((held) => held.id === projectId);

  const nextBranch = (taken: ReadonlySet<string>): string => {
    do {
      branches += 1;
    } while (taken.has(`kraka/task-${String(branches)}`));
    return `kraka/task-${String(branches)}`;
  };

  const threads: ThreadListClient = {
    state,
    change: async (thread, change) => {
      const now = engine.now();
      const row = summaries(now).find((held) => held.summary.threadId === thread.threadId);
      if (row === undefined) {
        throw new Refusal("local.threads.invalid");
      }
      if (thread.threadVersion !== versionOf(thread.threadId)) {
        throw new Refusal("local.threads.conflict");
      }
      const next = changed(row.summary.lifecycle, change, now, blocking.has(row.state));
      if (next === null) {
        throw new Refusal("local.threads.invalid");
      }
      lifecycles.set(thread.threadId, next);
      versions.set(thread.threadId, BigInt(versionOf(thread.threadId)) + 1n);
      publish();
    },
    rename: async (thread, title) => {
      const next = title.trim();
      if (next === "" || next.length > maxTitle) {
        throw new Refusal("err.proto.invalid_params", { path: "title" });
      }
      if (!engine.rename(thread.threadId, next)) {
        throw new Refusal("err.conv.not_found");
      }
    },
    remove: async (thread) => {
      if (!engine.remove(thread.threadId)) {
        throw new Refusal("local.threads.invalid");
      }
      lifecycles.delete(thread.threadId);
      versions.delete(thread.threadId);
    },
    readEarlier: async () => {
      earlierPages += 1;
      publish();
    },
    readArchived: async () =>
      summaries(engine.now())
        .map((row) => row.summary)
        .filter((thread) => thread.lifecycle.archivedAt !== null)
        .sort((a, b) => (b.lifecycle.archivedAt ?? 0) - (a.lifecycle.archivedAt ?? 0)),
    search: async (text) => {
      const names = new Map(catalog.get().projects.map((held) => [held.id, held.name]));
      const wanted = text.trim().toLocaleLowerCase();
      return {
        threads: summaries(engine.now())
          .map((row) => row.summary)
          .filter(
            (thread) =>
              thread.lifecycle.archivedAt === null &&
              (thread.title.toLocaleLowerCase().includes(wanted) ||
                (names.get(thread.projectId) ?? "").toLocaleLowerCase().includes(wanted)),
          )
          .sort((a, b) => b.lastActivityAt - a.lastActivityAt),
        complete: true,
      };
    },
  };

  const pairing = samplePairing(flags);
  const work: WorkClient = {
    connection,
    ...(pairing === undefined ? {} : { pairing }),
    catalog,
    executors: sampleExecutorsClient(catalog, timers, flags.signIn),
    devices: sampleDevices(flags, timers),
    quotas,
    usageHistory: async (period) => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return sampleUsage(instance, period, Date.now());
    },
    refreshQuota: async (instanceId) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      quotas.set(
        quotas
          .get()
          .map((quota) =>
            quota.instanceId === instanceId && quota.standing !== "unsupported"
              ? { ...quota, observedAt: Date.now() }
              : quota,
          ),
      );
    },
    openThread: engine.open,
    startThread: (start) => {
      const { input } = start;
      if (input.text === "" && input.mentions.length === 0 && input.attachments.length === 0) {
        return refuse("err.proto.invalid_params", { path: "input" });
      }
      if (!known(start.projectId)) {
        return refuse("err.project.not_active");
      }
      if (missingOf(catalog.get(), start.executor) !== null) {
        const chosen = executors.find((held) => held.id === start.executor.instanceId);
        return refuse(
          chosen?.signedIn === "no"
            ? "err.binding.executor_unavailable/not_logged_in"
            : "err.binding.executor_unavailable",
        );
      }
      const repository = engine.branches(start.projectId);
      const taken = new Set(repository.branches.map((held) => held.name));
      const worktree = start.checkout === "new" && repository.head !== null;
      const base = start.base ?? "main";
      if (worktree && !taken.has(base)) {
        return refuse("err.git.invalidRef");
      }
      const id = engine.create({
        projectId: start.projectId,
        title: input.text.slice(0, 60),
        executor: start.executor,
        mode: start.mode,
        checkout: start.checkout,
        ...(worktree ? { branch: nextBranch(taken), base } : {}),
      });
      return engine
        .open(id)
        .send(input)
        .then(() => id);
    },
    warm: () => undefined,
    openScratch: () => Promise.resolve(shape.scratch),
    projectBranches: (projectId) =>
      known(projectId)
        ? Promise.resolve(engine.branches(projectId))
        : refuse("err.project.not_active"),
    projects: sampleProjects({
      catalog,
      timers,
      access: flags.owner ? "full" : "limited",
      folders: flags.folders,
      nextId: () => {
        serial += 1;
        return sampleId("prj", serial);
      },
      threadsOf: (projectId) =>
        engine
          .seeds()
          .filter((seed) => seed.projectId === projectId)
          .map((seed) => seed.id),
      removeThread: (threadId) => {
        engine.remove(threadId);
        lifecycles.delete(threadId);
        versions.delete(threadId);
        publish();
      },
    }),
    listFiles: (target, folder) => {
      const entries = files[folder.replace(/^\/+|\/+$/g, "")];
      if (!known(target.projectId) || entries === undefined) {
        return refuse("err.fs.not_found");
      }
      const sorted = [...entries].sort((first, second) => (first.name < second.name ? -1 : 1));
      return new Promise<readonly WorkFile[]>((resolve) => {
        timers.set(() => {
          resolve(sorted);
        }, 120);
      });
    },
    searchFiles: (target, query) => {
      if (!known(target.projectId)) {
        return refuse("err.fs.not_found");
      }
      const needle = query.toLowerCase();
      const hits = Object.entries(files)
        .flatMap(([folder, entries]) =>
          entries
            .filter((entry) => entry.name.toLowerCase().includes(needle))
            .map((entry): FileHit & { readonly score: number } => ({
              path: folder === "" ? entry.name : `${folder}/${entry.name}`,
              kind: entry.kind,
              score: entry.name.toLowerCase().startsWith(needle) ? 0 : 1,
            })),
        )
        .sort(
          (first, second) =>
            first.score - second.score ||
            first.path.length - second.path.length ||
            (first.path < second.path ? -1 : 1),
        )
        .slice(0, 50)
        .map(({ path, kind }): FileHit => ({ path, kind }));
      return new Promise<readonly FileHit[]>((resolve) => {
        timers.set(() => {
          resolve(hits);
        }, 140);
      });
    },
  };

  return { work, threads };
}

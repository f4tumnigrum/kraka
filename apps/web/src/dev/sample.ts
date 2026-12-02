import {
  type Conversation,
  type ConversationStart,
  type Device,
  type DeviceTier,
  type Environment,
  type ExecutorRow,
  type FileEntry,
  type InputPart,
  type Language,
  type Link,
  type MessageKey,
  type ModelRow,
  type Project,
  Refusal,
  type RefusalArgs,
  type Workspace,
  gate,
  maxLabel,
  maxTitle,
  sayIn,
  usable,
} from "@kraka/interface-core";
import { Store } from "../lib/store";
import { sampleHandoffs } from "./sample-handoff";
import { type Scene, realTimers, sampleThreads, type Timers } from "./sample-thread";
import type { EnvironmentClient, FileHit } from "../platform/contract";

export interface SampleOptions {
  readonly now?: number;
  readonly language?: Language;
  readonly tier?: DeviceTier;
  readonly local?: boolean;
  readonly link?: Link;
  readonly timers?: Timers;
  readonly pace?: number;
}

type SampleTitle = Exclude<
  Extract<MessageKey, `say.sample.${string}`>,
  `say.sample.script_${string}`
>;

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

function id(prefix: string, serial: number): string {
  return `${prefix}_01KA${String(serial).padStart(22, "0")}`;
}

const project = {
  atlas: id("prj", 1),
  harbor: id("prj", 2),
  notes: id("prj", 3),
  tidepool: id("prj", 4),
  scratchImages: id("prj", 5),
  scratchRegex: id("prj", 6),
} as const;

const workspace = {
  atlas: id("wks", 1),
  atlasSettings: id("wks", 2),
  atlasDeps: id("wks", 3),
  harbor: id("wks", 4),
  notes: id("wks", 5),
  tidepool: id("wks", 6),
  scratchImages: id("wks", 7),
  scratchRegex: id("wks", 8),
} as const;

const projects: readonly Project[] = [
  { project_id: project.atlas, kind: "repo", primary_workspace_id: workspace.atlas },
  {
    project_id: project.harbor,
    kind: "repo",
    label: "Harbor API",
    primary_workspace_id: workspace.harbor,
  },
  { project_id: project.notes, kind: "dir", primary_workspace_id: workspace.notes },
  { project_id: project.tidepool, kind: "repo", primary_workspace_id: workspace.tidepool },
  {
    project_id: project.scratchImages,
    kind: "dir",
    scratch: true,
    primary_workspace_id: workspace.scratchImages,
  },
  {
    project_id: project.scratchRegex,
    kind: "dir",
    scratch: true,
    primary_workspace_id: workspace.scratchRegex,
  },
];

const places: readonly Omit<Workspace, "conversations">[] = [
  {
    workspace_id: workspace.atlas,
    root: "/srv/example/atlas",
    kind: "git",
    project_id: project.atlas,
    managed: false,
    trust: "trusted",
    git: { branch: "main", dirty: 3 },
  },
  {
    workspace_id: workspace.atlasSettings,
    root: "/srv/example/kraka-worktrees/atlas/7m2q9x4t8r",
    kind: "worktree",
    project_id: project.atlas,
    managed: true,
    trust: "trusted",
    state: "ready",
    git: { branch: "kraka/7m2q9x4t8r", dirty: 12 },
  },
  {
    workspace_id: workspace.atlasDeps,
    root: "/srv/example/kraka-worktrees/atlas/c4h8v2n6k1",
    kind: "worktree",
    project_id: project.atlas,
    managed: true,
    trust: "trusted",
    state: "cleaned",
    git: { branch: "kraka/c4h8v2n6k1" },
  },
  {
    workspace_id: workspace.harbor,
    root: "/srv/example/harbor",
    kind: "git",
    project_id: project.harbor,
    managed: false,
    trust: "changed",
    git: { branch: "release/2.4", dirty: 1 },
  },
  {
    workspace_id: workspace.notes,
    root: "/srv/example/field-notes",
    kind: "dir",
    project_id: project.notes,
    managed: false,
    trust: "trusted",
  },
  {
    workspace_id: workspace.tidepool,
    root: "/srv/example/tidepool",
    kind: "git",
    project_id: project.tidepool,
    managed: false,
    trust: "trusted",
    git: { branch: "main" },
  },
  {
    workspace_id: workspace.scratchImages,
    root: "/srv/example/kraka-scratch/2026-11-16-x4t8r5",
    kind: "dir",
    project_id: project.scratchImages,
    managed: true,
    trust: "trusted",
  },
  {
    workspace_id: workspace.scratchRegex,
    root: "/srv/example/kraka-scratch/2026-11-12-m3k9p2",
    kind: "dir",
    project_id: project.scratchRegex,
    managed: true,
    trust: "trusted",
  },
];

interface Draft
  extends Partial<Omit<Conversation, "ord" | "conv_id" | "title" | "last_activity_ts_ms">> {
  readonly title: SampleTitle;
  readonly turns?: number;
  readonly scene?: Scene;
  readonly project_id: string;
  readonly workspace_id: string;
  readonly ago: number;
}

const quiet = {
  archived: false,
  pinned: false,
  tags: [],
  fork_dependents: 0,
  status: "idle",
  pending: { approvals: 0, questions: 0 },
  queued: 0,
  queue_state: "flowing",
  jobs_running: 0,
  agents_open: 0,
  unread: false,
  log_status: "active",
} as const;

const claude = {
  executor: "claude_code",
  assurance: "os_executor",
  native_model: "claude-opus-5-5",
} as const;
const codex = { executor: "codex", assurance: "os_executor" } as const;
const kernel = {
  executor: "kernel",
  assurance: "os_kraka",
  model: { provider: "anthropic", model_id: "claude-sonnet-5-5" },
} as const;
const auto = { policy: { preset: "workspace_auto" } } as const;

const recent: readonly Draft[] = [
  {
    title: "say.sample.fix_reconnect_after_sleep",
    project_id: project.atlas,
    workspace_id: workspace.atlas,
    ago: 2 * minute,
    status: "running",
    running_turn: 41,
    jobs_running: 1,
    ...kernel,
    ...auto,
  },
  {
    title: "say.sample.migrate_the_settings_store",
    project_id: project.atlas,
    workspace_id: workspace.atlasSettings,
    ago: 6 * minute,
    status: "waiting_user",
    running_turn: 12,
    pending: { approvals: 2, questions: 0 },
    unread: true,
    unread_seq: 388,
    ...codex,
    ...auto,
  },
  {
    title: "say.sample.add_rate_limiting_to_the_gateway",
    scene: "limit",
    project_id: project.harbor,
    workspace_id: workspace.harbor,
    ago: 14 * minute,
    status: "failed",
    unread: true,
    unread_seq: 207,
    ...codex,
    policy: { preset: "ask" },
  },
  {
    title: "say.sample.why_is_the_cold_start_slow",
    project_id: project.atlas,
    workspace_id: workspace.atlas,
    ago: 25 * minute,
    status: "waiting_user",
    running_turn: 7,
    pending: { approvals: 0, questions: 1 },
    unread: true,
    unread_seq: 96,
    ...kernel,
    ...auto,
  },
  {
    title: "say.sample.review_the_auth_middleware",
    project_id: project.harbor,
    workspace_id: workspace.harbor,
    ago: 40 * minute,
    status: "waiting_agents",
    agents_open: 2,
    ...kernel,
    policy: { preset: "full_access" },
  },
  {
    title: "say.sample.design_the_conversation_sidebar",
    project_id: project.atlas,
    workspace_id: workspace.atlas,
    ago: 55 * minute,
    pinned: true,
    tags: ["design"],
    ...claude,
    ...auto,
  },
  {
    title: "say.sample.refactor_the_row_projection",
    turns: 400,
    project_id: project.atlas,
    workspace_id: workspace.atlas,
    ago: 2 * hour,
    status: "interrupted",
    queued: 2,
    queue_state: "held",
    unread: true,
    unread_seq: 512,
    ...claude,
    ...auto,
  },
  {
    title: "say.sample.tune_the_connection_pool",
    project_id: project.harbor,
    workspace_id: workspace.harbor,
    ago: 3 * hour,
    status: "stopping",
    running_turn: 5,
    executor: "opencode",
    assurance: "gate",
    policy: { preset: "unattended", unavailable: true },
  },
  {
    title: "say.sample.bump_dependencies",
    scene: "plan",
    status: "waiting_user",
    running_turn: 3,
    pending: { approvals: 1, questions: 0 },
    project_id: project.atlas,
    workspace_id: workspace.atlasDeps,
    ago: 5 * hour,
    unread: true,
    unread_seq: 143,
    executor: "acp",
    assurance: "gate",
    policy: { preset: "ask" },
  },
  {
    title: "say.sample.port_the_scheduler_tests",
    project_id: project.harbor,
    workspace_id: workspace.harbor,
    ago: 8 * hour,
    status: "held",
    queued: 3,
    queue_state: "held",
    ...claude,
    ...auto,
  },
  {
    title: "say.sample.convert_these_pngs_to_webp",
    unread: true,
    unread_seq: 77,
    project_id: project.scratchImages,
    workspace_id: workspace.scratchImages,
    ago: 26 * hour,
    ...kernel,
    ...auto,
  },
  {
    title: "say.sample.explain_the_retry_budget",
    project_id: project.harbor,
    workspace_id: workspace.harbor,
    ago: 2 * day,
    status: "unbound",
    binding_seq: 1,
  },
  {
    title: "say.sample.summarize_the_week_s_notes",
    project_id: project.notes,
    workspace_id: workspace.notes,
    ago: 2 * day + 3 * hour,
    timers_pending: 1,
    ...kernel,
    ...auto,
  },
  {
    title: "say.sample.draft_the_release_notes",
    project_id: project.atlas,
    workspace_id: workspace.atlas,
    ago: 3 * day,
    executor: "pi",
    assurance: "gate",
    policy: { preset: "ask" },
  },
  {
    title: "say.sample.regex_for_log_timestamps",
    project_id: project.scratchRegex,
    workspace_id: workspace.scratchRegex,
    ago: 5 * day,
    ...kernel,
    ...auto,
  },
  {
    title: "say.sample.spike_a_sqlite_replica",
    project_id: project.atlas,
    workspace_id: workspace.atlas,
    ago: 6 * day,
    archived: true,
    ...claude,
    ...auto,
  },
  {
    title: "say.sample.onboarding_walkthrough",
    project_id: project.notes,
    workspace_id: workspace.notes,
    ago: 9 * day,
    imported: true,
    log_status: "frozen",
  },
];

const earlier: readonly Draft[] = [
  {
    title: "say.sample.split_the_build_into_stages",
    project_id: project.atlas,
    workspace_id: workspace.atlas,
    ago: 16 * day,
    ...claude,
    ...auto,
  },
  {
    title: "say.sample.trace_the_slow_health_check",
    project_id: project.harbor,
    workspace_id: workspace.harbor,
    ago: 23 * day,
    ...codex,
    policy: { preset: "ask" },
  },
  {
    title: "say.sample.outline_the_migration_guide",
    project_id: project.notes,
    workspace_id: workspace.notes,
    ago: 41 * day,
    ...kernel,
    ...auto,
  },
];

const lengths = new Map<string, number>();
const scenes = new Map<string, Scene>();

function conversationsOf(
  drafts: readonly Draft[],
  first: number,
  now: number,
  language: Language,
): Conversation[] {
  return drafts.map((draft, index) => {
    const { title, ago, turns, scene, ...rest } = draft;
    const serial = first + index;
    if (turns !== undefined) {
      lengths.set(id("cnv", serial), turns);
    }
    if (scene !== undefined) {
      scenes.set(id("cnv", serial), scene);
    }
    return {
      ...quiet,
      ...rest,
      ord: 100_000 - serial,
      conv_id: id("cnv", serial),
      title: sayIn(language)(title),
      created_ts_ms: now - ago - hour,
      last_activity_ts_ms: now - ago,
    };
  });
}

const executorRows: readonly ExecutorRow[] = [
  {
    executor: "acp",
    available: true,
    agents: [
      {
        name: "gemini",
        label: "Gemini CLI",
        available: true,
        version: "0.21.0",
        assurance: "gate",
      },
      { name: "goose", label: "Goose", available: false, why: "not_installed" },
    ],
  },
  {
    executor: "claude_code",
    available: true,
    version: "2.1.4",
    login: "logged_in",
    assurance: "os_executor",
    model_select: "per_turn",
  },
  {
    executor: "codex",
    available: true,
    repo_config_isolation: "full",
    version: "0.58.0",
    login: "logged_in",
    assurance: "os_executor",
    model_select: "per_turn",
  },
  {
    executor: "kernel",
    available: true,
    assurance: "os_kraka",
    model_select: "per_turn",
    repo_config_isolation: "full",
  },
  { executor: "opencode", available: false, why: "not_installed" },
  { executor: "pi", available: false, why: "not_logged_in", version: "0.9.2", login: "logged_out" },
];

const modelRows: readonly ModelRow[] = [
  {
    provider: "anthropic",
    model_id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    available: true,
    context_window: 1_000_000,
    image_input: true,
    efforts: ["low", "medium", "high", "max"],
    is_default: true,
  },
  {
    provider: "anthropic",
    model_id: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    available: true,
    context_window: 1_000_000,
    image_input: true,
    efforts: ["low", "medium", "high", "max"],
  },
  {
    provider: "openai",
    model_id: "gpt-5.5",
    label: "GPT-5.5",
    available: true,
    context_window: 400_000,
    image_input: true,
    efforts: ["minimal", "low", "medium", "high", "xhigh"],
  },
  {
    provider: "local",
    model_id: "qwen3-coder-30b",
    available: false,
    why: "endpoint_unreachable",
    context_window: 262_144,
  },
];

const dir = (name: string): FileEntry => ({ name, kind: "dir" });
const file = (name: string): FileEntry => ({ name, kind: "file" });

const files: Readonly<Record<string, readonly FileEntry[]>> = {
  "": [
    dir(".github"),
    dir("docs"),
    dir("src"),
    dir("tests"),
    { name: ".env", kind: "file", denied: true },
    file("Cargo.toml"),
    file("README.md"),
    file("package.json"),
  ],
  ".github": [dir("workflows")],
  ".github/workflows": [file("ci.yml"), file("release.yml")],
  docs: [file("architecture.md"), file("protocol.md"), file("sidebar.md")],
  src: [dir("client"), dir("server"), file("lib.rs"), file("main.rs")],
  "src/client": [file("connection.rs"), file("pool.rs"), file("reconnect.rs"), file("retry.rs")],
  "src/server": [file("auth.rs"), file("middleware.rs"), file("routes.rs")],
  tests: [file("pool.rs"), file("reconnect.rs"), file("scheduler.rs")],
};

function settled(row: Conversation, status: Conversation["status"]): Conversation {
  const next: { -readonly [K in keyof Conversation]: Conversation[K] } = { ...row, status };
  delete next.running_turn;
  return next;
}

function counted(environment: Environment): Environment {
  return {
    ...environment,
    workspaces: environment.workspaces.map((place) => ({
      ...place,
      conversations: environment.conversations.filter(
        (row) => row.workspace_id === place.workspace_id,
      ).length,
    })),
  };
}

export function sampleEnvironment(options: SampleOptions = {}): EnvironmentClient {
  const now = options.now ?? Date.now();
  const language = options.language ?? "en";
  const own = id("dev", 1);
  const devices: readonly Device[] = [
    {
      device_id: own,
      name: "Kraka Desktop",
      kind: "desktop",
      platform: "macos",
      origin: "local",
      acknowledged: true,
      state: "active",
      paired_ts_ms: now - 30 * day,
    },
    {
      device_id: id("dev", 2),
      name: "kraka",
      kind: "cli",
      platform: "linux",
      origin: "local",
      acknowledged: false,
      state: "active",
      paired_ts_ms: now - 3 * hour,
    },
  ];
  const state = new Store<Environment>(
    counted({
      link: options.link ?? "connected",
      session: {
        device_id: own,
        effective_tier: options.tier ?? "full",
        local: options.local ?? true,
      },
      daemon: {
        version: "0.1.0",
        state: "serving",
        prev_exit: "crash",
        upgrade: { state: "none" },
      },
      projects,
      workspaces: places.map((place) => ({ ...place, conversations: 0 })),
      conversations: conversationsOf(recent, 1, now, language),
      devices,
      executors: executorRows,
      models: modelRows,
      older: true,
    }),
  );
  let serial = 1_000;
  const change = (next: (current: Environment) => Environment): void => {
    state.set(counted(next(state.get())));
  };
  const refuse = (key: string, args: RefusalArgs = {}): Promise<never> =>
    Promise.reject(new Refusal(key, args));
  const update = (conv_id: string, next: (row: Conversation) => Conversation): void => {
    change((environment) => ({
      ...environment,
      conversations: environment.conversations.map((row) =>
        row.conv_id === conv_id ? next(row) : row,
      ),
    }));
  };
  let unreadSeq = 10_000;
  const { startTurn, ...handoffs } = sampleHandoffs(() => state.get(), update);
  const timers = options.timers ?? realTimers;
  const timelines = sampleThreads({
    now,
    language,
    turns: lengths,
    scenes,
    conversation: (conv_id) => state.get().conversations.find((known) => known.conv_id === conv_id),
    read: (conv_id) => {
      update(conv_id, (known) => ({ ...known, unread: false }));
    },
    resumed: (conv_id) => {
      update(conv_id, (known) => ({
        ...known,
        status: "running",
        pending: { approvals: 0, questions: 0 },
        last_activity_ts_ms: Date.now(),
      }));
    },
    queued: (conv_id, count) => {
      update(conv_id, (known) => ({ ...known, queued: count }));
    },
    send: (conv_id, input) => client.submitTurn(conv_id, input),
    stop: (conv_id) => client.interruptTurn(conv_id),
    release: (conv_id) => client.releaseQueue(conv_id),
    fork: (conv_id) => {
      const source = state.get().conversations.find((known) => known.conv_id === conv_id);
      if (source === undefined) {
        return refuse("err.conv.not_found");
      }
      serial += 1;
      const forked = id("cnv", serial);
      change((current) => ({
        ...current,
        conversations: [
          ...current.conversations,
          {
            ...settled(source, "idle"),
            conv_id: forked,
            queued: 0,
            pinned: false,
            unread: false,
            last_activity_ts_ms: Date.now(),
          },
        ],
      }));
      return Promise.resolve(forked);
    },
    ended: (conv_id) => {
      const row = state.get().conversations.find((known) => known.conv_id === conv_id);
      if (row?.status !== "running") {
        return;
      }
      if (row.queued > 0) {
        update(conv_id, (known) => ({
          ...known,
          queued: known.queued - 1,
          running_turn: (known.running_turn ?? 0) + 1,
        }));
        finish(conv_id);
        return;
      }
      unreadSeq += 1;
      update(conv_id, (known) => ({
        ...settled(known, "idle"),
        unread: true,
        unread_seq: unreadSeq,
        last_activity_ts_ms: Date.now(),
      }));
    },
    timers,
    ...(options.pace === undefined ? {} : { pace: options.pace }),
  });
  const finish = (conv_id: string, turn?: string): void => {
    timelines.perform(conv_id, turn);
  };
  const barred = (tier: DeviceTier): Promise<never> | null => {
    const reason = gate(state.get(), tier);
    return reason === null
      ? null
      : refuse(reason === "offline" ? "local.client.offline" : "err.auth.tier_insufficient");
  };
  const client: EnvironmentClient = {
    state,
    openThread: timelines.open,
    ...handoffs,
    setConversationMeta: (conv_id, meta) => {
      const denied = barred("restricted");
      if (denied !== null) {
        return denied;
      }
      const current = state.get().conversations.find((row) => row.conv_id === conv_id);
      if (current === undefined) {
        return refuse("err.conv.not_found");
      }
      const title = meta.title?.trim();
      if (title !== undefined && (title === "" || title.length > maxTitle)) {
        return refuse("err.proto.invalid_params", { path: "title" });
      }
      const read =
        meta.read_through_seq !== undefined &&
        current.unread_seq !== undefined &&
        meta.read_through_seq >= current.unread_seq;
      const next: Conversation = {
        ...current,
        ...(title === undefined ? {} : { title }),
        ...(meta.archived === undefined ? {} : { archived: meta.archived }),
        ...(meta.pinned === undefined ? {} : { pinned: meta.pinned }),
        ...(read ? { unread: false } : {}),
      };
      change((environment) => ({
        ...environment,
        conversations: environment.conversations.map((row) =>
          row.conv_id === conv_id ? next : row,
        ),
      }));
      return Promise.resolve();
    },
    removeConversation: (conv_id, interrupt_running) => {
      const denied = barred("full");
      if (denied !== null) {
        return denied;
      }
      const current = state.get().conversations.find((row) => row.conv_id === conv_id);
      if (current === undefined) {
        return refuse("err.conv.not_found");
      }
      if (current.running_turn !== undefined && !interrupt_running) {
        return refuse("err.conv.turn_active");
      }
      change((environment) => {
        const conversations = environment.conversations.filter((row) => row.conv_id !== conv_id);
        const emptied = environment.projects.find(
          (known) =>
            known.project_id === current.project_id &&
            known.scratch === true &&
            !conversations.some((row) => row.project_id === known.project_id),
        );
        return {
          ...environment,
          conversations,
          projects: environment.projects.filter((known) => known !== emptied),
          workspaces: environment.workspaces.filter(
            (place) => place.project_id !== emptied?.project_id,
          ),
        };
      });
      return Promise.resolve();
    },
    addWorkspace: (root, label) => {
      const denied = barred("full");
      if (denied !== null) {
        return denied;
      }
      const path = root.trim();
      if (!path.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(path)) {
        return refuse("err.workspace.root_invalid");
      }
      if (state.get().workspaces.some((place) => place.root === path)) {
        return refuse("err.workspace.root_overlaps");
      }
      serial += 1;
      const added: Project = {
        project_id: id("prj", serial),
        kind: "dir",
        ...(label === null ? {} : { label: label.slice(0, maxLabel) }),
        primary_workspace_id: id("wks", serial),
      };
      const place: Workspace = {
        workspace_id: added.primary_workspace_id,
        root: path,
        kind: "dir",
        project_id: added.project_id,
        managed: false,
        trust: "trusted",
        conversations: 0,
      };
      change((environment) => ({
        ...environment,
        projects: [...environment.projects, added],
        workspaces: [...environment.workspaces, place],
      }));
      return Promise.resolve();
    },
    updateProject: (project_id, update) => {
      const denied = barred("restricted");
      if (denied !== null) {
        return denied;
      }
      const current = state.get().projects.find((known) => known.project_id === project_id);
      if (current === undefined) {
        return refuse("err.project.not_active");
      }
      if (update.scratch === false && current.scratch !== true) {
        return refuse("err.project.not_scratch");
      }
      const label =
        update.label === undefined ? current.label : update.label.trim().slice(0, maxLabel);
      const next: Project = {
        project_id: current.project_id,
        kind: current.kind,
        primary_workspace_id: current.primary_workspace_id,
        ...(label === undefined || label === "" ? {} : { label }),
        ...(current.scratch === true && update.scratch !== false ? { scratch: true } : {}),
      };
      change((environment) => ({
        ...environment,
        projects: environment.projects.map((known) =>
          known.project_id === project_id ? next : known,
        ),
      }));
      return Promise.resolve();
    },
    removeProject: (project_id) => {
      const denied = barred("full");
      if (denied !== null) {
        return denied;
      }
      if (!state.get().projects.some((known) => known.project_id === project_id)) {
        return refuse("err.project.not_active");
      }
      if (state.get().conversations.some((row) => row.project_id === project_id)) {
        return refuse("err.project.in_use");
      }
      change((environment) => ({
        ...environment,
        projects: environment.projects.filter((known) => known.project_id !== project_id),
        workspaces: environment.workspaces.filter((place) => place.project_id !== project_id),
      }));
      return Promise.resolve();
    },
    acknowledgeDevice: (device_id) => {
      const denied = barred("full");
      if (denied !== null) {
        return denied;
      }
      change((environment) => ({
        ...environment,
        devices: environment.devices.map((device) =>
          device.device_id === device_id ? { ...device, acknowledged: true } : device,
        ),
      }));
      return Promise.resolve();
    },
    createConversation: (start: ConversationStart) => {
      const denied = barred("restricted");
      if (denied !== null) {
        return Promise.reject(new Refusal("local.client.offline"));
      }
      const environment = state.get();
      const named =
        start.project === null
          ? undefined
          : environment.projects.find(
              (known) => known.project_id === start.project && known.scratch !== true,
            );
      if (start.project !== null && named === undefined) {
        return refuse("err.project.not_active");
      }
      serial += 1;
      const scratch: Project | null =
        named === undefined
          ? {
              project_id: id("prj", serial),
              kind: "dir",
              scratch: true,
              primary_workspace_id: id("wks", serial),
            }
          : null;
      const place: Workspace | null =
        scratch === null
          ? null
          : {
              workspace_id: scratch.primary_workspace_id,
              root: `/srv/example/kraka-scratch/${String(serial)}`,
              kind: "dir",
              project_id: scratch.project_id,
              managed: true,
              trust: "trusted",
              conversations: 0,
            };
      const host = named ?? scratch;
      if (host === null) {
        return refuse("err.project.not_active");
      }
      if (!usable(environment, start.binding)) {
        return refuse("err.binding.executor_unavailable/not_installed");
      }
      const target = start.place.kind === "workspace" ? start.place.workspace_id : null;
      const chosen =
        target === null
          ? undefined
          : environment.workspaces.find(
              (known) => known.workspace_id === target && known.project_id === host.project_id,
            );
      if (start.place.kind === "workspace" && chosen === undefined) {
        return refuse("err.workspace.not_active");
      }
      const tree: Workspace | null =
        start.place.kind === "new_worktree" && named?.kind === "repo"
          ? {
              workspace_id: id("wks", serial),
              root: `/srv/example/worktrees/kraka-${String(serial)}`,
              kind: "worktree",
              project_id: host.project_id,
              managed: true,
              trust: "trusted",
              conversations: 0,
              git: { branch: `kraka/${String(serial).padStart(10, "0")}` },
            }
          : null;
      const workspace_id = tree?.workspace_id ?? chosen?.workspace_id ?? host.primary_workspace_id;
      const at = Date.now();
      const conversation: Conversation = {
        ...quiet,
        ord: Math.max(0, ...environment.conversations.map((row) => row.ord)) + 1,
        conv_id: id("cnv", serial),
        project_id: host.project_id,
        workspace_id,
        created_ts_ms: at,
        last_activity_ts_ms: at,
        executor: start.binding.executor,
        ...(start.binding.acp_agent === undefined ? {} : { acp_agent: start.binding.acp_agent }),
        assurance: start.binding.executor === "kernel" ? "os_kraka" : "os_executor",
        ...(start.binding.model === undefined ? {} : { model: start.binding.model }),
        ...(start.binding.native_model === undefined
          ? {}
          : { native_model: start.binding.native_model }),
        policy: { preset: "workspace_auto" },
      };
      change((current) => ({
        ...current,
        projects: scratch === null ? current.projects : [...current.projects, scratch],
        workspaces: [
          ...current.workspaces,
          ...(place === null ? [] : [place]),
          ...(tree === null ? [] : [tree]),
        ],
        conversations: [...current.conversations, conversation],
      }));
      return Promise.resolve(conversation.conv_id);
    },
    submitTurn: (conv_id: string, input: readonly InputPart[]) => {
      const denied = barred("restricted");
      if (denied !== null) {
        return denied;
      }
      const current = state.get().conversations.find((row) => row.conv_id === conv_id);
      if (current === undefined) {
        return refuse("err.conv.not_found");
      }
      if (input.length === 0) {
        return refuse("err.proto.invalid_params", { path: "input" });
      }
      const first = input.find((part) => part.kind === "text");
      const busy = current.running_turn !== undefined;
      const admitted = timelines.admit(conv_id, input);
      update(conv_id, (row) =>
        busy
          ? { ...row, queued: row.queued + 1, last_activity_ts_ms: Date.now() }
          : {
              ...startTurn(row),
              status: "running",
              running_turn: (row.running_turn ?? 0) + 1,
              unread: false,
              last_activity_ts_ms: Date.now(),
              ...(row.title === undefined && first?.kind === "text"
                ? { title: first.text.slice(0, 60) }
                : {}),
            },
      );
      if (!busy) {
        finish(conv_id, admitted);
      }
      return Promise.resolve();
    },
    releaseQueue: (conv_id: string) => {
      const denied = barred("restricted");
      if (denied !== null) {
        return denied;
      }
      const current = state.get().conversations.find((row) => row.conv_id === conv_id);
      if (current === undefined) {
        return refuse("err.conv.not_found");
      }
      if (current.queue_state !== "held") {
        return refuse("err.queue.not_held");
      }
      const starts = current.running_turn === undefined && current.queued > 0;
      update(conv_id, (row) =>
        starts
          ? {
              ...startTurn(row),
              queue_state: "flowing",
              status: "running",
              queued: row.queued - 1,
              running_turn: (row.running_turn ?? 0) + 1,
              last_activity_ts_ms: Date.now(),
            }
          : { ...row, queue_state: "flowing" },
      );
      if (starts) {
        finish(conv_id);
      }
      return Promise.resolve();
    },
    compactConversation: (conv_id: string) => {
      const denied = barred("restricted");
      if (denied !== null) {
        return denied;
      }
      if (!state.get().conversations.some((row) => row.conv_id === conv_id)) {
        return refuse("err.conv.not_found");
      }
      timelines.compact(conv_id);
      return Promise.resolve();
    },
    listFiles: (workspace_id: string, path: string) => {
      const denied = barred("read_only");
      if (denied !== null) {
        return denied;
      }
      const entries = files[path];
      if (
        !state.get().workspaces.some((known) => known.workspace_id === workspace_id) ||
        entries === undefined
      ) {
        return refuse("err.fs.not_found");
      }
      const sorted = [...entries].sort((first, second) => (first.name < second.name ? -1 : 1));
      return new Promise<readonly FileEntry[]>((resolve) => {
        timers.set(() => {
          resolve(sorted);
        }, 120);
      });
    },
    searchFiles: (workspace_id: string, query: string) => {
      const denied = barred("read_only");
      if (denied !== null) {
        return denied;
      }
      if (!state.get().workspaces.some((known) => known.workspace_id === workspace_id)) {
        return refuse("err.fs.not_found");
      }
      const needle = query.toLowerCase();
      const hits = Object.entries(files)
        .flatMap(([folder, entries]) =>
          entries
            .filter(
              (entry) =>
                entry.denied !== true &&
                (entry.kind === "file" || entry.kind === "dir") &&
                entry.name.toLowerCase().includes(needle),
            )
            .map((entry): FileHit & { readonly score: number } => ({
              path: folder === "" ? entry.name : `${folder}/${entry.name}`,
              kind: entry.kind === "dir" ? "dir" : "file",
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
    interruptTurn: (conv_id: string) => {
      const denied = barred("restricted");
      if (denied !== null) {
        return denied;
      }
      const current = state.get().conversations.find((row) => row.conv_id === conv_id);
      if (current?.running_turn === undefined) {
        return refuse("err.turn.not_running");
      }
      timelines.interrupt(conv_id);
      update(conv_id, (row) => ({ ...row, status: "stopping" }));
      timers.set(() => {
        const row = state.get().conversations.find((known) => known.conv_id === conv_id);
        if (
          row?.status !== "stopping" ||
          row.running_turn !== current.running_turn ||
          row.binding_seq !== current.binding_seq
        ) {
          return;
        }
        timelines.halted(conv_id);
        update(conv_id, (known) => ({
          ...settled(known, "interrupted"),
          queue_state: known.queued > 0 ? "held" : known.queue_state,
        }));
      }, 600);
      return Promise.resolve();
    },
    pageConversations: () => {
      const denied = barred("read_only");
      if (denied !== null) {
        return denied;
      }
      if (state.get().older) {
        change((environment) => ({
          ...environment,
          conversations: [
            ...environment.conversations,
            ...conversationsOf(earlier, 500, now, language),
          ],
          older: false,
        }));
      }
      return Promise.resolve();
    },
  };
  return client;
}

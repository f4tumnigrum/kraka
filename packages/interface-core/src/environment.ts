export const conversationStatuses = [
  "waiting_user",
  "stopping",
  "running",
  "unbound",
  "waiting_agents",
  "interrupted",
  "failed",
  "held",
  "idle",
] as const;
export const executors = ["kernel", "claude_code", "codex", "opencode", "pi", "acp"] as const;
export const assurances = ["os_kraka", "os_executor", "gate", "none"] as const;
export const policyPresets = ["ask", "workspace_auto", "full_access", "unattended"] as const;
export const deviceTiers = ["read_only", "restricted", "full"] as const;
export const deviceKinds = ["desktop", "cli", "web", "share"] as const;
export const upgradeStates = [
  "none",
  "staged",
  "draining",
  "switching",
  "probation",
  "committed",
  "rolled_back",
] as const;

export type ConversationStatus = (typeof conversationStatuses)[number];
export type Executor = (typeof executors)[number];
export type Assurance = (typeof assurances)[number];
export type PolicyPreset = (typeof policyPresets)[number];
export type DeviceTier = (typeof deviceTiers)[number];
export type DeviceKind = (typeof deviceKinds)[number];
export type UpgradeState = (typeof upgradeStates)[number];
export type QueueState = "flowing" | "held";
export type LogStatus = "active" | "frozen" | "damaged";
export type ProjectKind = "repo" | "dir";
export type WorkspaceKind = "dir" | "git" | "worktree";
export type TrustState = "untrusted" | "trusted" | "changed";
export type WorktreeState = "ready" | "cleaned";
export type DaemonState = "serving" | "draining" | "safe_mode" | "stopping";
export type PreviousExit = "first_start" | "clean" | "upgrade" | "crash" | "killed";
export type DeviceState = "active" | "revoked" | "expired";
export type DeviceOrigin = "local" | "paired";

export interface Conversation {
  readonly ord: number;
  readonly conv_id: string;
  readonly project_id: string;
  readonly workspace_id: string;
  readonly title?: string;
  readonly archived: boolean;
  readonly pinned: boolean;
  readonly tags: readonly string[];
  readonly created_ts_ms: number;
  readonly last_activity_ts_ms: number;
  readonly forked_from_conv_id?: string;
  readonly fork_dependents: number;
  readonly executor?: Executor;
  readonly acp_agent?: string;
  readonly binding_seq?: number;
  readonly handoff_seq?: number;
  readonly parent?: { readonly conv_id: string };
  readonly assurance?: Assurance;
  readonly model?: { readonly provider?: string; readonly model_id?: string };
  readonly native_model?: string;
  readonly status: ConversationStatus;
  readonly running_turn?: number;
  readonly pending: { readonly approvals: number; readonly questions: number };
  readonly queued: number;
  readonly queue_state: QueueState;
  readonly jobs_running: number;
  readonly agents_open: number;
  readonly timers_pending?: number;
  readonly unread: boolean;
  readonly unread_seq?: number;
  readonly policy?: { readonly preset: PolicyPreset; readonly unavailable?: boolean };
  readonly log_status: LogStatus;
  readonly imported?: boolean;
}

export interface Project {
  readonly project_id: string;
  readonly kind: ProjectKind;
  readonly label?: string;
  readonly scratch?: boolean;
  readonly primary_workspace_id: string;
}

export interface Workspace {
  readonly workspace_id: string;
  readonly root: string;
  readonly kind: WorkspaceKind;
  readonly project_id: string;
  readonly label?: string;
  readonly managed: boolean;
  readonly trust: TrustState;
  readonly conversations: number;
  readonly root_missing?: boolean;
  readonly state?: WorktreeState;
  readonly git?: { readonly branch?: string; readonly dirty?: number };
}

export interface Device {
  readonly device_id: string;
  readonly name: string;
  readonly kind: DeviceKind;
  readonly platform?: string;
  readonly origin?: DeviceOrigin;
  readonly acknowledged?: boolean;
  readonly state: DeviceState;
  readonly paired_ts_ms: number;
}

export interface Daemon {
  readonly version: string;
  readonly state: DaemonState;
  readonly prev_exit: PreviousExit;
  readonly upgrade: { readonly state: UpgradeState };
}

export type LoginState = "logged_in" | "logged_out" | "unknown";

export interface AcpAgent {
  readonly name: string;
  readonly available: boolean;
  readonly label?: string;
  readonly version?: string;
  readonly why?: string;
  readonly assurance?: Assurance;
  readonly repo_config_isolation?: "full" | "partial" | "none";
}

export interface ExecutorRow {
  readonly executor: Executor;
  readonly available: boolean;
  readonly why?: string;
  readonly version?: string;
  readonly login?: LoginState;
  readonly assurance?: Assurance;
  readonly repo_config_isolation?: "full" | "partial" | "none";
  readonly model_select?: "none" | "at_start" | "per_turn";
  readonly agents?: readonly AcpAgent[];
}

export interface ModelRow {
  readonly provider: string;
  readonly model_id: string;
  readonly label?: string;
  readonly available: boolean;
  readonly why?: string;
  readonly context_window?: number;
  readonly image_input?: boolean;
  readonly efforts?: readonly string[];
  readonly is_default?: boolean;
}

export interface Session {
  readonly device_id: string;
  readonly effective_tier: DeviceTier;
  readonly local: boolean;
}

export const links = ["offline", "connecting", "connected", "reconnecting"] as const;

export type Link = (typeof links)[number];

export interface Environment {
  readonly link: Link;
  readonly session: Session | null;
  readonly daemon: Daemon | null;
  readonly projects: readonly Project[];
  readonly workspaces: readonly Workspace[];
  readonly conversations: readonly Conversation[];
  readonly devices: readonly Device[];
  readonly executors: readonly ExecutorRow[];
  readonly models: readonly ModelRow[];
  readonly older: boolean;
}

export const emptyEnvironment: Environment = {
  link: "offline",
  session: null,
  daemon: null,
  projects: [],
  workspaces: [],
  conversations: [],
  devices: [],
  executors: [],
  models: [],
  older: false,
};

export type FileEntryKind = "file" | "dir" | "symlink" | "other";

export interface FileEntry {
  readonly name: string;
  readonly kind: FileEntryKind;
  readonly denied?: boolean;
  readonly lossy?: boolean;
}

export interface ConversationMeta {
  readonly title?: string;
  readonly archived?: boolean;
  readonly pinned?: boolean;
  readonly read_through_seq?: number;
}

export interface ProjectUpdate {
  readonly label?: string;
  readonly scratch?: false;
}

export const maxTitle = 200;
export const maxLabel = 200;
export const maxRootBytes = 4096;

export type RefusalArgs = Readonly<Record<string, string | number>>;

export class Refusal extends Error {
  readonly key: string;
  readonly args: RefusalArgs;

  constructor(key: string, args: RefusalArgs = {}) {
    super(key);
    this.name = "Refusal";
    this.key = key;
    this.args = args;
  }
}

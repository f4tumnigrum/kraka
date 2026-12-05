import type {
  AddSource,
  AddStep,
  AccountQuota,
  AddableExecutor,
  AddedProject,
  ExecutorAddition,
  ExecutorChange,
  SignInWay,
  Creation,
  FolderListing,
  ForgeAccount,
  HostPlaces,
  ProjectAccess,
  RepositoryList,
  RepositoryLookup,
  AppearancePatch,
  ApprovalScope,
  Behavior,
  Catalog,
  ChangeScope,
  ChangeSet,
  CommandId,
  Connection,
  ExecutorPick,
  FileHit,
  FileTarget,
  HostState,
  InputDraft,
  Keymap,
  LanguageChoice,
  LanguageState,
  Layout,
  ListChange,
  ListCounts,
  ListRow,
  ListThread,
  Material,
  MaterialChoice,
  Os,
  PermissionMode,
  Preferences,
  ProjectBranches,
  PublishDraft,
  RepoBranch,
  RepoState,
  SwitchPreview,
  ThreadSnapshot,
  ThreadStart,
  DevicePlatform,
  ReachKind,
  RecentFolders,
  SignInState,
  ToolDetail,
  UsageHistory,
  UsagePeriod,
  WallpaperImage,
  WorkFile,
} from "@kraka/interface-core";

export interface Readable<T> {
  readonly get: () => T;
  readonly subscribe: (listener: () => void) => () => void;
}

export interface Surface {
  readonly material: Material;
  readonly materials: readonly MaterialChoice[];
  readonly accent: string | null;
}

export interface Imported {
  readonly added: number;
  readonly skipped: number;
}

export interface Wallpapers {
  readonly choose: () => Promise<Imported>;
  readonly add: (files: readonly File[]) => Promise<Imported>;
  readonly remove: (id: string) => Promise<void>;
  readonly clear: () => Promise<void>;
  readonly url: (image: WallpaperImage, size: "full" | "thumb") => string | null;
  readonly revision: Readable<number>;
}

export interface Note {
  readonly title: string;
  readonly body: string;
}

export type NoteAccess = "granted" | "denied" | "unsupported";

export interface LiveText {
  readonly get: (id: string) => string;
  readonly subscribe: (id: string, listener: () => void) => () => void;
}

export interface ApprovalDecision {
  readonly key: string;
  readonly decision: "allow" | "deny";
  readonly scope: ApprovalScope;
}

export interface QuestionAnswer {
  readonly key: string;
  readonly answer: string;
  readonly selected?: readonly string[];
}

export type RevertMode = "dialogue" | "both";

export interface ThreadSession {
  readonly state: Readable<ThreadSnapshot>;
  readonly live: LiveText;
  readonly close: () => void;
  readonly older: () => Promise<void>;
  readonly send: (input: InputDraft) => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly forceStop: () => Promise<void>;
  readonly decide: (requestId: string, decision: ApprovalDecision) => Promise<void>;
  readonly answer: (requestId: string, answers: readonly QuestionAnswer[]) => Promise<void>;
  readonly readReply: (requestId: string) => Promise<void>;
  readonly submitSecret: (requestId: string, secret: string | null) => Promise<void>;
  readonly sendQueuedNow: (roundId: string) => Promise<void>;
  readonly editQueued: (roundId: string, text: string) => Promise<void>;
  readonly cancelQueued: (roundId: string) => Promise<void>;
  readonly reorderQueue: (roundIds: readonly string[]) => Promise<void>;
  readonly releaseQueue: () => Promise<void>;
  readonly revert: (roundId: string, mode: RevertMode) => Promise<string>;
  readonly fork: (roundId: string) => Promise<string>;
  readonly repo: Readable<RepoState>;
  readonly changes: (scope: ChangeScope) => Promise<ChangeSet>;
  readonly branches: () => Promise<readonly RepoBranch[]>;
  readonly createBranch: (name: string) => Promise<void>;
  readonly checkoutBranch: (name: string) => Promise<void>;
  readonly pullBranch: () => Promise<void>;
  readonly publish: (draft: PublishDraft) => Promise<void>;
  readonly linkPull: (locator: string) => Promise<void>;
  readonly unlinkPull: (pull: number) => Promise<void>;
  readonly watchPull: (pull: number, watch: boolean) => Promise<void>;
  readonly checkLog: (pull: number, checkId: string) => Promise<string>;
  readonly toolDetail: (itemId: string) => Promise<ToolDetail>;
  readonly cancelChild: (taskId: string) => Promise<void>;
  readonly stopChildren: () => Promise<number>;
  readonly retry: (roundId: string) => Promise<void>;
  readonly compact: (instructions: string | null) => Promise<void>;
  readonly setMode: (mode: PermissionMode) => Promise<void>;
  readonly previewSwitch: (pick: ExecutorPick) => Promise<SwitchPreview>;
  readonly switchSession: (previewId: string) => Promise<void>;
  readonly clear: () => Promise<void>;
  readonly markReviewed: () => Promise<void>;
  readonly takeReturned: (id: string) => Promise<string>;
}

export type PairingTrouble =
  | "offline"
  | "reconnecting"
  | "outdated"
  | "identityChanged"
  | "expired"
  | "declined"
  | "revoked"
  | "keyExpired"
  | "unknownDevice"
  | "other";

export interface PairingView {
  readonly stage: NonNullable<Connection["pairing"]>["stage"] | null;
  readonly environmentId: string | null;
  readonly publicKey: string | null;
  readonly invited: boolean;
  readonly code: string | null;
  readonly waiting: boolean;
  readonly problem: string | null;
  readonly trouble: PairingTrouble | null;
  readonly platform: DevicePlatform | null;
  readonly start: {
    readonly phase: "starting" | "failed";
    readonly detail: string | null;
  } | null;
}

export interface PairingClient {
  readonly state: Readable<PairingView>;
  readonly offer: (link: string) => boolean;
  readonly proceed: (name: string | null) => Promise<void>;
  readonly cancel: () => void;
  readonly restart: () => Promise<void>;
  readonly retry: () => void;
}

export interface ProjectsClient {
  readonly access: Readable<ProjectAccess>;
  readonly places: () => Promise<HostPlaces>;
  readonly browse: (path: string) => Promise<FolderListing>;
  readonly add: (path: string, create: boolean) => Promise<AddedProject>;
  readonly forge: () => Promise<ForgeAccount>;
  readonly lookup: (reference: string) => Promise<RepositoryLookup>;
  readonly repositories: (filter: string) => Promise<RepositoryList>;
  readonly clone: (source: string, destination: string, name: string) => Promise<string>;
  readonly create: (parent: string, name: string, git: boolean) => Promise<string>;
  readonly creations: Readable<readonly Creation[]>;
  readonly cancel: (creationId: string) => Promise<void>;
  readonly retry: (creationId: string) => Promise<string>;
  readonly dismiss: (creationId: string) => void;
  readonly rename: (projectId: string, name: string | null) => Promise<void>;
  readonly conversations: (projectId: string) => Promise<number>;
  readonly remove: (projectId: string, conversations: number) => Promise<void>;
  readonly recentFolders: () => Promise<RecentFolders>;
}

export interface SignInFlow {
  readonly state: Readable<SignInState>;
  readonly cancel: () => void;
}

export interface ExecutorsClient {
  readonly recheck: (instanceIds: readonly string[]) => Promise<void>;
  readonly signIn: (instanceId: string, way?: SignInWay) => SignInFlow;
  readonly setEnabled: (instanceId: string, enabled: boolean) => Promise<void>;
  readonly forget: (instanceId: string) => Promise<void>;
  readonly change: (instanceId: string, change: ExecutorChange) => Promise<void>;
  readonly addable: () => Promise<readonly AddableExecutor[]>;
  readonly add: (addition: ExecutorAddition) => Promise<string>;
}

export interface DeviceEntry {
  readonly id: string;
  readonly name: string;
  readonly platform: DevicePlatform | null;
  readonly self: boolean;
  readonly owner: boolean;
  readonly online: boolean;
  readonly lastSeenAt: number | null;
  readonly pairedAt: number | null;
  readonly needsPairing: boolean;
}

export interface DeviceApplicant {
  readonly requestId: string;
  readonly inviteId: string;
  readonly name: string | null;
  readonly platform: DevicePlatform | null;
  readonly code: string;
  readonly at: number;
}

export interface DeviceInvite {
  readonly id: string;
  readonly link: string | null;
  readonly reach: ReachKind;
  readonly expiresAt: number;
}

export type ReachMissing = "install" | "start" | "signIn" | "certificates" | "permission" | "other";

export interface TailscaleReach {
  readonly state: "off" | "starting" | "on" | "unavailable";
  readonly missing: ReachMissing | null;
  readonly command: string | null;
  readonly url: string | null;
  readonly origin: string | null;
  readonly detail: string | null;
}

export interface OwnDevice {
  readonly name: string;
  readonly platform: DevicePlatform | null;
  readonly pairedAt: number | null;
  readonly keyExpiresAt: number | null;
  readonly renews: boolean;
  readonly notifies: boolean;
}

export interface IdleExit {
  readonly minutes: number | null;
}

export interface DevicesView {
  readonly ready: boolean;
  readonly devices: readonly DeviceEntry[];
  readonly applicants: readonly DeviceApplicant[];
  readonly invites: readonly DeviceInvite[];
  readonly reach: TailscaleReach | null;
  readonly fullAccess: boolean | null;
  readonly own: OwnDevice | null;
  readonly idle: IdleExit | null;
}

export interface DevicesClient {
  readonly state: Readable<DevicesView>;
  readonly watch: () => () => void;
  readonly invite: () => Promise<DeviceInvite>;
  readonly cancelInvite: (inviteId: string) => Promise<void>;
  readonly allow: (requestId: string) => Promise<void>;
  readonly decline: (requestId: string) => Promise<void>;
  readonly rename: (deviceId: string, name: string) => Promise<void>;
  readonly revoke: (deviceId: string) => Promise<void>;
  readonly setReach: (on: boolean) => Promise<void>;
  readonly setFullAccess: (on: boolean) => Promise<void>;
  readonly forgetSelf: () => Promise<void>;
  readonly setIdleExit: (minutes: number | null) => Promise<void>;
}

export interface FolderPicker {
  readonly choose: (start: string | null) => Promise<string | null>;
  readonly dropped: (file: File) => string | null;
}

export interface WarmHint {
  readonly projectId: string;
  readonly executor: ExecutorPick;
  readonly mode: PermissionMode;
}

export interface WorkClient {
  readonly connection: Readable<Connection>;
  readonly pairing?: PairingClient;
  readonly catalog: Readable<Catalog>;
  readonly executors: ExecutorsClient;
  readonly devices: DevicesClient;
  readonly quotas: Readable<readonly AccountQuota[]>;
  readonly refreshQuota: (instanceId: string) => Promise<void>;
  readonly usageHistory: (period: UsagePeriod) => Promise<UsageHistory>;
  readonly openThread: (threadId: string) => ThreadSession;
  readonly startThread: (start: ThreadStart) => Promise<string>;
  readonly warm: (hint: WarmHint) => void;
  readonly projects: ProjectsClient;
  readonly openScratch: () => Promise<string>;
  readonly projectBranches: (projectId: string) => Promise<ProjectBranches>;
  readonly listFiles: (target: FileTarget, directory: string) => Promise<readonly WorkFile[]>;
  readonly searchFiles: (target: FileTarget, query: string) => Promise<readonly FileHit[]>;
}

export interface ThreadList {
  readonly link: "offline" | "connecting" | "current";
  readonly rows: readonly ListRow[];
  readonly counts: ListCounts;
  readonly earlier: readonly ListThread[];
  readonly moreEarlier: boolean;
}

export interface ThreadSearch {
  readonly threads: readonly ListThread[];
  readonly complete: boolean;
}

export interface ThreadListClient {
  readonly state: Readable<ThreadList>;
  readonly change: (thread: ListThread, change: ListChange) => Promise<void>;
  readonly rename: (thread: ListThread, title: string) => Promise<void>;
  readonly remove: (thread: ListThread) => Promise<void>;
  readonly readEarlier: () => Promise<void>;
  readonly readArchived: () => Promise<readonly ListThread[]>;
  readonly search: (text: string) => Promise<ThreadSearch>;
}

export interface WorkAccess<Method extends keyof WorkClient> {
  readonly work: Pick<WorkClient, Method>;
}

export interface MachineScope {
  readonly work: WorkClient;
  readonly threads: ThreadListClient;
}

export type MachineReach =
  | { readonly kind: "this" }
  | { readonly kind: "page" }
  | { readonly kind: "address"; readonly origin: string }
  | { readonly kind: "ssh"; readonly host: string };

export interface Machine extends MachineScope {
  readonly id: string;
  readonly environmentId: string | null;
  readonly label: string | null;
  readonly hostLabel: string | null;
  readonly localName: string | null;
  readonly local: boolean;
  readonly reach: MachineReach;
  readonly update: (() => Promise<void>) | null;
}

export interface MachineAddition {
  readonly step: Readable<AddStep>;
  readonly submit: (link: string) => void;
  readonly submitSsh: (destination: string) => void;
  readonly approve: () => void;
  readonly cancel: () => void;
}

export interface Machines {
  readonly source: AddSource;
  readonly list: Readable<readonly Machine[]>;
  readonly add: () => MachineAddition;
  readonly sshHosts: (() => Promise<readonly string[]>) | null;
  readonly remove: (id: string) => Promise<void>;
  readonly rename: (id: string, name: string | null) => Promise<void>;
}

export type QuitChoice = "ask" | "keep" | "stop";

export interface QuitSetting {
  readonly choice: Readable<QuitChoice>;
  readonly set: (choice: QuitChoice) => Promise<void>;
}

export interface Platform {
  readonly kind: "desktop" | "web";
  readonly os: Os;
  readonly version: string;
  readonly host: Readable<HostState>;
  readonly relaunch: () => void;
  readonly preferences: Readable<Preferences>;
  readonly surface: Readable<Surface>;
  readonly update: (patch: AppearancePatch) => Promise<void>;
  readonly language: Readable<LanguageState>;
  readonly setLanguage: (choice: LanguageChoice) => Promise<void>;
  readonly layout: Layout;
  readonly saveLayout: (layout: Layout) => void;
  readonly keys: Readable<Keymap>;
  readonly setKeys: (keymap: Keymap) => Promise<void>;
  readonly captureKeys: (on: boolean) => void;
  readonly behavior: Readable<Behavior>;
  readonly setBehavior: (behavior: Behavior) => Promise<void>;
  readonly notify: (note: Note, open: () => void) => void;
  readonly allowNotes: () => Promise<NoteAccess>;
  readonly notesBlocked: Readable<boolean>;
  readonly openNoteSettings: (() => void) | null;
  readonly setWorking: (working: boolean) => void;
  readonly wallpapers: Wallpapers;
  readonly machines: Machines;
  readonly openLink: (url: string) => void;
  readonly copyText: (text: string) => Promise<void>;
  readonly folders: FolderPicker | null;
  readonly quit?: QuitSetting | null;
  readonly onCommand: (listener: (id: CommandId) => void) => () => void;
  readonly onZoom?: (listener: (percent: number) => void) => () => void;
}

import type {
  AppearancePatch,
  ApprovalScope,
  Behavior,
  CommandId,
  ConversationMeta,
  ConversationStart,
  DiffFile,
  Environment,
  ExecutorChoice,
  FileEntry,
  HandoffChoice,
  HandoffPreview,
  HostState,
  InputPart,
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
  Preferences,
  ProjectUpdate,
  ThreadSnapshot,
  ToolDetail,
  WallpaperImage,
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
  readonly send: (input: readonly InputPart[]) => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly forceStop: () => Promise<void>;
  readonly decide: (requestId: string, decision: ApprovalDecision) => Promise<void>;
  readonly answer: (requestId: string, answers: readonly QuestionAnswer[]) => Promise<void>;
  readonly submitSecret: (requestId: string, secret: string | null) => Promise<void>;
  readonly sendQueuedNow: (roundId: string) => Promise<void>;
  readonly editQueued: (roundId: string, text: string) => Promise<void>;
  readonly cancelQueued: (roundId: string) => Promise<void>;
  readonly releaseQueue: () => Promise<void>;
  readonly revert: (roundId: string, mode: RevertMode) => Promise<string>;
  readonly fork: (roundId: string) => Promise<string>;
  readonly diff: (roundId: string) => Promise<readonly DiffFile[]>;
  readonly toolDetail: (itemId: string) => Promise<ToolDetail>;
  readonly retry: (roundId: string) => Promise<void>;
  readonly compact: (instructions: string | null) => Promise<void>;
  readonly clear: () => Promise<void>;
  readonly markReviewed: () => Promise<void>;
}

export interface FileHit {
  readonly path: string;
  readonly kind: "file" | "dir";
}

export interface EnvironmentClient {
  readonly state: Readable<Environment>;
  readonly openThread: (threadId: string) => ThreadSession;
  readonly setConversationMeta: (conv_id: string, meta: ConversationMeta) => Promise<void>;
  readonly removeConversation: (conv_id: string, interrupt_running: boolean) => Promise<void>;
  readonly addWorkspace: (root: string, label: string | null) => Promise<void>;
  readonly updateProject: (project_id: string, update: ProjectUpdate) => Promise<void>;
  readonly removeProject: (project_id: string) => Promise<void>;
  readonly acknowledgeDevice: (device_id: string) => Promise<void>;
  readonly pageConversations: () => Promise<void>;
  readonly createConversation: (start: ConversationStart) => Promise<string>;
  readonly previewHandoff: (
    id: string,
    to: ExecutorChoice,
    choice: HandoffChoice,
  ) => Promise<HandoffPreview>;
  readonly commitHandoff: (
    id: string,
    to: ExecutorChoice,
    choice: HandoffChoice & { readonly expect_digest: string },
  ) => Promise<void>;
  readonly cancelHandoff: (id: string, handoffSeq: number) => Promise<void>;
  readonly submitTurn: (conv_id: string, input: readonly InputPart[]) => Promise<void>;
  readonly interruptTurn: (conv_id: string, reason?: "handoff") => Promise<void>;
  readonly releaseQueue: (conv_id: string) => Promise<void>;
  readonly compactConversation: (conv_id: string) => Promise<void>;
  readonly listFiles: (workspace_id: string, path: string) => Promise<readonly FileEntry[]>;
  readonly searchFiles: (workspace_id: string, query: string) => Promise<readonly FileHit[]>;
}

export interface ThreadList {
  readonly link: "offline" | "connecting" | "current";
  readonly rows: readonly ListRow[];
  readonly counts: ListCounts;
  readonly earlier: readonly ListThread[];
  readonly moreEarlier: boolean;
  readonly projects: ReadonlyMap<string, string>;
}

export interface ThreadSearch {
  readonly threads: readonly ListThread[];
  readonly complete: boolean;
}

export interface ThreadListClient {
  readonly state: Readable<ThreadList>;
  readonly canSend: (threadId: string) => boolean;
  readonly change: (thread: ListThread, change: ListChange) => Promise<void>;
  readonly rename: (thread: ListThread, title: string) => Promise<void>;
  readonly remove: (thread: ListThread) => Promise<void>;
  readonly readEarlier: () => Promise<void>;
  readonly readArchived: () => Promise<readonly ListThread[]>;
  readonly search: (text: string) => Promise<ThreadSearch>;
}

export interface EnvironmentAccess<Method extends keyof EnvironmentClient> {
  readonly environment: Pick<EnvironmentClient, Method>;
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
  readonly environment: EnvironmentClient;
  readonly threads: ThreadListClient;
  readonly openLink: (url: string) => void;
  readonly copyText: (text: string) => Promise<void>;
  readonly onCommand: (listener: (id: CommandId) => void) => () => void;
  readonly onZoom?: (listener: (percent: number) => void) => () => void;
}

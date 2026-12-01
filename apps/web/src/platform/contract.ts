import type {
  AppearancePatch,
  Behavior,
  CommandId,
  ConversationMeta,
  ConversationStart,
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
  Material,
  MaterialChoice,
  Os,
  Preferences,
  ProjectUpdate,
  TimelineEvent,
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

export interface ConversationFeed {
  readonly close: () => void;
  readonly older: () => Promise<void>;
}

export interface EnvironmentClient {
  readonly state: Readable<Environment>;
  readonly openConversation: (
    conv_id: string,
    deliver: (events: readonly TimelineEvent[]) => void,
  ) => ConversationFeed;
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
  readonly openLink: (url: string) => void;
  readonly copyText: (text: string) => Promise<void>;
  readonly onCommand: (listener: (id: CommandId) => void) => () => void;
  readonly onZoom?: (listener: (percent: number) => void) => () => void;
}

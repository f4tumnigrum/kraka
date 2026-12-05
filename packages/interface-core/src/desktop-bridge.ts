import type {
  AppearancePatch,
  Material,
  MaterialChoice,
  Preferences,
  WallpaperImage,
} from "./appearance";
import type { Behavior } from "./behavior";
import type { HostState } from "./host";
import type { Keymap } from "./keys";
import type { LanguageChoice, LanguageState } from "./language";
import type { Layout } from "./layout";

export interface ShellInfo {
  readonly version: string;
  readonly platform: string;
  readonly material: Material;
  readonly materials: readonly MaterialChoice[];
  readonly accent: string | null;
  readonly language: LanguageState;
}

export type QuitChoice = "ask" | "keep" | "stop";

const quitChoices: readonly QuitChoice[] = ["ask", "keep", "stop"];

export function quitChoiceOf(value: unknown): QuitChoice | null {
  return quitChoices.find((choice) => choice === value) ?? null;
}

export interface Opening {
  readonly info: ShellInfo;
  readonly host: HostState;
  readonly preferences: Preferences;
  readonly layout: Layout;
  readonly keys: Keymap;
  readonly behavior: Behavior;
  readonly quit: QuitChoice;
  readonly route: string;
}

export type PictureSize = "full" | "thumb";

export interface WallpaperPicture {
  readonly image: WallpaperImage;
  readonly full: Uint8Array;
  readonly thumb: Uint8Array;
}

export interface WallpaperAdded {
  readonly preferences: Preferences;
  readonly added: boolean;
}

export interface NoteRequest {
  readonly title: string;
  readonly body: string;
  readonly token: number;
}

export const maxNoteText = 400;

export function noteOf(value: unknown): NoteRequest | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const { title, body, token } = value as Record<string, unknown>;
  return typeof title === "string" &&
    typeof body === "string" &&
    title.length <= maxNoteText &&
    body.length <= maxNoteText &&
    typeof token === "number" &&
    Number.isSafeInteger(token) &&
    token > 0
    ? { title, body, token }
    : null;
}

export interface WorkBridge {
  readonly request: (message: unknown, bytes?: Uint8Array) => Promise<unknown>;
  readonly onPush: (listener: (message: unknown) => void) => () => void;
}

export interface KrakaBridge {
  readonly open: () => Promise<Opening>;
  readonly onInfo: (listener: (info: ShellInfo) => void) => () => void;
  readonly onHost: (listener: (state: HostState) => void) => () => void;
  readonly relaunch: () => void;
  readonly updateAppearance: (patch: AppearancePatch) => Promise<Preferences>;
  readonly onAppearance: (listener: (preferences: Preferences) => void) => () => void;
  readonly setLanguage: (choice: LanguageChoice) => Promise<LanguageState>;
  readonly saveLayout: (layout: Layout) => void;
  readonly setKeys: (keys: Keymap) => Promise<Keymap>;
  readonly onKeys: (listener: (keys: Keymap) => void) => () => void;
  readonly captureKeys: (on: boolean) => void;
  readonly setBehavior: (behavior: Behavior) => Promise<Behavior>;
  readonly onBehavior: (listener: (behavior: Behavior) => void) => () => void;
  readonly setQuit: (choice: QuitChoice) => Promise<QuitChoice>;
  readonly onQuit: (listener: (choice: QuitChoice) => void) => () => void;
  readonly notify: (note: NoteRequest) => void;
  readonly onNoteOpened: (listener: (token: number) => void) => () => void;
  readonly onNoteShown: (listener: (shown: boolean) => void) => () => void;
  readonly openNoteSettings: () => void;
  readonly setWorking: (working: boolean) => void;
  readonly addWallpaper: (picture: WallpaperPicture) => Promise<WallpaperAdded>;
  readonly removeWallpaper: (id: string) => Promise<Preferences>;
  readonly clearWallpapers: () => Promise<Preferences>;
  readonly wallpaper: (id: string, size: PictureSize) => Promise<Uint8Array | null>;
  readonly openLink: (url: string) => void;
  readonly onCommand: (listener: (id: string) => void) => () => void;
  readonly onZoom: (listener: (percent: number) => void) => () => void;
  readonly setAttentionCount: (count: number) => void;
  readonly chooseFolder: (start: string | null) => Promise<string | null>;
  readonly droppedPath: (file: unknown) => string | null;
  readonly work: WorkBridge;
}

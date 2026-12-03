import {
  type AppearancePatch,
  type Behavior,
  type Keymap,
  type LanguageChoice,
  type Layout,
  type PictureSize,
  type Preferences,
  type WallpaperAdded,
  type WallpaperImage,
  bytesOf,
  isImageId,
  isLanguageChoice,
  isPictureSize,
  isRecord,
  maxImageBytes,
  parseBehavior,
  parseImages,
  parseKeymap,
  parseLanguageChoice,
  parseLayout,
  parsePatch,
  parsePreferences,
} from "@kraka/interface-core";
import { parseQuitChoice, type QuitChoice } from "./residency";

export interface Settings {
  readonly appearance: Preferences;
  readonly language: LanguageChoice;
  readonly layout: Layout;
  readonly keys: Keymap;
  readonly behavior: Behavior;
  readonly quit: QuitChoice;
}

export type Call =
  | { readonly name: "appearance.update"; readonly patch: AppearancePatch }
  | { readonly name: "language.set"; readonly choice: LanguageChoice }
  | { readonly name: "layout.save"; readonly layout: Layout }
  | { readonly name: "keys.set"; readonly keys: Keymap }
  | { readonly name: "behavior.set"; readonly behavior: Behavior }
  | { readonly name: "quit.set"; readonly choice: QuitChoice }
  | {
      readonly name: "wallpaper.add";
      readonly image: WallpaperImage;
      readonly full: Uint8Array;
      readonly thumb: Uint8Array;
    }
  | { readonly name: "wallpaper.remove"; readonly id: string }
  | { readonly name: "wallpaper.clear" }
  | { readonly name: "wallpaper.read"; readonly id: string; readonly size: PictureSize };

export interface Results {
  readonly "appearance.update": Preferences;
  readonly "language.set": LanguageChoice;
  readonly "layout.save": Layout;
  readonly "keys.set": Keymap;
  readonly "behavior.set": Behavior;
  readonly "quit.set": QuitChoice;
  readonly "wallpaper.add": WallpaperAdded;
  readonly "wallpaper.remove": Preferences;
  readonly "wallpaper.clear": Preferences;
  readonly "wallpaper.read": Uint8Array | null;
}

export type CallName = Call["name"];

export type ToCore =
  | { readonly kind: "start"; readonly desk: string }
  | { readonly kind: "call"; readonly id: number; readonly call: Call }
  | { readonly kind: "exit" };

export type FromCore =
  | { readonly kind: "ready"; readonly settings: Settings }
  | { readonly kind: "result"; readonly id: number; readonly value: unknown }
  | { readonly kind: "failure"; readonly id: number; readonly reason: string }
  | { readonly kind: "finished" };

export const coreUnavailable = "local.client.desktop.core_unavailable";

function isId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function parseSettings(value: unknown): Settings {
  const raw = isRecord(value) ? value : {};
  return {
    appearance: parsePreferences(raw["appearance"]),
    language: parseLanguageChoice(raw["language"]),
    layout: parseLayout(raw["layout"]),
    keys: parseKeymap(raw["keys"]),
    behavior: parseBehavior(raw["behavior"]),
    quit: parseQuitChoice(raw["quit"]),
  };
}

function parseCall(value: unknown): Call | null {
  if (!isRecord(value)) {
    return null;
  }
  switch (value["name"]) {
    case "appearance.update":
      return { name: "appearance.update", patch: parsePatch(value["patch"]) };
    case "language.set":
      return isLanguageChoice(value["choice"])
        ? { name: "language.set", choice: value["choice"] }
        : null;
    case "layout.save":
      return isRecord(value["layout"])
        ? { name: "layout.save", layout: parseLayout(value["layout"]) }
        : null;
    case "keys.set":
      return isRecord(value["keys"])
        ? { name: "keys.set", keys: parseKeymap(value["keys"]) }
        : null;
    case "behavior.set":
      return isRecord(value["behavior"])
        ? { name: "behavior.set", behavior: parseBehavior(value["behavior"]) }
        : null;
    case "quit.set":
      return { name: "quit.set", choice: parseQuitChoice(value["choice"]) };
    case "wallpaper.add": {
      const [image] = parseImages([value["image"]]);
      const full = bytesOf(value["full"], maxImageBytes);
      const thumb = bytesOf(value["thumb"], maxImageBytes);
      return image === undefined || full === null || thumb === null
        ? null
        : { name: "wallpaper.add", image, full, thumb };
    }
    case "wallpaper.remove":
      return isImageId(value["id"]) ? { name: "wallpaper.remove", id: value["id"] } : null;
    case "wallpaper.clear":
      return { name: "wallpaper.clear" };
    case "wallpaper.read":
      return isImageId(value["id"]) && isPictureSize(value["size"])
        ? { name: "wallpaper.read", id: value["id"], size: value["size"] }
        : null;
    default:
      return null;
  }
}

export function parseToCore(value: unknown): ToCore | null {
  if (!isRecord(value)) {
    return null;
  }
  switch (value["kind"]) {
    case "start":
      return typeof value["desk"] === "string" && value["desk"] !== ""
        ? { kind: "start", desk: value["desk"] }
        : null;
    case "call": {
      const call = parseCall(value["call"]);
      return isId(value["id"]) && call !== null ? { kind: "call", id: value["id"], call } : null;
    }
    case "exit":
      return { kind: "exit" };
    default:
      return null;
  }
}

export function parseFromCore(value: unknown): FromCore | null {
  if (!isRecord(value)) {
    return null;
  }
  switch (value["kind"]) {
    case "ready":
      return { kind: "ready", settings: parseSettings(value["settings"]) };
    case "result":
      return isId(value["id"]) ? { kind: "result", id: value["id"], value: value["value"] } : null;
    case "failure":
      return isId(value["id"]) && typeof value["reason"] === "string"
        ? { kind: "failure", id: value["id"], reason: value["reason"] }
        : null;
    case "finished":
      return { kind: "finished" };
    default:
      return null;
  }
}

export function parseResult<N extends CallName>(name: N, value: unknown): Results[N];
export function parseResult(name: CallName, value: unknown): Results[CallName] {
  switch (name) {
    case "appearance.update":
    case "wallpaper.remove":
    case "wallpaper.clear":
      return parsePreferences(value);
    case "language.set":
      return parseLanguageChoice(value);
    case "layout.save":
      return parseLayout(value);
    case "keys.set":
      return parseKeymap(value);
    case "behavior.set":
      return parseBehavior(value);
    case "quit.set":
      return parseQuitChoice(value);
    case "wallpaper.add": {
      const raw = isRecord(value) ? value : {};
      return { preferences: parsePreferences(raw["preferences"]), added: raw["added"] === true };
    }
    case "wallpaper.read":
      return bytesOf(value, maxImageBytes);
  }
}

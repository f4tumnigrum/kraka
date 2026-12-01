import { chooseFiles } from "../design-system/appearance/pictures";
import { Store } from "../lib/store";
import { unconnected } from "./unconnected";
import type { EnvironmentClient, Imported, NoteAccess, Platform, Surface } from "./contract";
import {
  type HostState,
  type Language,
  type Os,
  addImages,
  applyPatch,
  clearImages,
  languageState,
  removeImage,
  sameLanguage,
} from "@kraka/interface-core";
import { BrowserWallpapers } from "./wallpapers";

import { browserSettings } from "./settings-storage";

function noteAccess(): NoteAccess {
  if (typeof Notification === "undefined" || !window.isSecureContext) {
    return "unsupported";
  }
  return Notification.permission === "granted" ? "granted" : "denied";
}

function osOf(platform: string): Os {
  const name = platform.toLowerCase();
  if (name.startsWith("mac") || name.startsWith("iphone") || name.startsWith("ipad")) {
    return "mac";
  }
  if (name.startsWith("win")) {
    return "windows";
  }
  return name.includes("linux") ? "linux" : "other";
}

async function environmentFor(language: Language): Promise<EnvironmentClient> {
  if (process.env.NODE_ENV !== "production") {
    const { sampleEnvironment } = await import("../dev/sample");
    return sampleEnvironment({ language });
  }
  return unconnected();
}

export async function webPlatform(): Promise<Platform> {
  const settings = browserSettings();
  const saved = settings.appearance.state;
  const notesBlocked = new Store(false);
  const language = new Store(languageState(settings.language.state.get(), navigator.languages));
  const resolve = (): void => {
    const next = languageState(settings.language.state.get(), navigator.languages);
    if (!sameLanguage(language.get(), next)) {
      language.set(next);
    }
  };
  settings.language.state.subscribe(resolve);
  window.addEventListener("languagechange", resolve);
  const files = await BrowserWallpapers.open();
  await files.load(saved.get().wallpaper.images);
  const environment = await environmentFor(language.get().language);
  saved.subscribe(() => {
    void files.load(saved.get().wallpaper.images);
  });
  const add = async (list: readonly File[]): Promise<Imported> => {
    const batch = await files.store(list, saved.get().wallpaper.images);
    if (batch.images.length > 0) {
      try {
        await settings.appearance.change((current) => addImages(current, batch.images));
      } catch (error) {
        await files.remove(batch.images.map((image) => image.id));
        throw error;
      }
    }
    return { added: batch.images.length, skipped: batch.skipped };
  };
  return {
    kind: "web",
    os: osOf(navigator.platform),
    version: "",
    host: new Store<HostState>("ready"),
    relaunch: () => {
      window.location.reload();
    },
    preferences: saved,
    surface: new Store<Surface>({ material: "none", materials: [], accent: null }),
    language,
    setLanguage: settings.language.set,
    update: (patch) => settings.appearance.change((current) => applyPatch(current, patch)),
    wallpapers: {
      choose: async () => add(await chooseFiles()),
      add,
      remove: async (id) => {
        await settings.appearance.change((current) => removeImage(current, id));
        await files.remove([id]);
      },
      clear: async () => {
        const ids: string[] = [];
        await settings.appearance.change((current) => {
          ids.push(...current.wallpaper.images.map((image) => image.id));
          return clearImages(current);
        });
        await files.remove(ids);
      },
      url: (image, size) => files.urls.url(image.id, size),
      revision: files.urls.revision,
    },
    layout: settings.layout.read(),
    saveLayout: (layout) => {
      try {
        settings.layout.write(layout);
      } catch {
        return;
      }
    },
    keys: settings.keys.state,
    setKeys: settings.keys.set,
    captureKeys: () => undefined,
    behavior: settings.behavior.state,
    setBehavior: settings.behavior.set,
    notify: (note, open) => {
      notesBlocked.set(noteAccess() !== "granted");
      if (noteAccess() !== "granted") {
        return;
      }
      const shown = new Notification(note.title, { body: note.body, silent: true });
      shown.onclick = () => {
        window.focus();
        open();
        shown.close();
      };
    },
    allowNotes: async () => {
      if (noteAccess() === "unsupported") {
        return "unsupported";
      }
      if (Notification.permission === "default") {
        await Notification.requestPermission();
      }
      notesBlocked.set(noteAccess() !== "granted");
      return noteAccess();
    },
    notesBlocked,
    openNoteSettings: null,
    setWorking: () => undefined,
    environment,
    openLink: (url) => {
      window.open(url, "_blank", "noopener,noreferrer");
    },
    copyText: (text) => navigator.clipboard.writeText(text),
    onCommand: () => () => undefined,
  };
}

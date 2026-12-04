import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";
import {
  type Behavior,
  type HostState,
  type Keymap,
  type KrakaBridge,
  type LanguageState,
  type Opening,
  type Preferences,
  type ShellInfo,
  type WallpaperAdded,
  attentionCount,
  bytesOf,
  channel,
  folderPathOf,
  isPictureSize,
  isRecord,
  maxLinkBytes,
  maxPatchBytes,
  noteOf,
  quitChoiceOf,
} from "@kraka/interface-core";

const maxPictureBytes = 52_428_800;
const maxIdLength = 36;
const maxChunkBytes = 1_048_576;

function subscribe(name: string, listener: (value: unknown) => void): () => void {
  const receive = (_event: IpcRendererEvent, value: unknown): void => {
    listener(value);
  };
  ipcRenderer.on(name, receive);
  return () => {
    ipcRenderer.removeListener(name, receive);
  };
}

function refuse(what: string): Promise<never> {
  return Promise.reject(new TypeError(`${what} is not an argument the app accepts`));
}

function shortText(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length <= limit;
}

function small(value: unknown): boolean {
  try {
    return isRecord(value) && JSON.stringify(value).length <= maxPatchBytes;
  } catch {
    return false;
  }
}

const bridge: KrakaBridge = {
  open: () => ipcRenderer.invoke(channel.open) as Promise<Opening>,
  onInfo: (listener) =>
    subscribe(channel.infoChanged, (value) => {
      listener(value as ShellInfo);
    }),
  onHost: (listener) =>
    subscribe(channel.hostChanged, (value) => {
      listener(value as HostState);
    }),
  relaunch: () => {
    ipcRenderer.send(channel.relaunch);
  },
  updateAppearance: (patch) =>
    small(patch)
      ? (ipcRenderer.invoke(channel.updateAppearance, patch) as Promise<Preferences>)
      : refuse("the patch"),
  onAppearance: (listener) =>
    subscribe(channel.appearanceChanged, (value) => {
      listener(value as Preferences);
    }),
  setLanguage: (choice) =>
    shortText(choice, 16)
      ? (ipcRenderer.invoke(channel.setLanguage, choice) as Promise<LanguageState>)
      : refuse("the language"),
  saveLayout: (layout) => {
    if (small(layout)) {
      ipcRenderer.send(channel.saveLayout, layout);
    }
  },
  setKeys: (keys) =>
    small(keys)
      ? (ipcRenderer.invoke(channel.setKeys, keys) as Promise<Keymap>)
      : refuse("the keymap"),
  onKeys: (listener) =>
    subscribe(channel.keysChanged, (value) => {
      listener(value as Keymap);
    }),
  captureKeys: (on) => {
    if (typeof on === "boolean") {
      ipcRenderer.send(channel.captureKeys, on);
    }
  },
  setBehavior: (behavior) =>
    small(behavior)
      ? (ipcRenderer.invoke(channel.setBehavior, behavior) as Promise<Behavior>)
      : refuse("the behavior"),
  onBehavior: (listener) =>
    subscribe(channel.behaviorChanged, (value) => {
      listener(value as Behavior);
    }),
  setQuit: (choice) => {
    const checked = quitChoiceOf(choice);
    return checked === null
      ? refuse("the quit choice")
      : ipcRenderer.invoke(channel.setQuit, checked).then((value: unknown) => {
          const saved = quitChoiceOf(value);
          if (saved === null) {
            throw new TypeError("the app answered with an unknown quit choice");
          }
          return saved;
        });
  },
  onQuit: (listener) =>
    subscribe(channel.quitChanged, (value) => {
      const choice = quitChoiceOf(value);
      if (choice !== null) {
        listener(choice);
      }
    }),
  notify: (note) => {
    const checked = noteOf(note);
    if (checked !== null) {
      ipcRenderer.send(channel.notify, checked);
    }
  },
  onNoteOpened: (listener) =>
    subscribe(channel.noteOpened, (value) => {
      if (typeof value === "number") {
        listener(value);
      }
    }),
  onNoteShown: (listener) =>
    subscribe(channel.noteShown, (value) => {
      if (typeof value === "boolean") {
        listener(value);
      }
    }),
  openNoteSettings: () => {
    ipcRenderer.send(channel.openNoteSettings);
  },
  setWorking: (working) => {
    if (typeof working === "boolean") {
      ipcRenderer.send(channel.working, working);
    }
  },
  addWallpaper: (picture) => {
    if (!isRecord(picture) || !small(picture["image"])) {
      return refuse("the wallpaper");
    }
    const full = bytesOf(picture["full"], maxPictureBytes);
    const thumb = bytesOf(picture["thumb"], maxPictureBytes);
    return full === null || thumb === null
      ? refuse("the wallpaper")
      : (ipcRenderer.invoke(channel.addWallpaper, {
          image: picture["image"],
          full,
          thumb,
        }) as Promise<WallpaperAdded>);
  },
  removeWallpaper: (id) =>
    shortText(id, maxIdLength)
      ? (ipcRenderer.invoke(channel.removeWallpaper, id) as Promise<Preferences>)
      : refuse("the id"),
  clearWallpapers: () => ipcRenderer.invoke(channel.clearWallpapers) as Promise<Preferences>,
  wallpaper: (id, size) =>
    shortText(id, maxIdLength) && isPictureSize(size)
      ? (ipcRenderer.invoke(channel.wallpaper, id, size) as Promise<Uint8Array | null>)
      : refuse("the picture"),
  openLink: (url) => {
    if (shortText(url, maxLinkBytes)) {
      ipcRenderer.send(channel.openLink, url);
    }
  },
  onCommand: (listener) =>
    subscribe(channel.command, (value) => {
      listener(String(value));
    }),
  onZoom: (listener) =>
    subscribe(channel.zoomChanged, (value) => {
      if (typeof value === "number" && Number.isFinite(value)) {
        listener(value);
      }
    }),
  setAttentionCount: (count) => {
    if (attentionCount(count) !== null) {
      ipcRenderer.send(channel.attentionCount, count);
    }
  },
  chooseFolder: async (start) => {
    if (start !== null && folderPathOf(start) === null) {
      return refuse("the folder");
    }
    return folderPathOf(await ipcRenderer.invoke(channel.chooseFolder, start));
  },
  droppedPath: (file) => {
    if (!(file instanceof File)) {
      return null;
    }
    try {
      return folderPathOf(webUtils.getPathForFile(file));
    } catch {
      return null;
    }
  },
  work: Object.freeze({
    request: (message: unknown, bytes?: Uint8Array): Promise<unknown> => {
      if (
        !isRecord(message) ||
        !(
          (typeof message["machine"] === "string" && isRecord(message["work"])) ||
          isRecord(message["machines"])
        )
      ) {
        return refuse("the work request");
      }
      if (bytes === undefined) {
        return ipcRenderer.invoke(channel.workRequest, message);
      }
      return bytes instanceof Uint8Array && bytes.byteLength <= maxChunkBytes
        ? ipcRenderer.invoke(channel.workRequest, message, bytes)
        : refuse("the work bytes");
    },
    onPush: (listener: (message: unknown) => void) => subscribe(channel.workPush, listener),
  }),
};

contextBridge.exposeInMainWorld("kraka", Object.freeze(bridge));

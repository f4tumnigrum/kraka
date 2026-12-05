import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from "electron";
import {
  type AppearancePatch,
  type Behavior,
  type Keymap,
  type LanguageChoice,
  type LanguageState,
  type Layout,
  type NoteRequest,
  type Opening,
  type PictureSize,
  type Preferences,
  type QuitChoice,
  type WallpaperAdded,
  type WallpaperPicture,
  attentionCount,
  bytesOf,
  channel,
  folderPathOf,
  isImageId,
  isLanguageChoice,
  isPictureSize,
  isRecord,
  linkOf,
  maxImageBytes,
  noteOf,
  parseBehavior,
  parseImages,
  parseKeymap,
  parseLayout,
  parsePatch,
  quitChoiceOf,
} from "@kraka/interface-core";
import { isPage } from "./session";

export interface ShellControl {
  readonly isWindow: (contents: WebContents) => boolean;
  readonly open: (sender: WebContents) => Opening;
  readonly relaunch: () => void;
  readonly updateAppearance: (patch: AppearancePatch, sender: WebContents) => Promise<Preferences>;
  readonly setLanguage: (choice: LanguageChoice) => Promise<LanguageState>;
  readonly saveLayout: (layout: Layout) => void;
  readonly setKeys: (keys: Keymap, sender: WebContents) => Promise<Keymap>;
  readonly setBehavior: (behavior: Behavior, sender: WebContents) => Promise<Behavior>;
  readonly setQuit: (choice: QuitChoice, sender: WebContents) => Promise<QuitChoice>;
  readonly notify: (note: NoteRequest, sender: WebContents) => void;
  readonly setWorking: (working: boolean, sender: WebContents) => void;
  readonly openNoteSettings: () => void;
  readonly addWallpaper: (
    picture: WallpaperPicture,
    sender: WebContents,
  ) => Promise<WallpaperAdded>;
  readonly removeWallpaper: (id: string, sender: WebContents) => Promise<Preferences>;
  readonly clearWallpapers: (sender: WebContents) => Promise<Preferences>;
  readonly wallpaper: (id: string, size: PictureSize) => Promise<Uint8Array | null>;
  readonly openLink: (url: string) => void;
  readonly setAttentionCount: (count: number) => void;
  readonly chooseFolder: (sender: WebContents, start: string | null) => Promise<string | null>;
}

function pictureOf(value: unknown): WallpaperPicture | null {
  if (!isRecord(value)) {
    return null;
  }
  const [image] = parseImages([value["image"]]);
  const full = bytesOf(value["full"], maxImageBytes);
  const thumb = bytesOf(value["thumb"], maxImageBytes);
  return image === undefined || full === null || thumb === null ? null : { image, full, thumb };
}

export function registerBridge(control: ShellControl): void {
  const fromWindow = (event: IpcMainEvent | IpcMainInvokeEvent): boolean => {
    const frame = event.senderFrame;
    return (
      frame !== null &&
      frame === event.sender.mainFrame &&
      isPage(frame.url) &&
      control.isWindow(event.sender)
    );
  };
  const ownPage = (event: IpcMainInvokeEvent): void => {
    if (!fromWindow(event)) {
      throw new Error("only the app's own windows may ask");
    }
  };
  ipcMain.handle(channel.open, (event): Opening => {
    ownPage(event);
    return control.open(event.sender);
  });
  ipcMain.handle(channel.updateAppearance, (event, patch: unknown): Promise<Preferences> => {
    ownPage(event);
    return control.updateAppearance(parsePatch(patch), event.sender);
  });
  ipcMain.handle(channel.setLanguage, (event, choice: unknown): Promise<LanguageState> => {
    ownPage(event);
    if (!isLanguageChoice(choice)) {
      throw new Error("not a language");
    }
    return control.setLanguage(choice);
  });
  ipcMain.handle(channel.setKeys, (event, keys: unknown): Promise<Keymap> => {
    ownPage(event);
    if (!isRecord(keys)) {
      throw new Error("not a keymap");
    }
    return control.setKeys(parseKeymap(keys), event.sender);
  });
  ipcMain.on(channel.captureKeys, (event, on: unknown) => {
    if (fromWindow(event) && typeof on === "boolean") {
      event.sender.setIgnoreMenuShortcuts(on);
    }
  });
  ipcMain.handle(channel.setBehavior, (event, behavior: unknown): Promise<Behavior> => {
    ownPage(event);
    if (!isRecord(behavior)) {
      throw new Error("not a behavior");
    }
    return control.setBehavior(parseBehavior(behavior), event.sender);
  });
  ipcMain.handle(channel.setQuit, (event, value: unknown): Promise<QuitChoice> => {
    ownPage(event);
    const choice = quitChoiceOf(value);
    if (choice === null) {
      throw new Error("not a quit choice");
    }
    return control.setQuit(choice, event.sender);
  });
  ipcMain.on(channel.notify, (event, value: unknown) => {
    const note = fromWindow(event) ? noteOf(value) : null;
    if (note !== null) {
      control.notify(note, event.sender);
    }
  });
  ipcMain.on(channel.openNoteSettings, (event) => {
    if (fromWindow(event)) {
      control.openNoteSettings();
    }
  });
  ipcMain.on(channel.working, (event, working: unknown) => {
    if (fromWindow(event) && typeof working === "boolean") {
      control.setWorking(working, event.sender);
    }
  });
  ipcMain.handle(channel.addWallpaper, (event, value: unknown): Promise<WallpaperAdded> => {
    ownPage(event);
    const picture = pictureOf(value);
    if (picture === null) {
      throw new Error("not a wallpaper");
    }
    return control.addWallpaper(picture, event.sender);
  });
  ipcMain.handle(channel.removeWallpaper, (event, id: unknown): Promise<Preferences> => {
    ownPage(event);
    if (!isImageId(id)) {
      throw new Error("not a wallpaper id");
    }
    return control.removeWallpaper(id, event.sender);
  });
  ipcMain.handle(channel.chooseFolder, async (event, start: unknown): Promise<string | null> => {
    ownPage(event);
    const from = start === null || start === undefined ? null : folderPathOf(start);
    if (from === null && start !== null && start !== undefined) {
      throw new Error("not a folder path");
    }
    return folderPathOf(await control.chooseFolder(event.sender, from));
  });
  ipcMain.handle(channel.clearWallpapers, (event): Promise<Preferences> => {
    ownPage(event);
    return control.clearWallpapers(event.sender);
  });
  ipcMain.handle(
    channel.wallpaper,
    (event, id: unknown, size: unknown): Promise<Uint8Array | null> => {
      ownPage(event);
      if (!isImageId(id) || !isPictureSize(size)) {
        throw new Error("not a wallpaper picture");
      }
      return control.wallpaper(id, size);
    },
  );
  ipcMain.on(channel.saveLayout, (event, layout: unknown) => {
    if (fromWindow(event) && isRecord(layout)) {
      control.saveLayout(parseLayout(layout));
    }
  });
  ipcMain.on(channel.openLink, (event, url: unknown) => {
    const target = fromWindow(event) ? linkOf(url) : null;
    if (target !== null) {
      control.openLink(target);
    }
  });
  ipcMain.on(channel.relaunch, (event) => {
    if (fromWindow(event)) {
      control.relaunch();
    }
  });
  ipcMain.on(channel.attentionCount, (event, count: unknown) => {
    const value = fromWindow(event) ? attentionCount(count) : null;
    if (value !== null) {
      control.setAttentionCount(value);
    }
  });
}

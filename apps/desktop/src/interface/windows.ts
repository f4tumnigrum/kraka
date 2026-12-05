import { BrowserWindow, screen, type WebContents } from "electron";
import { randomBytes } from "node:crypto";
import { log } from "./log";
import { entry, isPage } from "./session";
import { channel } from "@kraka/interface-core";
import type { Look } from "./surface";
import { applyLook, createWindow, fitOverlay } from "./window";
import { placed, routeOf, type WindowRecord, type WindowsFile } from "./windows-file";

const crashWindow = 60_000;
const crashLimit = 3;

function newId(): string {
  return `w_${randomBytes(8).toString("hex")}`;
}

function routeIn(address: string): string | null {
  const url = URL.parse(address);
  return url !== null && isPage(address)
    ? routeOf(`${url.pathname}${url.search}${url.hash}`)
    : null;
}

function navigate(window: BrowserWindow, route: string): void {
  const contents = window.webContents;
  const run = (): void => {
    if (!contents.isDestroyed() && isPage(contents.getURL())) {
      void contents
        .executeJavaScript(
          `history.pushState(null, "", ${JSON.stringify(route)}); dispatchEvent(new PopStateEvent("popstate"));`,
        )
        .catch(() => undefined);
    }
  };
  if (contents.isLoading()) {
    contents.once("did-finish-load", run);
  } else {
    run();
  }
}

export class Windows {
  readonly #file: WindowsFile;
  readonly #ids = new Map<WebContents, string>();
  #look: Look;
  #quitting = false;

  constructor(file: WindowsFile, look: Look) {
    this.#file = file;
    this.#look = look;
  }

  restore(): void {
    const records = this.#file.records;
    if (records.length === 0) {
      this.#open(null);
      return;
    }
    for (const record of records) {
      this.#open(record);
    }
  }

  reopen(): void {
    this.#open(this.#file.records.at(-1) ?? null);
  }

  show(route: string | null): void {
    const window = BrowserWindow.getAllWindows().find((each) => this.#ids.has(each.webContents));
    if (window === undefined) {
      this.#open(this.#file.records.at(-1) ?? null, route);
      return;
    }
    if (window.isMinimized()) {
      window.restore();
    }
    window.show();
    window.focus();
    if (route !== null) {
      navigate(window, route);
    }
  }

  focus(): void {
    const [window] = BrowserWindow.getAllWindows();
    if (window === undefined) {
      this.reopen();
      return;
    }
    if (window.isMinimized()) {
      window.restore();
    }
    window.show();
    window.focus();
  }

  has(contents: WebContents): boolean {
    return this.#ids.has(contents);
  }

  route(contents: WebContents): string {
    const id = this.#ids.get(contents);
    return this.#file.records.find((record) => record.window_id === id)?.route ?? "/";
  }

  send(channel: string, value: unknown, except?: WebContents): void {
    for (const contents of this.#ids.keys()) {
      if (contents !== except) {
        contents.send(channel, value);
      }
    }
  }

  setLook(look: Look): void {
    const previous = this.#look;
    this.#look = look;
    for (const window of BrowserWindow.getAllWindows()) {
      applyLook(window, look, previous);
    }
  }

  zoom(window: BrowserWindow, change: number | null): void {
    const contents = window.webContents;
    contents.setZoomLevel(change === null ? 0 : contents.getZoomLevel() + change);
    fitOverlay(window, this.#look);
    contents.send(channel.zoomChanged, Math.round(contents.getZoomFactor() * 100));
  }

  quit(): Promise<void> {
    this.#quitting = true;
    return this.#file.flush();
  }

  #open(record: WindowRecord | null, route: string | null = null): void {
    const id = record?.window_id ?? newId();
    const bounds =
      record === null ? null : placed(record, screen.getAllDisplays(), screen.getPrimaryDisplay());
    const window = createWindow(bounds, record?.maximized === true, this.#look);
    const contents = window.webContents;
    this.#ids.set(contents, id);
    const remember = (): void => {
      if (window.isDestroyed()) {
        return;
      }
      const normal = window.getNormalBounds();
      const next: WindowRecord = {
        window_id: id,
        route: this.route(contents),
        bounds: normal,
        maximized: window.isMaximized(),
        display_id: screen.getDisplayMatching(normal).id,
      };
      this.#file.update((records) => [...records.filter((known) => known.window_id !== id), next]);
    };
    remember();
    if (route !== null) {
      this.#file.update((records) =>
        records.map((known) => (known.window_id === id ? { ...known, route } : known)),
      );
    }
    for (const event of ["move", "resize", "maximize", "unmaximize"] as const) {
      window.on(event as "move", remember);
    }
    contents.on("did-navigate-in-page", (_event, address, isMainFrame) => {
      const route = isMainFrame ? routeIn(address) : null;
      if (route !== null) {
        this.#file.update((records) =>
          records.map((known) => (known.window_id === id ? { ...known, route } : known)),
        );
      }
    });
    const crashes: number[] = [];
    contents.on("render-process-gone", (_event, details) => {
      const now = Date.now();
      crashes.push(now);
      const recent = crashes.filter((at) => now - at < crashWindow);
      log(
        "error",
        `a window's renderer is gone (${details.reason}), ${String(recent.length)} in the last minute`,
      );
      if (recent.length < crashLimit && !window.isDestroyed()) {
        void window.loadURL(entry);
      }
    });
    window.on("closed", () => {
      this.#ids.delete(contents);
      const leaving = this.#quitting || (process.platform !== "darwin" && this.#ids.size === 0);
      if (!leaving) {
        this.#file.update((records) => records.filter((known) => known.window_id !== id));
      }
    });
  }
}

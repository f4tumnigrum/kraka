import {
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  type TitleBarOverlay,
} from "electron";
import {
  type Material,
  isMacMaterial,
  titleBarHeight,
  titleBarLift,
  windowSize,
} from "@kraka/interface-core";
import { windowBackgroundColor } from "./look";
import { entry } from "./session";
import type { Look } from "./surface";
import { appWebPreferences } from "./window-options";
import type { Bounds } from "./windows-file";

function overlay(look: Look, zoom: number): TitleBarOverlay {
  if (process.platform === "darwin") {
    return { height: titleBarHeight + titleBarLift };
  }
  return {
    height: Math.round(titleBarHeight * zoom),
    color: "#00000000",
    symbolColor: look.window.symbols,
  };
}

function windowsMaterial(material: Material): "mica" | "acrylic" | "tabbed" | "none" {
  return material === "mica" || material === "acrylic" || material === "tabbed" ? material : "none";
}

function materialOptions(material: Material): BrowserWindowConstructorOptions {
  if (process.platform === "darwin") {
    return isMacMaterial(material)
      ? { vibrancy: material, visualEffectState: "active" }
      : { visualEffectState: "active" };
  }
  if (process.platform === "win32") {
    return { backgroundMaterial: windowsMaterial(material) };
  }
  return {};
}

export function createWindow(bounds: Bounds | null, maximized: boolean, look: Look): BrowserWindow {
  const window = new BrowserWindow({
    ...(bounds ?? { width: windowSize.width, height: windowSize.height }),
    minWidth: windowSize.minWidth,
    minHeight: windowSize.minHeight,
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: "hidden",
    titleBarOverlay: overlay(look, 1),
    backgroundColor: windowBackgroundColor(look.material, look.window.background),
    ...materialOptions(look.material),
    webPreferences: appWebPreferences,
  });
  window.once("ready-to-show", () => {
    if (maximized) {
      window.maximize();
    }
    if (APP_BUILD === "test") {
      window.showInactive();
    } else {
      window.show();
    }
  });
  void window.loadURL(entry);
  return window;
}

export function fitOverlay(window: BrowserWindow, look: Look): void {
  if (process.platform !== "darwin") {
    window.setTitleBarOverlay(overlay(look, window.webContents.getZoomFactor()));
  }
}

export function applyLook(window: BrowserWindow, look: Look, previous: Look): void {
  if (look.material !== previous.material) {
    if (process.platform === "darwin") {
      window.setVibrancy(isMacMaterial(look.material) ? look.material : null, {
        animationDuration: 150,
      });
    }
    if (process.platform === "win32") {
      window.setBackgroundMaterial(windowsMaterial(look.material));
    }
  }
  window.setBackgroundColor(windowBackgroundColor(look.material, look.window.background));
  fitOverlay(window, look);
}

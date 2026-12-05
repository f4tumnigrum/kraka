import { app, type WebPreferences } from "electron";
import path from "node:path";
import { appPartition } from "./session";

export const appWebPreferences: Readonly<WebPreferences> = Object.freeze({
  preload: path.join(app.getAppPath(), "interface-preload.cjs"),
  partition: appPartition,
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  experimentalFeatures: false,
  webviewTag: false,
  plugins: false,
  navigateOnDragDrop: false,
  spellcheck: process.platform === "darwin",
  devTools: APP_BUILD !== "release",
  safeDialogs: true,
  enableWebSQL: false,
});

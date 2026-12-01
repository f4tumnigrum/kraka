import { brand } from "./brand";

const prefix = `${brand.id}:`;

export const channel = {
  open: `${prefix}open`,
  infoChanged: `${prefix}info-changed`,
  hostChanged: `${prefix}host-changed`,
  relaunch: `${prefix}relaunch`,
  updateAppearance: `${prefix}update-appearance`,
  appearanceChanged: `${prefix}appearance-changed`,
  setLanguage: `${prefix}set-language`,
  saveLayout: `${prefix}save-layout`,
  setKeys: `${prefix}set-keys`,
  keysChanged: `${prefix}keys-changed`,
  captureKeys: `${prefix}capture-keys`,
  setBehavior: `${prefix}set-behavior`,
  behaviorChanged: `${prefix}behavior-changed`,
  notify: `${prefix}notify`,
  noteOpened: `${prefix}note-opened`,
  noteShown: `${prefix}note-shown`,
  openNoteSettings: `${prefix}open-note-settings`,
  working: `${prefix}working`,
  addWallpaper: `${prefix}add-wallpaper`,
  removeWallpaper: `${prefix}remove-wallpaper`,
  clearWallpapers: `${prefix}clear-wallpapers`,
  wallpaper: `${prefix}wallpaper`,
  openLink: `${prefix}open-link`,
  command: `${prefix}command`,
  zoomChanged: `${prefix}zoom-changed`,
  attentionCount: `${prefix}attention-count`,
} as const;

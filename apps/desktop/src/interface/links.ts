import { shell } from "electron";

export function openLink(url: string): void {
  void shell.openExternal(url);
}

const noteSettings: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "x-apple.systempreferences:com.apple.Notifications-Settings.extension",
  win32: "ms-settings:notifications",
};

export function openNoteSettings(): void {
  const page = noteSettings[process.platform];
  if (page !== undefined) {
    void shell.openExternal(page);
  }
}

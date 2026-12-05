import { shell } from "electron";
import { noteSettingsPage } from "./platform-plan";

export function openLink(url: string): void {
  void shell.openExternal(url);
}

export function openNoteSettings(): void {
  const page = noteSettingsPage(process.platform);
  if (page !== null) {
    void shell.openExternal(page);
  }
}

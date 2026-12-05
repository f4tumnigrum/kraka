import { brand } from "@kraka/interface-core";

export interface TrayLook {
  readonly template: boolean;
  readonly level: number;
  readonly clickOpens: boolean;
}

const windowsDetail = `${brand.name} for Windows cannot register this app with the ${brand.name} service on its own yet, so it cannot connect. Use ${brand.name} in a browser instead: run "${brand.id} start --print-pairing" in a terminal and open the pairing address it prints.`;

export function unregistrableDetail(platform: NodeJS.Platform): string | null {
  return platform === "win32" ? windowsDetail : null;
}

export function trayLook(platform: NodeJS.Platform): TrayLook {
  if (platform === "darwin") return { template: true, level: 0, clickOpens: false };
  return { template: false, level: 255, clickOpens: platform === "win32" };
}

export function appUserModelId(platform: NodeJS.Platform): string | null {
  return platform === "win32" ? `com.${brand.id}.desktop` : null;
}

export function focusesOnNoteClick(platform: NodeJS.Platform): boolean {
  return platform === "darwin";
}

export function noteSettingsPage(platform: NodeJS.Platform): string | null {
  if (platform === "darwin")
    return "x-apple.systempreferences:com.apple.Notifications-Settings.extension";
  return platform === "win32" ? "ms-settings:notifications" : null;
}

export function permissionsChecked(platform: NodeJS.Platform): boolean {
  return platform !== "win32";
}

export const deviceSystems = [
  "mac",
  "windows",
  "linux",
  "iphone",
  "ipad",
  "ios",
  "android",
  "chromeos",
  "other",
] as const;

export type DeviceSystem = (typeof deviceSystems)[number];

export const deviceApps = [
  "safari",
  "chrome",
  "edge",
  "firefox",
  "desktop",
  "terminal",
  "other",
] as const;

export type DeviceApp = (typeof deviceApps)[number];

export interface DevicePlatform {
  readonly system: DeviceSystem;
  readonly app: DeviceApp;
}

export interface BrowserFacts {
  readonly userAgent: string;
  readonly platform: string;
  readonly touchPoints: number;
}

function systemOf(facts: BrowserFacts): DeviceSystem {
  const agent = facts.userAgent;
  if (/iPhone|iPod/.test(agent)) return "iphone";
  if (/iPad/.test(agent)) return "ipad";
  if (/Macintosh|Mac OS X/.test(agent)) return facts.touchPoints > 1 ? "ipad" : "mac";
  if (/Android/.test(agent)) return "android";
  if (/CrOS/.test(agent)) return "chromeos";
  if (/Windows/.test(agent)) return "windows";
  if (/Linux|X11/.test(agent)) return "linux";
  const hint = facts.platform.toLowerCase();
  if (hint.startsWith("mac")) return "mac";
  if (hint.startsWith("win")) return "windows";
  return hint.includes("linux") ? "linux" : "other";
}

function appOf(agent: string): DeviceApp {
  if (/Electron\//.test(agent)) return "desktop";
  if (/Edg(e|A|iOS)?\//.test(agent)) return "edge";
  if (/Firefox\/|FxiOS\//.test(agent)) return "firefox";
  if (/Chrome\/|CriOS\/|Chromium\//.test(agent)) return "chrome";
  if (/Safari\//.test(agent) || /AppleWebKit\//.test(agent)) return "safari";
  return "other";
}

export function platformOf(facts: BrowserFacts): DevicePlatform {
  return { system: systemOf(facts), app: appOf(facts.userAgent) };
}

const systemNames: Readonly<Record<DeviceSystem, string | null>> = {
  mac: "Mac",
  windows: "Windows",
  linux: "Linux",
  iphone: "iPhone",
  ipad: "iPad",
  ios: "iOS",
  android: "Android",
  chromeos: "ChromeOS",
  other: null,
};

const appNames: Readonly<Record<DeviceApp, string | null>> = {
  safari: "Safari",
  chrome: "Chrome",
  edge: "Edge",
  firefox: "Firefox",
  desktop: null,
  terminal: null,
  other: null,
};

export interface DeviceNameParts {
  readonly app: string | null;
  readonly system: string | null;
}

export function deviceNameParts(platform: DevicePlatform): DeviceNameParts {
  return { app: appNames[platform.app], system: systemNames[platform.system] };
}

export const maxDeviceName = 60;

export function cleanDeviceName(name: string): string | null {
  const clean = name.replace(/\s+/g, " ").trim();
  return clean === "" || clean.length > maxDeviceName ? null : clean;
}

export interface EnvironmentKey {
  readonly id: string;
  readonly publicKey: string;
  readonly keyVersion: number;
}

export function inviteLink(
  origin: string,
  identity: EnvironmentKey,
  inviteId: string,
  projectId: string | null,
): string {
  const params = new URLSearchParams();
  params.set("environmentId", identity.id);
  params.set("publicKey", identity.publicKey);
  params.set("keyVersion", String(identity.keyVersion));
  if (projectId !== null) params.set("projectId", projectId);
  params.set("inviteId", inviteId);
  return `${origin.replace(/\/+$/, "")}/#${params.toString()}`;
}

export type ReachKind = "tailnet" | "loopback" | "network";

export interface InviteOrigin {
  readonly origin: string;
  readonly kind: ReachKind;
}

export function inviteOrigin(
  page: string,
  tailnet: string | null,
  published: readonly InviteOrigin[] = [],
): InviteOrigin {
  if (tailnet !== null) return { origin: tailnet, kind: "tailnet" };
  const network = published.find((known) => known.kind === "network");
  if (network !== undefined) return network;
  return { origin: page, kind: loopbackOrigin(page) ? "loopback" : "network" };
}

export function loopbackOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname;
    return host === "localhost" || host === "[::1]" || host === "::1" || host.startsWith("127.");
  } catch {
    return false;
  }
}

export type Countdown =
  | { readonly unit: "minutes" | "seconds"; readonly value: number }
  | { readonly unit: "expired" };

export function countdown(now: number, until: number): Countdown {
  const left = until - now;
  if (left <= 0) return { unit: "expired" };
  if (left < 60_000) return { unit: "seconds", value: Math.ceil(left / 1000) };
  return { unit: "minutes", value: Math.ceil(left / 60_000) };
}

export const renewalWindowMs = 7 * 24 * 60 * 60 * 1000;

export function renewalDue(
  now: number,
  expiresAt: number | null,
  window = renewalWindowMs,
): boolean {
  return expiresAt !== null && expiresAt - now <= window;
}

export function shortIdentity(value: string, keep = 6): string {
  return value.length <= keep * 2 + 1 ? value : `${value.slice(0, keep)}…${value.slice(-keep)}`;
}

export function groupedCode(code: string): string {
  const digits = code.replace(/\s+/g, "");
  return digits.length === 6 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
}

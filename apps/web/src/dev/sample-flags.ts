import type { PairingTrouble } from "../platform/contract";

export type SampleExecutors = "mixed" | "none" | "ready";

export type SampleDevices = "quiet" | "invite" | "applicant" | "applicants" | "arriving";

export type SampleReach =
  | "off"
  | "on"
  | "starting"
  | "install"
  | "signIn"
  | "certificates"
  | "unavailable";

export type SamplePairing =
  | "identify"
  | "request"
  | "approve"
  | "waiting"
  | "starting"
  | "startFailed"
  | PairingTrouble;

export type SampleRemote = "online" | "offline" | "outdated";

export interface SampleFlags {
  readonly machines: "one" | "two";
  readonly remote: SampleRemote;
  readonly source: "browser" | "desktop";
  readonly executors: SampleExecutors;
  readonly projects: boolean;
  readonly owner: boolean;
  readonly devices: SampleDevices;
  readonly reach: SampleReach;
  readonly signIn: "browser" | "deviceCode";
  readonly pairing: SamplePairing | null;
  readonly context: { readonly share: number; readonly about: boolean } | null;
  readonly folders: boolean;
}

export const defaultFlags: SampleFlags = {
  machines: "two",
  remote: "online",
  source: "browser",
  executors: "mixed",
  projects: true,
  owner: true,
  devices: "quiet",
  reach: "off",
  signIn: "deviceCode",
  pairing: null,
  context: null,
  folders: true,
};

function pickOf<T extends string>(value: string | null, known: readonly T[], fallback: T): T {
  return known.find((option) => option === value) ?? fallback;
}

export function sampleFlags(search: string, limited: boolean): SampleFlags {
  const query = new URLSearchParams(search);
  const context = /^(\d{1,3})(a?)$/.exec(query.get("context") ?? "");
  const pairing = pickOf<SamplePairing | "none">(
    query.get("pairing"),
    [
      "identify",
      "request",
      "approve",
      "waiting",
      "starting",
      "startFailed",
      "offline",
      "reconnecting",
      "outdated",
      "identityChanged",
      "expired",
      "declined",
      "revoked",
      "keyExpired",
      "unknownDevice",
      "other",
    ],
    "none",
  );
  return {
    machines: query.get("machines") === "one" ? "one" : "two",
    remote: pickOf(query.get("remote"), ["online", "offline", "outdated"], defaultFlags.remote),
    source: query.get("source") === "desktop" ? "desktop" : "browser",
    executors: pickOf(query.get("executors"), ["mixed", "none", "ready"], defaultFlags.executors),
    projects: query.get("projects") !== "none",
    owner: !limited && query.get("owner") !== "no",
    devices: pickOf(
      query.get("devices"),
      ["quiet", "invite", "applicant", "applicants", "arriving"],
      defaultFlags.devices,
    ),
    reach: pickOf(
      query.get("reach"),
      ["off", "on", "starting", "install", "signIn", "certificates", "unavailable"],
      defaultFlags.reach,
    ),
    signIn: query.get("signin") === "browser" ? "browser" : "deviceCode",
    pairing: pairing === "none" ? null : pairing,
    context:
      context === null
        ? null
        : { share: Math.min(100, Number(context[1])) / 100, about: context[2] === "a" },
    folders: query.get("folders") !== "none",
  };
}

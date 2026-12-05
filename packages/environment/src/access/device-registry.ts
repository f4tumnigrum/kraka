import type { Database } from "bun:sqlite";
import { createPublicKey, verify } from "node:crypto";
import * as v from "valibot";
import {
  DEVICE_LIMITS,
  DeviceBrowserSchema,
  DeviceLabelSchema,
  DevicePlatformSchema,
  LifecycleSettingsSchema,
  LinkedOriginSchema,
  ReachOriginSchema,
  sanitizeDeviceLabel,
  type DeviceBrowser,
  type DeviceId,
  type DevicePlatform,
  type PairingRequestId,
} from "@kraka/protocol";

export const deviceRegistryTables = `CREATE TABLE IF NOT EXISTS device_facts(device TEXT PRIMARY KEY,label TEXT NOT NULL,platform TEXT NOT NULL,browser TEXT NOT NULL,created_at INTEGER NOT NULL,seen_at INTEGER,paired_through TEXT);
      CREATE TABLE IF NOT EXISTS application_facts(request TEXT PRIMARY KEY,label TEXT NOT NULL,platform TEXT NOT NULL,browser TEXT NOT NULL,applied_at INTEGER NOT NULL,origin TEXT);
      CREATE TABLE IF NOT EXISTS device_keys(key TEXT PRIMARY KEY,device TEXT NOT NULL,key_data TEXT NOT NULL,state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS pairing_grants(grant_id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS host_settings(singleton INTEGER PRIMARY KEY CHECK(singleton=1),body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS application_page_origins(request TEXT PRIMARY KEY,origin TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS device_page_origins(device TEXT PRIMARY KEY,origin TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS device_page_origins_origin ON device_page_origins(origin);`;

export type DeviceFamily = { platform: DevicePlatform; browser: DeviceBrowser };

export function deviceFamily(userAgent: string | undefined): DeviceFamily {
  const ua = (userAgent ?? "").slice(0, 512);
  const platform: DevicePlatform = /iPhone|iPad|iPod/.test(ua)
    ? "ios"
    : /Android/.test(ua)
      ? "android"
      : /CrOS/.test(ua)
        ? "chromeos"
        : /Macintosh|Mac OS X/.test(ua)
          ? "macos"
          : /Windows/.test(ua)
            ? "windows"
            : /Linux|X11/.test(ua)
              ? "linux"
              : "unknown";
  const browser: DeviceBrowser = /Electron\//.test(ua)
    ? "desktopApp"
    : /Edg(?:e|A|iOS)?\//.test(ua)
      ? "edge"
      : /Firefox\/|FxiOS\//.test(ua)
        ? "firefox"
        : /Chrome\/|CriOS\/|Chromium\//.test(ua)
          ? "chrome"
          : /Safari\//.test(ua)
            ? "safari"
            : /^Bun\//.test(ua)
              ? "commandLine"
              : "unknown";
  return { platform, browser };
}

export function hostFamily(platform: NodeJS.Platform = process.platform): DeviceFamily {
  return {
    platform: platform === "darwin" ? "macos" : platform === "win32" ? "windows" : "linux",
    browser: "unknown",
  };
}

const platformNames: Readonly<Record<DevicePlatform, string>> = {
  macos: "Mac",
  windows: "Windows PC",
  linux: "Linux computer",
  ios: "iPhone or iPad",
  android: "Android device",
  chromeos: "Chromebook",
  unknown: "Device",
};
const browserNames: Readonly<Record<DeviceBrowser, string | null>> = {
  safari: "Safari",
  chrome: "Chrome",
  firefox: "Firefox",
  edge: "Edge",
  desktopApp: "Kraka desktop",
  commandLine: "Command line",
  unknown: null,
};

export function defaultDeviceLabel(family: DeviceFamily) {
  const browser = browserNames[family.browser];
  return v.parse(
    DeviceLabelSchema,
    browser ? `${browser} on ${platformNames[family.platform]}` : platformNames[family.platform],
  );
}

export type DeviceFacts = DeviceFamily & {
  label: string;
  createdAt: number;
  seenAt: number | null;
  pairedThrough: string | null;
};
type FactRow = {
  label: string;
  platform: string;
  browser: string;
  created_at: number;
  seen_at: number | null;
  paired_through: string | null;
};

export function readFacts(db: Database, device: DeviceId): DeviceFacts | null {
  const row = db
    .query<FactRow, [string]>(
      "SELECT label,platform,browser,created_at,seen_at,paired_through FROM device_facts WHERE device=?",
    )
    .get(device);
  return row
    ? {
        label: v.parse(DeviceLabelSchema, row.label),
        platform: v.parse(DevicePlatformSchema, row.platform),
        browser: v.parse(DeviceBrowserSchema, row.browser),
        createdAt: row.created_at,
        seenAt: row.seen_at,
        pairedThrough: row.paired_through,
      }
    : null;
}

export function writeFacts(
  db: Database,
  device: DeviceId,
  facts: DeviceFamily & { label: string; createdAt: number; pairedThrough: string | null },
) {
  db.run("INSERT OR IGNORE INTO device_facts VALUES(?,?,?,?,?,NULL,?)", [
    device,
    facts.label,
    facts.platform,
    facts.browser,
    facts.createdAt,
    facts.pairedThrough,
  ]);
}

export type ApplicantSeen = {
  userAgent?: string | undefined;
  origin: string | null;
  pageOrigin?: string | null;
};

export function applicationPageOrigin(db: Database, request: PairingRequestId) {
  const row = db
    .query<{ origin: string }, [string]>(
      "SELECT origin FROM application_page_origins WHERE request=?",
    )
    .get(request);
  return row ? v.parse(LinkedOriginSchema, row.origin) : null;
}

export function devicePageOrigin(db: Database, device: DeviceId) {
  const row = db
    .query<{ origin: string }, [string]>("SELECT origin FROM device_page_origins WHERE device=?")
    .get(device);
  return row ? v.parse(LinkedOriginSchema, row.origin) : null;
}

export function recordApplication(
  db: Database,
  request: PairingRequestId,
  proposed: string | undefined,
  seen: ApplicantSeen,
  now: number,
) {
  const family = deviceFamily(seen.userAgent);
  const label =
    (proposed === undefined ? null : sanitizeDeviceLabel(proposed)) ?? defaultDeviceLabel(family);
  const origin =
    seen.origin && v.is(ReachOriginSchema.entries.origin, seen.origin) ? seen.origin : null;
  db.run("INSERT OR IGNORE INTO application_facts VALUES(?,?,?,?,?,?)", [
    request,
    label,
    family.platform,
    family.browser,
    now,
    origin,
  ]);
  if (seen.pageOrigin)
    db.run("INSERT OR IGNORE INTO application_page_origins VALUES(?,?)", [
      request,
      v.parse(LinkedOriginSchema, seen.pageOrigin),
    ]);
}

export function applicationFacts(db: Database, request: PairingRequestId) {
  const row = db
    .query<
      {
        label: string;
        platform: string;
        browser: string;
        applied_at: number;
        origin: string | null;
      },
      [string]
    >("SELECT label,platform,browser,applied_at,origin FROM application_facts WHERE request=?")
    .get(request);
  return row
    ? {
        label: v.parse(DeviceLabelSchema, row.label),
        platform: v.parse(DevicePlatformSchema, row.platform),
        browser: v.parse(DeviceBrowserSchema, row.browser),
        appliedAt: row.applied_at,
        origin: row.origin,
      }
    : null;
}

export function markSeen(db: Database, device: DeviceId, now: number) {
  return (
    db.run("UPDATE device_facts SET seen_at=? WHERE device=? AND (seen_at IS NULL OR seen_at<=?)", [
      now,
      device,
      now - DEVICE_LIMITS.seenEveryMs,
    ]).changes > 0
  );
}

export function verifyKeyProof(publicKey: string, text: string, signature: string) {
  try {
    const point = Buffer.from(publicKey, "base64url");
    if (point.length !== 65 || point[0] !== 4) return false;
    const key = createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: point.subarray(1, 33).toString("base64url"),
        y: point.subarray(33).toString("base64url"),
      },
      format: "jwk",
    });
    return verify(
      "sha256",
      Buffer.from(text),
      { key, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    );
  } catch {
    return false;
  }
}

const ServedSchema = v.strictObject({
  dnsName: v.pipe(v.string(), v.maxLength(253)),
  port: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(65535)),
  target: v.pipe(v.string(), v.regex(/^http:\/\/127\.0\.0\.1:\d{1,5}$/)),
});
const HostSettingsSchema = v.strictObject({
  tailscaleReach: v.boolean(),
  idleExitMinutes: LifecycleSettingsSchema.entries.idleExitMinutes,
  served: v.nullable(ServedSchema),
  retiredOrigins: v.pipe(v.array(ReachOriginSchema.entries.origin), v.maxLength(16)),
});
export type HostSettings = v.InferOutput<typeof HostSettingsSchema>;
const standardSettings: HostSettings = {
  tailscaleReach: false,
  idleExitMinutes: DEVICE_LIMITS.idleExitMinutes.standard,
  served: null,
  retiredOrigins: [],
};

export function readHostSettings(db: Database): HostSettings {
  const row = db.query<{ body: string }, []>("SELECT body FROM host_settings").get();
  if (!row) return standardSettings;
  const parsed = v.safeParse(HostSettingsSchema, JSON.parse(row.body));
  return parsed.success ? parsed.output : standardSettings;
}

export function writeHostSettings(db: Database, change: Partial<HostSettings>): HostSettings {
  return db
    .transaction(() => {
      const next = v.parse(HostSettingsSchema, { ...readHostSettings(db), ...change });
      db.run("INSERT OR REPLACE INTO host_settings VALUES(1,?)", [JSON.stringify(next)]);
      return next;
    })
    .immediate();
}

import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { closeSync, constants, lstatSync, mkdirSync, openSync } from "node:fs";
import * as v from "valibot";
import {
  base64url,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  DeviceRegistrationSchema,
  EnvironmentIdSchema,
  type DeviceId,
  type DeviceKeyId,
  type EnvironmentId,
  type RegisteredDevice,
} from "@kraka/protocol";
import { signP256, verifyP256 } from "@kraka/protocol/web-crypto";
import { sameEnvironmentIdentity } from "@kraka/client-runtime";

export class DeviceKeyMissing extends Error {
  override readonly name = "DeviceKeyMissing";
}

export interface DeviceKey {
  readonly registration: RegisteredDevice;
  readonly sign: (text: string) => Promise<string>;
}

function openPrivate(directory: string) {
  const file = join(directory, "device.sqlite");
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(file);
  } catch {
    throw new DeviceKeyMissing("Desktop credential file missing");
  }
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    (process.platform !== "win32" &&
      (stat.uid !== process.geteuid?.() || (stat.mode & 0o077) !== 0))
  )
    throw Error("Expected private desktop credential file");
  return new DatabaseSync(file, { readOnly: true });
}

export function registeredEnvironments(directory: string): EnvironmentId[] {
  const db = openPrivate(directory);
  try {
    return db
      .prepare("SELECT env FROM registrations ORDER BY env")
      .all()
      .flatMap((row) => {
        const parsed = v.safeParse(EnvironmentIdSchema, row.env);
        return parsed.success ? [parsed.output] : [];
      });
  } finally {
    db.close();
  }
}

const schema =
  "CREATE TABLE IF NOT EXISTS local_device(id INTEGER PRIMARY KEY CHECK(id=1),device TEXT,key_id TEXT,public TEXT,secret TEXT);CREATE TABLE IF NOT EXISTS registrations(env TEXT PRIMARY KEY,body TEXT NOT NULL);CREATE TABLE IF NOT EXISTS commands(id TEXT PRIMARY KEY,intent TEXT NOT NULL)";

export interface LocalDeviceKey {
  readonly deviceId: DeviceId;
  readonly keyId: DeviceKeyId;
  readonly publicKey: string;
  readonly sign: (text: string) => Promise<string>;
}

function privateDirectory(directory: string) {
  if (process.platform === "win32") throw Error("Desktop credential directory unavailable");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || stat.uid !== process.geteuid?.() || (stat.mode & 0o077) !== 0)
    throw Error("Expected private desktop credential directory");
}

function openWritable(directory: string) {
  privateDirectory(directory);
  const file = join(directory, "device.sqlite");
  closeSync(openSync(file, constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW, 0o600));
  openPrivate(directory).close();
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout=5000");
  db.exec(schema);
  return db;
}

async function signer(secret: string, publicKey: string) {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    Buffer.from(secret, "base64url"),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const nonce = crypto.randomUUID();
  if (!(await verifyP256(publicKey, nonce, await signP256(key, nonce))))
    throw Error("Desktop key mismatch");
  return (text: string) => signP256(key, text);
}

export async function ensureDeviceKey(directory: string): Promise<LocalDeviceKey> {
  const db = openWritable(directory);
  try {
    const select = () =>
      db.prepare("SELECT device,key_id,public,secret FROM local_device WHERE id=1").get();
    if (!select()) {
      const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
        "sign",
        "verify",
      ]);
      const pub = base64url(new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)));
      const secret = Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)).toString(
        "base64url",
      );
      db.prepare("INSERT OR IGNORE INTO local_device VALUES(1,?,?,?,?)").run(
        crypto.randomUUID(),
        crypto.randomUUID(),
        pub,
        secret,
      );
    }
    const row = select();
    if (
      typeof row?.device !== "string" ||
      typeof row.key_id !== "string" ||
      typeof row.public !== "string" ||
      typeof row.secret !== "string"
    )
      throw Error("Desktop device key unavailable");
    return {
      deviceId: v.parse(DeviceIdSchema, row.device),
      keyId: v.parse(DeviceKeyIdSchema, row.key_id),
      publicKey: row.public,
      sign: await signer(row.secret, row.public),
    };
  } finally {
    db.close();
  }
}

export function saveRegistration(
  directory: string,
  device: Omit<LocalDeviceKey, "sign">,
  input: unknown,
): RegisteredDevice {
  const r = v.parse(DeviceRegistrationSchema, input);
  if (
    r.kind !== "registered" ||
    r.deviceId !== device.deviceId ||
    r.keyId !== device.keyId ||
    r.publicKey !== device.publicKey ||
    r.deviceKey.publicKey !== device.publicKey ||
    r.deviceKey.deviceId !== device.deviceId ||
    r.deviceKey.id !== device.keyId ||
    r.principal.deviceId !== device.deviceId
  )
    throw Error("Registration does not match the desktop key");
  const db = openWritable(directory);
  try {
    const known = db.prepare("SELECT body FROM registrations WHERE env=?").get(r.identity.id);
    if (typeof known?.body === "string") {
      const previous = v.parse(DeviceRegistrationSchema, JSON.parse(known.body));
      if (
        !sameEnvironmentIdentity(previous.identity, r.identity) ||
        (previous.kind === "registered" && previous.principal.id !== r.principal.id)
      )
        throw Error("Registration conflicts with the pinned environment");
    }
    db.prepare("INSERT OR REPLACE INTO registrations VALUES(?,?)").run(
      r.identity.id,
      JSON.stringify(r),
    );
    return r;
  } finally {
    db.close();
  }
}

export async function readDeviceKey(
  directory: string,
  environmentId: EnvironmentId,
): Promise<DeviceKey> {
  const db = openPrivate(directory);
  try {
    const row = db.prepare("SELECT device,key_id,public,secret FROM local_device WHERE id=1").get();
    const record = db.prepare("SELECT body FROM registrations WHERE env=?").get(environmentId);
    if (typeof record?.body !== "string" || typeof row?.secret !== "string")
      throw new DeviceKeyMissing("Desktop device registration missing");
    const r = v.parse(DeviceRegistrationSchema, JSON.parse(record.body));
    if (
      r.kind !== "registered" ||
      r.identity.id !== environmentId ||
      r.deviceId !== row.device ||
      r.keyId !== row.key_id ||
      r.publicKey !== row.public ||
      r.deviceKey.publicKey !== r.publicKey ||
      r.principal.deviceId !== r.deviceId ||
      r.deviceKey.id !== r.keyId ||
      r.deviceKey.deviceId !== r.deviceId
    )
      throw Error("Desktop registration mismatch");
    return { registration: r, sign: await signer(row.secret, r.publicKey) };
  } finally {
    db.close();
  }
}

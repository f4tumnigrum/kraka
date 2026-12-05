import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync } from "node:fs";
import * as v from "valibot";
import {
  base64url,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  DeviceRegistrationSchema,
  EnvironmentIdSchema,
  P256PublicKeySchema,
  type DeviceId,
  type DeviceKey as DeviceKeyRecord,
  type DeviceKeyId,
  type EnvironmentId,
  type RegisteredDevice,
} from "@kraka/protocol";
import { signP256, verifyP256 } from "@kraka/protocol/web-crypto";
import { sameEnvironmentIdentity, type SuccessorKey } from "@kraka/client-runtime";
import { permissionsChecked } from "./interface/platform-plan";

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
    (permissionsChecked(process.platform) &&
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
  "CREATE TABLE IF NOT EXISTS local_device(id INTEGER PRIMARY KEY CHECK(id=1),device TEXT,key_id TEXT,public TEXT,secret TEXT);CREATE TABLE IF NOT EXISTS registrations(env TEXT PRIMARY KEY,body TEXT NOT NULL);CREATE TABLE IF NOT EXISTS commands(id TEXT PRIMARY KEY,intent TEXT NOT NULL);CREATE TABLE IF NOT EXISTS renewed_keys(env TEXT PRIMARY KEY,key_id TEXT NOT NULL,public TEXT NOT NULL,secret TEXT NOT NULL);CREATE TABLE IF NOT EXISTS successor_keys(env TEXT PRIMARY KEY,key_id TEXT NOT NULL,public TEXT NOT NULL,secret TEXT NOT NULL)";

export interface LocalDeviceKey {
  readonly deviceId: DeviceId;
  readonly keyId: DeviceKeyId;
  readonly publicKey: string;
  readonly sign: (text: string) => Promise<string>;
}

function privateDirectory(directory: string) {
  if (!permissionsChecked(process.platform))
    throw Error("Desktop credential directory unavailable");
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

async function freshKey() {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  return {
    keyId: crypto.randomUUID(),
    publicKey: base64url(new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey))),
    secret: Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)).toString(
      "base64url",
    ),
  };
}

function tableExists(db: DatabaseSync, name: string): boolean {
  return (
    db.prepare("SELECT 1 AS found FROM sqlite_master WHERE type='table' AND name=?").get(name) !==
    undefined
  );
}

function keyRow(db: DatabaseSync, table: "renewed_keys" | "successor_keys", env: string) {
  if (!tableExists(db, table)) return null;
  const row = db.prepare(`SELECT key_id,public,secret FROM ${table} WHERE env=?`).get(env);
  return typeof row?.key_id === "string" &&
    typeof row.public === "string" &&
    typeof row.secret === "string"
    ? { keyId: row.key_id, publicKey: row.public, secret: row.secret }
    : null;
}

export async function ensureDeviceKey(directory: string): Promise<LocalDeviceKey> {
  const db = openWritable(directory);
  try {
    const select = () =>
      db.prepare("SELECT device,key_id,public,secret FROM local_device WHERE id=1").get();
    if (!select()) {
      const made = await freshKey();
      db.prepare("INSERT OR IGNORE INTO local_device VALUES(1,?,?,?,?)").run(
        crypto.randomUUID(),
        made.keyId,
        made.publicKey,
        made.secret,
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
    db.prepare("DELETE FROM renewed_keys WHERE env=?").run(r.identity.id);
    db.prepare("DELETE FROM successor_keys WHERE env=?").run(r.identity.id);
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
    const device = db
      .prepare("SELECT device,key_id,public,secret FROM local_device WHERE id=1")
      .get();
    const record = db.prepare("SELECT body FROM registrations WHERE env=?").get(environmentId);
    if (
      typeof record?.body !== "string" ||
      typeof device?.secret !== "string" ||
      typeof device.key_id !== "string" ||
      typeof device.public !== "string"
    )
      throw new DeviceKeyMissing("Desktop device registration missing");
    const row = keyRow(db, "renewed_keys", environmentId) ?? {
      keyId: device.key_id,
      publicKey: device.public,
      secret: device.secret,
    };
    const r = v.parse(DeviceRegistrationSchema, JSON.parse(record.body));
    if (
      r.kind !== "registered" ||
      r.identity.id !== environmentId ||
      r.deviceId !== device.device ||
      r.keyId !== row.keyId ||
      r.publicKey !== row.publicKey ||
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

export async function successorKey(
  directory: string,
  environmentId: EnvironmentId,
): Promise<SuccessorKey> {
  const db = openWritable(directory);
  try {
    let row = keyRow(db, "successor_keys", environmentId);
    if (row === null) {
      const made = await freshKey();
      db.prepare("INSERT OR IGNORE INTO successor_keys VALUES(?,?,?,?)").run(
        environmentId,
        made.keyId,
        made.publicKey,
        made.secret,
      );
      row = keyRow(db, "successor_keys", environmentId);
    }
    if (row === null) throw Error("Desktop successor key unavailable");
    return {
      keyId: v.parse(DeviceKeyIdSchema, row.keyId),
      publicKey: v.parse(P256PublicKeySchema, row.publicKey),
      sign: await signer(row.secret, row.publicKey),
    };
  } finally {
    db.close();
  }
}

export function adoptRenewedKey(
  directory: string,
  environmentId: EnvironmentId,
  renewed: DeviceKeyRecord,
): RegisteredDevice {
  const db = openWritable(directory);
  try {
    const successor = keyRow(db, "successor_keys", environmentId);
    const record = db.prepare("SELECT body FROM registrations WHERE env=?").get(environmentId);
    if (successor === null || typeof record?.body !== "string")
      throw Error("No renewal is pending for this environment");
    const previous = v.parse(DeviceRegistrationSchema, JSON.parse(record.body));
    if (
      previous.kind !== "registered" ||
      renewed.id !== successor.keyId ||
      renewed.publicKey !== successor.publicKey ||
      renewed.deviceId !== previous.deviceId ||
      renewed.state.kind !== "usable"
    )
      throw Error("The renewed key does not match the pending successor");
    const next = v.parse(DeviceRegistrationSchema, {
      ...previous,
      keyId: renewed.id,
      publicKey: renewed.publicKey,
      deviceKey: renewed,
    });
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("INSERT OR REPLACE INTO renewed_keys VALUES(?,?,?,?)").run(
        environmentId,
        successor.keyId,
        successor.publicKey,
        successor.secret,
      );
      db.prepare("DELETE FROM successor_keys WHERE env=?").run(environmentId);
      db.prepare("UPDATE registrations SET body=? WHERE env=?").run(
        JSON.stringify(next),
        environmentId,
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    if (next.kind !== "registered") throw Error("Desktop registration mismatch");
    return next;
  } finally {
    db.close();
  }
}

export function forgetRegistration(directory: string, environmentId: EnvironmentId): boolean {
  const db = openWritable(directory);
  try {
    db.exec("BEGIN IMMEDIATE");
    try {
      const removed = db.prepare("DELETE FROM registrations WHERE env=?").run(environmentId);
      db.prepare("DELETE FROM renewed_keys WHERE env=?").run(environmentId);
      db.prepare("DELETE FROM successor_keys WHERE env=?").run(environmentId);
      db.exec("COMMIT");
      return Number(removed.changes) > 0;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } finally {
    db.close();
  }
}

export type SharedDevice = "adopted" | "absent" | "commandLine" | "own";

function commandLineUsed(directory: string, db: DatabaseSync): boolean {
  if (existsSync(join(directory, "routes.sqlite"))) return true;
  if (!tableExists(db, "commands")) return false;
  return db.prepare("SELECT 1 AS found FROM commands LIMIT 1").get() !== undefined;
}

export async function adoptSharedDevice(
  shared: string,
  own: string,
  environmentId: EnvironmentId,
): Promise<SharedDevice> {
  if (join(shared) === join(own) || existsSync(join(own, "device.sqlite"))) return "own";
  let found: DeviceKey;
  try {
    found = await readDeviceKey(shared, environmentId);
  } catch {
    return "absent";
  }
  const source = openPrivate(shared);
  try {
    if (commandLineUsed(shared, source)) return "commandLine";
    const device = source
      .prepare("SELECT device,key_id,public,secret FROM local_device WHERE id=1")
      .get();
    if (device?.device !== found.registration.deviceId) return "absent";
    const registrations = source.prepare("SELECT env,body FROM registrations").all();
    const renewed = tableExists(source, "renewed_keys")
      ? source.prepare("SELECT env,key_id,public,secret FROM renewed_keys").all()
      : [];
    const target = openWritable(own);
    try {
      target.exec("BEGIN IMMEDIATE");
      try {
        if (target.prepare("SELECT 1 AS found FROM local_device").get() !== undefined)
          throw Error("The desktop already has its own device key");
        target
          .prepare("INSERT INTO local_device VALUES(1,?,?,?,?)")
          .run(
            String(device.device),
            String(device.key_id),
            String(device.public),
            String(device.secret),
          );
        for (const row of registrations)
          target
            .prepare("INSERT OR REPLACE INTO registrations VALUES(?,?)")
            .run(String(row.env), String(row.body));
        for (const row of renewed)
          target
            .prepare("INSERT OR REPLACE INTO renewed_keys VALUES(?,?,?,?)")
            .run(String(row.env), String(row.key_id), String(row.public), String(row.secret));
        target.exec("COMMIT");
      } catch (error) {
        target.exec("ROLLBACK");
        throw error;
      }
    } finally {
      target.close();
    }
  } finally {
    source.close();
  }
  await readDeviceKey(own, environmentId);
  return "adopted";
}

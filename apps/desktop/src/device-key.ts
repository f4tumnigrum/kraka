import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { lstatSync } from "node:fs";
import * as v from "valibot";
import {
  DeviceRegistrationSchema,
  EnvironmentIdSchema,
  type EnvironmentId,
  type RegisteredDevice,
} from "@kraka/protocol";
import { signP256, verifyP256 } from "@kraka/protocol/web-crypto";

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
    const key = await crypto.subtle.importKey(
      "pkcs8",
      Buffer.from(row.secret, "base64url"),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    const nonce = crypto.randomUUID();
    if (!(await verifyP256(r.publicKey, nonce, await signP256(key, nonce))))
      throw Error("Desktop key mismatch");
    return { registration: r, sign: (text) => signP256(key, text) };
  } finally {
    db.close();
  }
}

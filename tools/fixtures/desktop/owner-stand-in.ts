import { randomBytes, verify } from "node:crypto";
import { chmod, lstat, readFile, unlink } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import * as v from "valibot";
import { executorPublicKey, openAccessHost } from "@kraka/daemon/testing";
import {
  canonicalJson,
  DEFAULT_DEVICE_PERMISSIONS,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  EnvironmentIdSchema,
  P256PublicKeySchema,
  ProjectIdSchema,
} from "@kraka/protocol";

const BootstrapSchema = v.strictObject({
  kind: v.literal("owner.bootstrap"),
  environmentId: EnvironmentIdSchema,
  deviceId: DeviceIdSchema,
  keyId: DeviceKeyIdSchema,
  publicKey: P256PublicKeySchema,
  challenge: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/)),
  signature: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{86}$/)),
});

const SeedSchema = v.object({ projectId: ProjectIdSchema });

export const ownerSocketName = "owner.sock";

function firstLine(socket: Socket): Promise<string | null> {
  return new Promise((resolve) => {
    let buffered = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      buffered += chunk;
      const at = buffered.indexOf("\n");
      if (at !== -1) resolve(buffered.slice(0, at));
      else if (buffered.length > 65_536) resolve(null);
    });
    socket.once("close", () => resolve(null));
    socket.once("error", () => resolve(null));
  });
}

export async function listenOwnerStandIn(stateDir: string, seedFile: string) {
  const host = await openAccessHost(stateDir, {
    present: async () => true,
    approve: async () => true,
  });
  const { projectId } = v.parse(SeedSchema, JSON.parse(await readFile(seedFile, "utf8")));
  const path = join(stateDir, ownerSocketName);
  if (await lstat(path).catch(() => null)) await unlink(path);
  const answer = async (line: string, challenge: string) => {
    const parsed = v.safeParse(BootstrapSchema, JSON.parse(line));
    if (!parsed.success) return { kind: "owner.refused", reason: "malformed" };
    const { signature, ...fields } = parsed.output;
    if (fields.environmentId !== host.identity.id || fields.challenge !== challenge)
      return { kind: "owner.refused", reason: "wrongEnvironment" };
    const signed = verify(
      "sha256",
      Buffer.from(canonicalJson(fields)),
      { key: executorPublicKey(fields.publicKey), dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    );
    if (!signed) return { kind: "owner.refused", reason: "badSignature" };
    const confirmed = await host.store.confirm(
      {
        kind: "localUser",
        environment: host.identity,
        deviceId: fields.deviceId,
        keyId: fields.keyId,
        publicKey: fields.publicKey,
      },
      { present: async () => true, approve: async () => true },
    );
    const device =
      confirmed === "denied"
        ? null
        : host.store.registeredOwner(fields.deviceId, fields.keyId, fields.publicKey);
    if (!device) return { kind: "owner.refused", reason: "denied" };
    return {
      kind: "owner.registered",
      registration: {
        kind: "registered",
        identity: host.identity,
        deviceId: fields.deviceId,
        keyId: fields.keyId,
        publicKey: fields.publicKey,
        target: { kind: "project", projectId },
        ...device,
        permissions: [...DEFAULT_DEVICE_PERMISSIONS],
      },
    };
  };
  const server = createServer((socket) => {
    void (async () => {
      try {
        const challenge = randomBytes(32).toString("base64url");
        socket.write(
          `${JSON.stringify({ kind: "owner.challenge", identity: host.identity, challenge })}\n`,
        );
        const line = await firstLine(socket);
        if (line === null) return;
        socket.end(`${JSON.stringify(await answer(line, challenge))}\n`);
      } catch {
        socket.destroy();
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(path, resolve));
  await chmod(path, 0o600);
  return {
    path,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        host.close();
        void unlink(path).catch(() => undefined);
      }),
  };
}

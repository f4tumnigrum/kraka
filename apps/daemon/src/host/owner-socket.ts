import { randomBytes, verify } from "node:crypto";
import { chmod, lstat, unlink } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import * as v from "valibot";
import {
  canonicalJson,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  EnvironmentIdSchema,
  P256PublicKeySchema,
  DEFAULT_DEVICE_PERMISSIONS,
  type EnvironmentIdentity,
  type RegisteredDevice,
} from "@kraka/protocol";
import type { openAccessHost } from "../connection/access";
import { executorPublicKey } from "../executor/executor-tool-host";

export const OWNER_SOCKET_LIMITS = {
  lineBytes: 8_192,
  replyMs: 120_000,
  burst: 5,
  windowMs: 10_000,
  concurrent: 2,
} as const;

const challengeText = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/));
const BootstrapSchema = v.strictObject({
  kind: v.literal("owner.bootstrap"),
  environmentId: EnvironmentIdSchema,
  deviceId: DeviceIdSchema,
  keyId: DeviceKeyIdSchema,
  publicKey: P256PublicKeySchema,
  challenge: challengeText,
  signature: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{86}$/)),
});
export type OwnerBootstrap = Omit<v.InferOutput<typeof BootstrapSchema>, "signature">;
export type OwnerAnswer =
  | { readonly kind: "registered"; readonly registration: RegisteredDevice }
  | { readonly kind: "refused"; readonly reason: string };

export function localOwnerRegistrar(
  host: Pick<Awaited<ReturnType<typeof openAccessHost>>, "identity" | "store">,
  target: () => RegisteredDevice["target"],
) {
  return async (request: OwnerBootstrap): Promise<OwnerAnswer> => {
    const confirmed = await host.store.confirm(
      {
        kind: "localUser",
        environment: host.identity,
        deviceId: request.deviceId,
        keyId: request.keyId,
        publicKey: request.publicKey,
      },
      { present: async () => true, approve: async () => true },
    );
    const device =
      confirmed === "denied"
        ? null
        : host.store.registeredOwner(request.deviceId, request.keyId, request.publicKey);
    if (!device) return { kind: "refused", reason: "denied" };
    return {
      kind: "registered",
      registration: {
        kind: "registered",
        identity: host.identity,
        deviceId: request.deviceId,
        keyId: request.keyId,
        publicKey: request.publicKey,
        target: target(),
        ...device,
        permissions: [...DEFAULT_DEVICE_PERMISSIONS],
      },
    };
  };
}

export async function privateEntry(path: string, kind: "directory" | "socket") {
  try {
    const stat = await lstat(path);
    return (
      (kind === "directory" ? stat.isDirectory() : stat.isSocket()) &&
      stat.uid === process.geteuid?.() &&
      (stat.mode & 0o077) === 0
    );
  } catch {
    return false;
  }
}

export async function listenOwnerSocket(input: {
  readonly directory: string;
  readonly identity: EnvironmentIdentity;
  readonly register: (request: OwnerBootstrap) => Promise<OwnerAnswer>;
  readonly now?: () => number;
}): Promise<{ readonly path: string; close(): Promise<void> } | { readonly refused: string }> {
  if (process.platform === "win32") return { refused: "unsupportedPlatform" };
  if (!(await privateDirectory(input.directory))) return { refused: "stateDirectoryNotPrivate" };
  const path = join(input.directory, "owner.sock");
  const now = input.now ?? Date.now;
  const prior = await lstat(path).catch(() => null);
  if (prior) {
    if (!prior.isSocket() || prior.uid !== process.geteuid?.())
      return { refused: "socketPathTaken" };
    await unlink(path);
  }
  const used = new Set<string>();
  const started: number[] = [];
  let open = 0;
  const server: Server = createServer({ allowHalfOpen: false }, (socket) => {
    void exchange(socket);
  });
  async function exchange(socket: Socket) {
    const at = now();
    while (started.length && (started[0] ?? 0) <= at - OWNER_SOCKET_LIMITS.windowMs)
      started.shift();
    const send = (message: unknown) => socket.end(`${JSON.stringify(message)}\n`);
    if (started.length >= OWNER_SOCKET_LIMITS.burst || open >= OWNER_SOCKET_LIMITS.concurrent) {
      send({ kind: "owner.refused", reason: "busy" });
      return;
    }
    started.push(at);
    open++;
    const timer = setTimeout(() => socket.destroy(), OWNER_SOCKET_LIMITS.replyMs);
    try {
      if (!(await privateDirectory(input.directory)) || !(await privateEntry(path, "socket"))) {
        send({ kind: "owner.refused", reason: "notPrivate" });
        return;
      }
      const challenge = randomBytes(32).toString("base64url");
      socket.write(
        `${JSON.stringify({ kind: "owner.challenge", identity: input.identity, challenge })}\n`,
      );
      const line = await firstLine(socket);
      if (line === null) return;
      const answer = await answerLine(line, challenge);
      send(
        answer.kind === "registered"
          ? { kind: "owner.registered", registration: answer.registration }
          : { kind: "owner.refused", reason: answer.reason },
      );
    } catch {
      socket.destroy();
    } finally {
      clearTimeout(timer);
      open--;
    }
  }
  async function answerLine(line: string, challenge: string): Promise<OwnerAnswer> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return { kind: "refused", reason: "malformed" };
    }
    const message = v.safeParse(BootstrapSchema, parsed);
    if (!message.success) return { kind: "refused", reason: "malformed" };
    const { signature, ...fields } = message.output;
    if (fields.environmentId !== input.identity.id)
      return { kind: "refused", reason: "wrongEnvironment" };
    if (fields.challenge !== challenge || used.has(challenge))
      return { kind: "refused", reason: "staleChallenge" };
    used.add(challenge);
    let valid = false;
    try {
      valid = verify(
        "sha256",
        Buffer.from(canonicalJson(fields)),
        { key: executorPublicKey(fields.publicKey), dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url"),
      );
    } catch {
      valid = false;
    }
    if (!valid) return { kind: "refused", reason: "badSignature" };
    return input.register(fields);
  }
  const listening = Promise.withResolvers<void>();
  server.once("error", listening.reject);
  server.listen(path, () => listening.resolve());
  await listening.promise;
  await chmod(path, 0o600);
  if (!(await privateEntry(path, "socket"))) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    return { refused: "socketNotPrivate" };
  }
  return {
    path,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        void unlink(path).catch(() => {});
      }),
  };
}

function privateDirectory(path: string) {
  return privateEntry(path, "directory");
}

function firstLine(socket: Socket) {
  return new Promise<string | null>((resolve) => {
    let buffered = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      buffered += chunk;
      const at = buffered.indexOf("\n");
      if (at !== -1) {
        socket.removeAllListeners("data");
        resolve(buffered.slice(0, at));
      } else if (buffered.length > OWNER_SOCKET_LIMITS.lineBytes) {
        socket.destroy();
        resolve(null);
      }
    });
    socket.once("close", () => resolve(null));
    socket.once("error", () => resolve(null));
  });
}

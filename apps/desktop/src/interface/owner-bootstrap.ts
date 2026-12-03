import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import * as v from "valibot";
import {
  canonicalJson,
  EnvironmentIdentitySchema,
  type EnvironmentId,
  type EnvironmentIdentity,
  type RegisteredDevice,
} from "@kraka/protocol";
import type { LocalDeviceKey } from "../device-key";

export type BootstrapOutcome = "registered" | "unavailable" | "declined" | "refused";

const lineBytes = 65_536;
const exchangeMs = 15_000;

const ChallengeSchema = v.strictObject({
  kind: v.literal("owner.challenge"),
  identity: EnvironmentIdentitySchema,
  challenge: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/)),
});
const ReplySchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("owner.registered"), registration: v.unknown() }),
  v.strictObject({
    kind: v.literal("owner.refused"),
    reason: v.pipe(v.string(), v.maxLength(64)),
  }),
]);

export async function ownerSocketPath(stateDir: string): Promise<string> {
  const directory = await realpath(stateDir);
  if (process.platform !== "win32") return join(directory, "owner.sock");
  const tag = createHash("sha256").update(directory.toLowerCase()).digest("hex").slice(0, 16);
  return `\\\\.\\pipe\\kraka-owner-${tag}`;
}

async function privateSocket(path: string): Promise<boolean> {
  if (process.platform === "win32") return true;
  try {
    const stat = await lstat(path);
    return stat.isSocket() && stat.uid === process.geteuid?.() && (stat.mode & 0o077) === 0;
  } catch {
    return false;
  }
}

function lines(socket: Socket) {
  let buffered = "";
  const queue: string[] = [];
  let waiting: ((line: string | null) => void) | null = null;
  let ended = false;
  const deliver = () => {
    if (!waiting) return;
    const line = queue.shift();
    if (line !== undefined || ended) {
      const settle = waiting;
      waiting = null;
      settle(line ?? null);
    }
  };
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    buffered += chunk;
    if (buffered.length > lineBytes) {
      socket.destroy();
      return;
    }
    for (let at = buffered.indexOf("\n"); at !== -1; at = buffered.indexOf("\n")) {
      queue.push(buffered.slice(0, at));
      buffered = buffered.slice(at + 1);
    }
    deliver();
  });
  const end = () => {
    ended = true;
    deliver();
  };
  socket.on("end", end);
  socket.on("close", end);
  socket.on("error", end);
  return () =>
    new Promise<string | null>((resolve) => {
      waiting = resolve;
      deliver();
    });
}

export async function bootstrapOwner(input: {
  readonly socketPath: string;
  readonly environmentId: EnvironmentId;
  readonly device: () => Promise<LocalDeviceKey>;
  readonly confirm: (identity: EnvironmentIdentity, device: LocalDeviceKey) => Promise<boolean>;
  readonly save: (device: LocalDeviceKey, registration: unknown) => RegisteredDevice;
}): Promise<BootstrapOutcome> {
  if (!(await privateSocket(input.socketPath))) return "unavailable";
  const socket = connect(input.socketPath);
  const timer = setTimeout(() => socket.destroy(), exchangeMs);
  try {
    const opened = await new Promise<boolean>((resolve) => {
      socket.once("connect", () => resolve(true));
      socket.once("error", () => resolve(false));
    });
    if (!opened) return "unavailable";
    const next = lines(socket);
    const first = await next();
    const challenge = first === null ? null : v.safeParse(ChallengeSchema, JSON.parse(first));
    if (!challenge?.success || challenge.output.identity.id !== input.environmentId)
      return "unavailable";
    const device = await input.device();
    clearTimeout(timer);
    if (!(await input.confirm(challenge.output.identity, device))) return "declined";
    if (socket.destroyed) return "unavailable";
    const fields = {
      kind: "owner.bootstrap",
      environmentId: input.environmentId,
      deviceId: device.deviceId,
      keyId: device.keyId,
      publicKey: device.publicKey,
      challenge: challenge.output.challenge,
    };
    socket.write(
      `${JSON.stringify({ ...fields, signature: await device.sign(canonicalJson(fields)) })}\n`,
    );
    const answer = await Promise.race([
      next(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), exchangeMs)),
    ]);
    const reply = answer === null ? null : v.safeParse(ReplySchema, JSON.parse(answer));
    if (!reply?.success) return "unavailable";
    if (reply.output.kind === "owner.refused") return "refused";
    const saved = input.save(device, reply.output.registration);
    if (saved.identity.id !== input.environmentId)
      throw Error("Registration names another environment");
    return "registered";
  } catch (error) {
    if (error instanceof SyntaxError) return "unavailable";
    throw error;
  } finally {
    clearTimeout(timer);
    socket.destroy();
  }
}

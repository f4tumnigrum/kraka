import { lstat } from "node:fs/promises";
import { connect } from "node:net";
import { join } from "node:path";
import * as v from "valibot";
import {
  canonicalJson,
  DeviceRegistrationSchema,
  EnvironmentIdentitySchema,
  type EnvironmentIdentity,
  type RegisteredDevice,
} from "@kraka/protocol";

const ChallengeSchema = v.strictObject({
  kind: v.literal("owner.challenge"),
  identity: EnvironmentIdentitySchema,
  challenge: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/)),
});
const AnswerSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("owner.registered"), registration: DeviceRegistrationSchema }),
  v.strictObject({ kind: v.literal("owner.refused"), reason: v.pipe(v.string(), v.maxLength(64)) }),
]);
export type OwnerBootstrapResult =
  | { readonly kind: "registered"; readonly registration: RegisteredDevice }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "unavailable" };

export async function bootstrapLocalOwner(input: {
  readonly stateDirectory: string;
  readonly expected?: EnvironmentIdentity;
  readonly device: {
    readonly deviceId: string;
    readonly keyId: string;
    readonly publicKey: string;
    sign(text: string): Promise<string>;
  };
  readonly timeoutMs?: number;
}): Promise<OwnerBootstrapResult> {
  if (process.platform === "win32") return { kind: "unavailable" };
  const path = join(input.stateDirectory, "owner.sock");
  const stat = await lstat(path).catch(() => null);
  if (!stat?.isSocket() || stat.uid !== process.geteuid?.() || (stat.mode & 0o077) !== 0)
    return { kind: "unavailable" };
  const socket = connect(path);
  const timer = setTimeout(() => socket.destroy(), input.timeoutMs ?? 15_000);
  const lines: string[] = [];
  let buffered = "";
  let wake = () => {};
  let ended = false;
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    buffered += chunk;
    if (buffered.length > 65_536) socket.destroy();
    for (let at = buffered.indexOf("\n"); at !== -1; at = buffered.indexOf("\n")) {
      lines.push(buffered.slice(0, at));
      buffered = buffered.slice(at + 1);
    }
    wake();
  });
  const finish = () => {
    ended = true;
    wake();
  };
  socket.on("close", finish);
  socket.on("error", finish);
  const next = async () => {
    while (!lines.length && !ended) await new Promise<void>((resolve) => (wake = resolve));
    return lines.shift() ?? null;
  };
  try {
    const first = await next();
    const challenge = first === null ? null : v.safeParse(ChallengeSchema, JSON.parse(first));
    if (!challenge?.success) return { kind: "unavailable" };
    const identity = challenge.output.identity;
    if (input.expected && canonicalJson(input.expected) !== canonicalJson(identity))
      return { kind: "unavailable" };
    const fields = {
      kind: "owner.bootstrap",
      environmentId: identity.id,
      deviceId: input.device.deviceId,
      keyId: input.device.keyId,
      publicKey: input.device.publicKey,
      challenge: challenge.output.challenge,
    };
    socket.write(
      `${JSON.stringify({ ...fields, signature: await input.device.sign(canonicalJson(fields)) })}\n`,
    );
    const reply = await next();
    const answer = reply === null ? null : v.safeParse(AnswerSchema, JSON.parse(reply));
    if (!answer?.success) return { kind: "unavailable" };
    if (answer.output.kind === "owner.refused")
      return { kind: "refused", reason: answer.output.reason };
    const registration = answer.output.registration;
    if (
      registration.kind !== "registered" ||
      canonicalJson(registration.identity) !== canonicalJson(identity) ||
      registration.deviceId !== input.device.deviceId ||
      registration.publicKey !== input.device.publicKey
    )
      return { kind: "unavailable" };
    return { kind: "registered", registration };
  } catch (error) {
    if (error instanceof SyntaxError) return { kind: "unavailable" };
    throw error;
  } finally {
    clearTimeout(timer);
    socket.destroy();
  }
}

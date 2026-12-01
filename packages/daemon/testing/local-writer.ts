import { createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canonicalJson,
  ControlContentReceiver,
  decodeFrame,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  FlowPeer,
  P256PublicKeySchema,
  PermissionItemSchema,
  TRANSPORT_LIMITS,
  type CommandReceipt,
  type ControlMessage,
  type WireMessage,
} from "@kraka/protocol";
import * as v from "valibot";
import { openAccessHost } from "../src/connection/access";
import { utf8 } from "@kraka/protocol/utf8";
import { startWriter } from "../src/host/writer-host";

// A durable writer in the test's own process, with the local owner's key in hand. Package tests
// use it to reach the writer the way its local owner does, over the command socket.

export const localSigner = {
  kind: "device",
  deviceId: "local-device",
  keyId: "local-key",
} as const;
export const localOwner = "local-owner";

export function signedBy<T extends object>(body: T, key: KeyObject) {
  const signature = sign("sha256", Buffer.from(canonicalJson(body)), {
    key,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return { ...body, signature };
}
/** A state directory that holds a local owner with every permission, and that owner's key. */
export function localOwnerState() {
  const directory = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-writer-")));
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  writeFileSync(
    join(directory, "local-owner.json"),
    JSON.stringify({
      principalId: localOwner,
      signer: localSigner,
      publicKey: publicKey.export({ format: "pem", type: "spki" }),
      permissions: PermissionItemSchema.options,
    }),
    { mode: 0o600 },
  );
  return { directory, privateKey, publicKey };
}
type Closed = { kind: "closed"; code: number };
/** One command socket. `send` resolves with the receipt, or with the code the writer closed on. */
export async function commandSocket(endpoint: string, key: KeyObject) {
  const socket = new WebSocket(endpoint);
  const waiting = new Map<string, (answer: CommandReceipt | Closed) => void>();
  const others: unknown[] = [];
  let closed: Closed | null = null;
  const greeted = Promise.withResolvers<Record<string, string>>();
  let first = true;
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (first) {
      first = false;
      greeted.resolve(message);
      return;
    }
    const resolve = waiting.get(message.commandId);
    if (resolve && ["accepted", "rejected", "programError"].includes(message.kind)) {
      waiting.delete(message.commandId);
      resolve(message);
    } else others.push(message);
  });
  socket.addEventListener("close", (event) => {
    closed = { kind: "closed", code: event.code };
    greeted.reject(Error(`Command socket closed with ${event.code}`));
    for (const resolve of waiting.values()) resolve(closed);
    waiting.clear();
  });
  const { connectionId, challengeId, challenge, environmentId } = await greeted.promise;
  let sequence = 0;
  return {
    environmentId,
    others,
    send(method: string, payload: unknown, minor = 1, commandId: string = crypto.randomUUID()) {
      const answer = Promise.withResolvers<CommandReceipt | Closed>();
      if (closed) return Promise.resolve<CommandReceipt | Closed>(closed);
      waiting.set(commandId, answer.resolve);
      socket.send(
        JSON.stringify(
          signedBy(
            {
              kind: "signedRequest",
              protocolVersion: { major: 1, minor },
              environmentId,
              connectionId,
              challengeId,
              challenge,
              signer: localSigner,
              sequence: ++sequence,
              commandId,
              method,
              payload,
            },
            key,
          ),
        ),
      );
      return answer.promise;
    },
    close() {
      socket.close();
    },
  };
}
export async function localWriter(lifecycle?: Parameters<typeof startWriter>[2]) {
  const state = localOwnerState();
  const remove = () => rmSync(state.directory, { recursive: true, force: true });
  const writer = await startWriter(state.directory, null, lifecycle).catch((error) => {
    remove();
    throw error;
  });
  if (writer.kind !== "ready") {
    remove();
    throw Error(`Writer ${writer.kind}`);
  }
  const sockets: { close(): void }[] = [];
  const endpoint = writer.instance.endpoint;
  return {
    ...state,
    writer,
    endpoint,
    origin: new URL(endpoint.replace(/^ws/, "http")).origin,
    async commands() {
      const socket = await commandSocket(endpoint, state.privateKey);
      sockets.push(socket);
      return socket;
    },
    async close() {
      for (const socket of sockets) socket.close();
      await writer.close();
      remove();
    },
  };
}

export const deviceSigner = {
  kind: "device" as const,
  deviceId: v.parse(DeviceIdSchema, "owner-device"),
  keyId: v.parse(DeviceKeyIdSchema, "owner-key"),
};
/** An access host for the state directory, with one owner device registered under `key`. */
export async function ownerAccess(directory: string, key: KeyObject) {
  const host = await openAccessHost(directory, {
    present: async () => true,
    approve: async () => true,
  });
  const { x, y } = createPublicKey(key).export({ format: "jwk" });
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(x ?? "", "base64url"),
    Buffer.from(y ?? "", "base64url"),
  ]);
  const registered = await host.trusted.confirm({
    kind: "bootstrap",
    environment: host.identity,
    deviceId: deviceSigner.deviceId,
    keyId: deviceSigner.keyId,
    publicKey: v.parse(P256PublicKeySchema, point.toString("base64url")),
  });
  const owner = host.store.device(deviceSigner.deviceId)?.principal;
  if (registered === "denied" || !owner) {
    host.close();
    throw Error(`Owner registration ${registered}`);
  }
  return { host, owner };
}
/**
 * One thread socket, authenticated as the owner device. `send` resolves with the receipt, or
 * with the code the writer closed on. Everything else the writer sent is kept in `others`.
 */
export async function deviceSocket(
  origin: string,
  key: KeyObject,
  minor: number,
  features: readonly string[],
  // An identity port hands a socket to the writer only when it asks for this subprotocol.
  subprotocol?: "kraka.thread.v1",
) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const socket = new WebSocket(`${origin.replace(/^http/, "ws")}/ws?nonce=${nonce}`, subprotocol);
  socket.binaryType = "arraybuffer";
  const waiting = new Map<string, (answer: CommandReceipt | Closed) => void>();
  const others: string[] = [];
  const control = new Map<string, (message: ControlMessage) => void>();
  let closed: Closed | null = null;
  let peer: FlowPeer | undefined;
  let content: ControlContentReceiver | undefined;
  const failed = Promise.withResolvers<never>();
  failed.promise.catch(() => {});
  function received(message: ControlMessage) {
    if (message.kind === "transport.content") return void content?.declare(message);
    if (
      message.kind === "accepted" ||
      message.kind === "rejected" ||
      message.kind === "programError"
    ) {
      const resolve = waiting.get(message.commandId);
      waiting.delete(message.commandId);
      if (resolve) return resolve(message as CommandReceipt);
    }
    const expected = control.get(message.kind);
    control.delete(message.kind);
    if (expected) expected(message);
    else others.push(message.kind);
  }
  socket.addEventListener("message", (event) => {
    const data: WireMessage =
      typeof event.data === "string" ? event.data : new Uint8Array(event.data);
    peer ??= new FlowPeer(
      decodeFrame(data, utf8).epoch,
      {
        utf8,
        now: () => performance.now(),
        write(wire) {
          socket.send(wire);
          return 1;
        },
      },
      {
        control: received,
        data(frame, size) {
          try {
            const message = content?.read(frame, size);
            if (message) received(message);
          } catch {
            others.push(`data:${"payload" in frame ? "bytes" : frame.message.kind}`);
          }
        },
        discarded() {},
      },
    );
    content ??= new ControlContentReceiver(peer, TRANSPORT_LIMITS.maxPendingDataBytes);
    peer.input(data);
    peer.pump();
  });
  socket.addEventListener("close", (event) => {
    closed = { kind: "closed", code: event.code };
    failed.reject(Error(`Thread socket closed with ${event.code}`));
    for (const resolve of waiting.values()) resolve(closed);
    waiting.clear();
  });
  const next = <K extends ControlMessage["kind"]>(kind: K) => {
    const arrived = Promise.withResolvers<Extract<ControlMessage, { kind: K }>>();
    control.set(kind, (message) =>
      arrived.resolve(message as Extract<ControlMessage, { kind: K }>),
    );
    return Promise.race([arrived.promise, failed.promise]);
  };
  const hello = await next("server.hello");
  const common = {
    protocolVersion: { major: 1, minor },
    environmentId: hello.identity.id,
    connectionId: hello.connectionId,
    challengeId: hello.challengeId,
    challenge: hello.challenge,
    signer: deviceSigner,
  };
  let sequence = 0;
  function post(message: object) {
    if (!peer) throw Error("Thread socket is not open");
    peer.control(signedBy(message, key) as ControlMessage);
    peer.pump();
  }
  const configured = next("session.configuration");
  post({
    kind: "client.authenticate",
    ...common,
    clientNonce: nonce,
    sequence: ++sequence,
    features,
    method: "session.authenticate",
  });
  await configured;
  others.length = 0;
  return {
    environmentId: hello.identity.id as string,
    others,
    send(method: string, payload: unknown, commandId: string = crypto.randomUUID()) {
      const answer = Promise.withResolvers<CommandReceipt | Closed>();
      if (closed) return Promise.resolve<CommandReceipt | Closed>(closed);
      waiting.set(commandId, answer.resolve);
      post({ kind: "signedRequest", ...common, sequence: ++sequence, commandId, method, payload });
      return answer.promise;
    },
    close() {
      socket.close();
    },
  };
}

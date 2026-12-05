import { createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import * as v from "valibot";
import WebSocket from "ws";
import {
  businessSocketTarget,
  canonicalJson,
  DEFAULT_DEVICE_PERMISSIONS,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  P256PublicKeySchema,
  PairingRequestIdSchema,
} from "@kraka/protocol";

export type PageDevice = {
  deviceId: string;
  keyId: string;
  publicKey: string;
  privateKey: KeyObject;
};

export function pageDevice(): PageDevice {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const { x, y } = createPublicKey(privateKey).export({ format: "jwk" });
  return {
    deviceId: v.parse(DeviceIdSchema, crypto.randomUUID()),
    keyId: v.parse(DeviceKeyIdSchema, crypto.randomUUID()),
    publicKey: v.parse(
      P256PublicKeySchema,
      Buffer.concat([
        Buffer.from([4]),
        Buffer.from(x ?? "", "base64url"),
        Buffer.from(y ?? "", "base64url"),
      ]).toString("base64url"),
    ),
    privateKey,
  };
}

export function signedFrame<T extends object>(body: T, key: KeyObject) {
  return {
    ...body,
    signature: sign("sha256", Buffer.from(canonicalJson(body)), {
      key,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url"),
  };
}

export class UpgradeRefused extends Error {
  constructor(readonly status: number) {
    super(`The upgrade was refused with ${status}`);
  }
}

type Frame = Record<string, unknown> & { kind: string };
type Hello = Frame & {
  identity: { id: string };
  connectionId: string;
  challengeId: string;
  challenge: string;
  protocolVersion: { major: number; minor: number };
};

export type PageSocket = Awaited<ReturnType<typeof openPageSocket>>;

export async function openPageSocket(
  endpoint: string,
  options: { origin?: string; invite?: string; ca?: string; protocol?: string } = {},
) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const url =
    endpoint.replace(/^http/, "ws").replace(/\/$/, "") +
    businessSocketTarget(nonce, options.invite);
  const socket = new WebSocket(url, options.protocol ? [options.protocol] : [], {
    ...(options.origin === undefined ? {} : { origin: options.origin }),
    ...(options.ca === undefined ? {} : { ca: options.ca }),
  });
  const queue: Frame[] = [];
  const waiting: ((frame: Frame | null) => void)[] = [];
  const closed = Promise.withResolvers<number>();
  socket.on("message", (data) => {
    const frame = JSON.parse(String(data)) as Frame;
    const wake = waiting.shift();
    if (wake) wake(frame);
    else queue.push(frame);
  });
  socket.on("close", (code) => {
    closed.resolve(code);
    for (const wake of waiting.splice(0)) wake(null);
  });
  const opened = Promise.withResolvers<void>();
  socket.on("unexpected-response", (_request, response) => {
    opened.reject(new UpgradeRefused(response.statusCode ?? 0));
    socket.terminate();
  });
  socket.on("error", (error) => opened.reject(error));
  socket.on("open", () => opened.resolve());
  await opened.promise;
  async function next(): Promise<Frame | null> {
    const queued = queue.shift();
    if (queued) return queued;
    if (socket.readyState !== WebSocket.OPEN) return null;
    return new Promise((resolve) => waiting.push(resolve));
  }
  const first = await next();
  if (first?.kind !== "server.hello") throw Error("Expected server.hello");
  const hello = first as Hello;
  let sequence = 0;
  return {
    hello,
    nonce,
    closed: closed.promise,
    next,
    send(frame: object) {
      socket.send(JSON.stringify(frame));
    },
    authenticate(device: Pick<PageDevice, "deviceId" | "keyId" | "privateKey">, minor: number) {
      socket.send(
        JSON.stringify(
          signedFrame(
            {
              kind: "client.authenticate",
              protocolVersion: { major: 1, minor },
              environmentId: hello.identity.id,
              connectionId: hello.connectionId,
              challengeId: hello.challengeId,
              challenge: hello.challenge,
              clientNonce: nonce,
              signer: { kind: "device", deviceId: device.deviceId, keyId: device.keyId },
              sequence: ++sequence,
              features: [],
              method: "session.authenticate",
            },
            device.privateKey,
          ),
        ),
      );
    },
    request(
      device: Pick<PageDevice, "deviceId" | "keyId" | "privateKey">,
      minor: number,
      method: string,
      payload: unknown,
    ) {
      socket.send(
        JSON.stringify(
          signedFrame(
            {
              kind: "signedRequest",
              protocolVersion: { major: 1, minor },
              environmentId: hello.identity.id,
              connectionId: hello.connectionId,
              challengeId: hello.challengeId,
              challenge: hello.challenge,
              signer: { kind: "device", deviceId: device.deviceId, keyId: device.keyId },
              sequence: ++sequence,
              commandId: crypto.randomUUID(),
              method,
              payload,
            },
            device.privateKey,
          ),
        ),
      );
    },
    applyForPairing(device: PageDevice, inviteId: string, label = "Page on another machine") {
      const requestId = v.parse(PairingRequestIdSchema, crypto.randomUUID());
      socket.send(
        JSON.stringify({
          kind: "pairing.request",
          environmentId: hello.identity.id,
          inviteId,
          requestId,
          deviceId: device.deviceId,
          publicKey: device.publicKey,
          target: { kind: "environment", environmentId: hello.identity.id },
          requestedPermissions: [...DEFAULT_DEVICE_PERMISSIONS],
          label,
        }),
      );
      return requestId;
    },
    sendExchange(device: PageDevice, challenge: Frame, inviteId: string) {
      socket.send(
        JSON.stringify(
          signedFrame(
            {
              kind: "pairing.exchange",
              method: "pairing.exchange",
              protocolVersion: { major: 1, minor: 0 },
              environmentId: hello.identity.id,
              inviteId,
              requestId: challenge.requestId,
              claimId: challenge.claimId,
              deviceId: device.deviceId,
              deviceKeyId: device.keyId,
              publicKey: device.publicKey,
              challengeId: challenge.challengeId,
              challenge: challenge.challenge,
              sequence: 1,
            },
            device.privateKey,
          ),
        ),
      );
    },
    close() {
      socket.close();
    },
  };
}

import type { KeyObject } from "node:crypto";
import type { CommandReceipt } from "@kraka/protocol";
import { deviceSigner, signedBy } from "./local-writer";

// A device's control session on an identity port: the session the port keeps itself, as opposed
// to the thread sockets it hands to a writer. Frames are plain JSON, the protocol minor is 0, and
// the only two features are the transport's own.

type Closed = { kind: "closed"; code: number };

/**
 * Opens a control session as the owner device and authenticates it. `send` resolves with the
 * receipt, or with the code the port closed the socket on.
 */
export async function controlSession(origin: string, key: KeyObject) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const socket = new WebSocket(`${origin.replace(/^http/, "ws")}/ws?nonce=${nonce}`);
  const waiting = new Map<string, (answer: CommandReceipt | Closed) => void>();
  const kinds = new Map<string, (message: Record<string, unknown>) => void>();
  let closed: Closed | null = null;
  const failed = Promise.withResolvers<never>();
  failed.promise.catch(() => {});
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    const receipt = waiting.get(message.commandId);
    if (receipt && ["accepted", "rejected", "programError"].includes(message.kind)) {
      waiting.delete(message.commandId);
      receipt(message);
      return;
    }
    const expected = kinds.get(message.kind);
    kinds.delete(message.kind);
    expected?.(message);
  });
  socket.addEventListener("close", (event) => {
    closed = { kind: "closed", code: event.code };
    failed.reject(Error(`Control session closed with ${event.code}`));
    for (const resolve of waiting.values()) resolve(closed);
    waiting.clear();
  });
  const next = (kind: string) => {
    const arrived = Promise.withResolvers<Record<string, unknown>>();
    kinds.set(kind, arrived.resolve);
    return Promise.race([arrived.promise, failed.promise]);
  };
  const hello = (await next("server.hello")) as {
    identity: { id: string };
    connectionId: string;
    challengeId: string;
    challenge: string;
  };
  const common = {
    protocolVersion: { major: 1, minor: 0 },
    environmentId: hello.identity.id,
    connectionId: hello.connectionId,
    challengeId: hello.challengeId,
    challenge: hello.challenge,
    signer: deviceSigner,
  };
  let sequence = 0;
  const configured = next("session.configuration");
  socket.send(
    JSON.stringify(
      signedBy(
        {
          kind: "client.authenticate",
          ...common,
          clientNonce: nonce,
          sequence: ++sequence,
          features: ["strictSchemas", "signedRequests"],
          method: "session.authenticate",
        },
        key,
      ),
    ),
  );
  await configured;
  return {
    send(method: string, payload: unknown, commandId: string = crypto.randomUUID()) {
      const answer = Promise.withResolvers<CommandReceipt | Closed>();
      if (closed) return Promise.resolve<CommandReceipt | Closed>(closed);
      waiting.set(commandId, answer.resolve);
      socket.send(
        JSON.stringify(
          signedBy(
            { kind: "signedRequest", ...common, sequence: ++sequence, commandId, method, payload },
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

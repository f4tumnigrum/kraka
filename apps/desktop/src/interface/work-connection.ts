import * as v from "valibot";
import {
  canonicalJson,
  ClientAuthenticationSchema,
  ControlMessageSchema,
  decodeFrame,
  PrivateSecretRequestSchema,
  PROTOCOL_FEATURES,
  SignedRequestSchema,
  SubscriptionIdSchema,
  wireBytes,
  type PrivateSecretRequest,
  type RoundLiveFrame,
  type Route,
  type SyncCursor,
  type TransportFrame,
  type WireMessage,
} from "@kraka/protocol";
import { verifyP256 } from "@kraka/protocol/web-crypto";
import {
  selectRoute,
  ThreadReplica,
  type RouteDial,
  type SessionSnapshot,
  type ThreadCache,
  type ThreadCacheStore,
  type ThreadInstallation,
} from "@kraka/client-runtime";
import type { DeviceKey } from "../device-key";

export interface WorkSocket {
  readonly send: (data: WireMessage) => void;
  readonly close: (code: number) => void;
}

export type WorkSocketFactory = (
  url: string,
  events: {
    readonly message: (data: WireMessage) => void;
    readonly closed: (code?: number) => void;
  },
) => WorkSocket;

export interface ReplicaEvents {
  readonly ready: (replica: ThreadReplica) => void;
  readonly opened: (installation: ThreadInstallation) => void;
  readonly receipt: () => void;
  readonly staleBase: () => void;
  readonly installed: (head: SyncCursor) => void;
  readonly received: (kind: string, message: unknown) => void;
  readonly live: (frame: RoundLiveFrame) => void;
}

type SecretPayload = PrivateSecretRequest["payload"];

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const utf8 = {
  encode: (text: string) => encoder.encode(text),
  decode: (bytes: Uint8Array) => decoder.decode(bytes),
};

export const webSocketFactory: WorkSocketFactory = (url, events) => {
  const socket = new WebSocket(url, "kraka.thread.v1");
  socket.binaryType = "arraybuffer";
  socket.onmessage = ({ data }) => {
    events.message(typeof data === "string" ? data : new Uint8Array(data as ArrayBuffer));
  };
  socket.onclose = ({ code }) => events.closed(code);
  socket.onerror = () => events.closed();
  return {
    send: (data) => socket.send(data),
    close: (code) => socket.close(code === 1000 || (code >= 3000 && code <= 4999) ? code : 4000),
  };
};

export function openWorkConnection(input: {
  readonly key: DeviceKey;
  readonly routes: readonly Route[];
  readonly store: ThreadCacheStore;
  readonly read: () => ThreadCache;
  readonly socket: WorkSocketFactory;
  readonly snapshot: (snapshot: SessionSnapshot) => void;
  readonly events: ReplicaEvents;
}) {
  const { registration } = input.key;
  let phase: SessionSnapshot = { generation: 1, phase: "opening" };
  let active: ThreadReplica | null = null;
  let authorization: Extract<SessionSnapshot, { phase: "sendable" }>["authorization"] | null = null;
  let closed = false;
  const sockets = new Map<string, ThreadReplica>();
  const secrets = new WeakMap<ThreadReplica, (payload: SecretPayload) => Promise<unknown>>();
  const set = (next: SessionSnapshot) => {
    phase = next;
    if (!closed) input.snapshot(next);
  };
  const mine = (replica: ThreadReplica | undefined) => !closed && !!replica && active === replica;

  const dial: RouteDial = (url, receive) => {
    let first: Extract<TransportFrame, { lane: "control" }> | undefined;
    let size = 0;
    let replica: ThreadReplica | undefined;
    let ended = false;
    const dispose = () => {
      ended = true;
      if (!replica) return;
      sockets.delete(replica.hello.connectionId);
      replica.close();
      if (active === replica) active = null;
    };
    const socket = input.socket(url, {
      message(wire) {
        if (ended) return;
        try {
          if (replica) {
            replica.peer.input(wire);
            replica.peer.pump();
            return;
          }
          const frame = decodeFrame(wire, utf8);
          if (
            first ||
            frame.lane !== "control" ||
            frame.message.kind !== "server.hello" ||
            frame.epoch !== frame.message.connectionId
          )
            throw Error("Invalid thread hello");
          first = frame;
          size = wireBytes(wire, utf8);
          receive({ kind: "frame", value: frame.message });
        } catch {
          socket.close(4000);
        }
      },
      closed(code) {
        if (ended) return;
        dispose();
        receive(code === undefined ? { kind: "closed" } : { kind: "closed", code });
      },
    });
    return {
      close(code) {
        dispose();
        socket.close(code);
      },
      send(raw) {
        if (replica) {
          const control = v.parse(ControlMessageSchema, raw);
          if (control.kind !== "transport.probe" && control.kind !== "transport.echo")
            throw Error("Unexpected route control");
          replica.peer.control(control);
          replica.peer.pump();
          return;
        }
        const auth = v.parse(ClientAuthenticationSchema, raw);
        if (first?.message.kind !== "server.hello") throw Error("Missing verified hello");
        const hello = first.message;
        let sequence = auth.sequence;
        const signed = async (method: string, payload: unknown, commandId?: string) => {
          if (ended || closed) throw Error("Thread disconnected");
          const fields = {
            kind: "signedRequest" as const,
            protocolVersion: auth.protocolVersion,
            environmentId: auth.environmentId,
            connectionId: hello.connectionId,
            challenge: hello.challenge,
            challengeId: hello.challengeId,
            signer: auth.signer,
            method,
            payload,
            commandId: commandId ?? crypto.randomUUID(),
            sequence: ++sequence,
          };
          const signature = await input.key.sign(canonicalJson(fields));
          if (ended || closed) throw Error("Thread disconnected");
          return { ...fields, signature };
        };
        const created: ThreadReplica = new ThreadReplica(
          hello,
          { ...auth, principal: registration.principal },
          {
            utf8,
            now: () => performance.now(),
            write(wire) {
              socket.send(wire);
              return 1;
            },
          },
          {
            store: input.store,
            read: input.read,
            id: () => v.parse(SubscriptionIdSchema, crypto.randomUUID()),
            handshake(message) {
              receive({ kind: "frame", value: message });
            },
            sign: async (method, payload, commandId) =>
              v.parse(SignedRequestSchema, await signed(method, payload, commandId)),
            opened(installation) {
              if (mine(created)) input.events.opened(installation);
            },
            receipt() {
              if (mine(created)) input.events.receipt();
            },
            staleBase() {
              if (mine(created)) input.events.staleBase();
            },
            installed(head) {
              if (mine(created)) input.events.installed(head);
            },
            received(kind, message) {
              if (kind === "transport.echo") receive({ kind: "frame", value: message });
              else if (mine(created)) input.events.received(kind, message);
            },
            live(frame) {
              if (mine(created)) input.events.live(frame);
            },
          },
        );
        replica = created;
        secrets.set(created, (payload) => signed("todo.submitSecret", payload));
        sockets.set(hello.connectionId, created);
        void created.ready.catch(() => {
          if (!ended) socket.close(4000);
        });
        created.authenticate(first, size, auth);
      },
    };
  };

  const selector = selectRoute({
    expectedIdentity: registration.identity,
    orderedRoutes: input.routes,
    activeEpoch: 1,
    clock: {
      nowMilliseconds: () => performance.now(),
      utcMilliseconds: Date.now,
      after(ms, run) {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
    },
    random: { bytes: (count) => crypto.getRandomValues(new Uint8Array(count)) },
    verify: verifyP256,
    dial,
    features: [...PROTOCOL_FEATURES],
    credentials: {
      identity: registration.identity,
      principal: registration.principal,
      signer: { kind: "device", keyId: registration.keyId, deviceId: registration.deviceId },
      sign: input.key.sign,
    },
    observe(event) {
      if (closed) return;
      if (event.kind === "authorized") authorization = event.authorized;
      if (event.kind === "disconnected") {
        active = null;
        authorization = null;
        set({ generation: phase.generation + 1, phase: "opening" });
      }
      if (event.kind === "route" && event.status.kind === "unavailable" && active === null)
        set({
          generation: phase.generation,
          phase: "failed",
          failure: { stage: "route", reason: event.status.reason },
        });
      if (event.kind === "diagnostic")
        set({
          generation: phase.generation,
          phase: "failed",
          failure: { stage: "route", diagnostic: event.diagnostic },
        });
      if (event.kind !== "sender" || authorization === null) return;
      const replica = sockets.get(event.hello.connectionId);
      if (!replica) return;
      active = replica;
      set({
        generation: event.epoch,
        phase: "sendable",
        routeId: event.routeId,
        identity: event.hello.identity,
        connectionId: event.hello.connectionId,
        authorization,
        configuration: event.configuration,
      });
      void replica.ready
        .then(() => {
          if (mine(replica)) input.events.ready(replica);
        })
        .catch(() => undefined);
    },
  });

  return {
    snapshot: () => phase,
    replica: () => (phase.phase === "sendable" ? active : null),
    foreground: () => selector.foreground(),
    async signSecret(replica: ThreadReplica, payload: SecretPayload) {
      const sign = secrets.get(replica);
      if (!sign || !mine(replica)) throw Error("Thread disconnected");
      return v.parse(PrivateSecretRequestSchema, await sign(payload));
    },
    close() {
      if (closed) return;
      closed = true;
      active = null;
      selector.close();
    },
  };
}

export type WorkConnection = ReturnType<typeof openWorkConnection>;

import * as v from "valibot";
import {
  base64url,
  canonicalJson,
  decodeFrame,
  encodeFrame,
  ServerHelloSchema,
  SessionAuthorizedSchema,
  SessionConfigurationSchema,
  TRANSPORT_LIMITS,
  wireBytes,
  type ControlMessage,
  type EnvironmentIdentity,
  type PermissionItem,
  type ServerHello,
  type SignedRequest,
  type SyncCursor,
  type TransportFrame,
  type WireMessage,
} from "@kraka/protocol";
import type { BrowserSocketFactory } from "../src/control-socket";
import type { WorkSocketFactory } from "../src/work-link";

export const origin = "http://127.0.0.1:4100";

type Key = string;
type Store = { keyPath: string | readonly string[] | undefined; data: Map<Key, unknown> };
type Database = { stores: Map<string, Store> };

class Request<T> {
  result: T | undefined = undefined;
  error: unknown = null;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onupgradeneeded: (() => void) | null = null;
  onblocked: (() => void) | null = null;
}

function keyOf(store: Store, value: unknown, key: unknown): Key {
  if (key !== undefined) return JSON.stringify(key);
  const read = (path: string) =>
    path.split(".").reduce<unknown>((at, part) => (at as Record<string, unknown>)[part], value);
  const path = store.keyPath;
  if (path === undefined) throw Error("No key");
  return JSON.stringify(typeof path === "string" ? read(path) : path.map(read));
}

class Transaction {
  oncomplete: (() => void) | null = null;
  onabort: (() => void) | null = null;
  error: unknown = null;
  private pending = 0;
  private done = false;
  constructor(private readonly database: Database) {
    this.check();
  }
  objectStore(name: string) {
    const store = this.database.stores.get(name);
    if (!store) throw Error(`No store ${name}`);
    return {
      get: (key: unknown) => this.request(() => store.data.get(JSON.stringify(key))),
      put: (value: unknown, key?: unknown) =>
        this.request(() => {
          store.data.set(keyOf(store, value, key), value);
        }),
      add: (value: unknown, key?: unknown) =>
        this.request(() => {
          const at = keyOf(store, value, key);
          if (store.data.has(at)) throw Error("ConstraintError");
          store.data.set(at, value);
        }),
      delete: (key: unknown) =>
        this.request(() => {
          store.data.delete(JSON.stringify(key));
        }),
      getAllKeys: () => this.request(() => [...store.data.keys()].map((key) => JSON.parse(key))),
    };
  }
  abort() {
    if (this.done) return;
    this.done = true;
    this.error ??= Error("Aborted");
    this.onabort?.();
  }
  private request<T>(run: () => T) {
    const request = new Request<T>();
    this.pending += 1;
    setTimeout(() => {
      this.pending -= 1;
      if (this.done) return;
      try {
        request.result = run();
        request.onsuccess?.();
      } catch (error) {
        request.error = error;
        request.onerror?.();
        this.abort();
      }
      this.check();
    }, 0);
    return request;
  }
  private check() {
    setTimeout(() => {
      if (this.pending > 0 || this.done) return;
      this.done = true;
      this.oncomplete?.();
    }, 0);
  }
}

function memoryIndexedDb() {
  const databases = new Map<string, Database>();
  return {
    open(name: string) {
      const request = new Request<unknown>();
      setTimeout(() => {
        const known = databases.get(name);
        const database: Database = known ?? { stores: new Map() };
        databases.set(name, database);
        request.result = {
          createObjectStore(store: string, options?: { keyPath?: string | readonly string[] }) {
            database.stores.set(store, { keyPath: options?.keyPath, data: new Map() });
          },
          transaction: () => new Transaction(database),
          close: () => undefined,
        };
        if (!known) request.onupgradeneeded?.();
        request.onsuccess?.();
      }, 0);
      return request;
    },
  };
}

type LockWork<T> = (lock: { name: string } | null) => Promise<T> | T;

function memoryLocks() {
  const chains = new Map<string, Promise<unknown>>();
  const held = new Set<string>();
  return {
    request<T>(
      name: string,
      second: LockWork<T> | { ifAvailable?: boolean },
      third?: LockWork<T>,
    ): Promise<T> {
      const work = typeof second === "function" ? second : third;
      if (work === undefined) throw Error("No lock callback");
      if (typeof second !== "function" && second.ifAvailable && held.has(name))
        return Promise.resolve(work(null));
      held.add(name);
      const run = (chains.get(name) ?? Promise.resolve()).then(() => work({ name }));
      const settled = run.catch(() => undefined).finally(() => held.delete(name));
      chains.set(name, settled);
      return run;
    },
  };
}

export function installBrowser(page = origin) {
  Object.assign(globalThis, {
    location: { origin: page, href: `${page}/`, protocol: new URL(page).protocol, hash: "" },
    window: { isSecureContext: true },
    isSecureContext: true,
    indexedDB: memoryIndexedDb(),
  });
  Object.assign(globalThis.navigator, { locks: memoryLocks() });
}

const utf8 = {
  encode: (text: string) => new TextEncoder().encode(text),
  decode: (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
};

const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

export const granted: PermissionItem[] = [
  "thread.view",
  "thread.send",
  "thread.reply",
  "term.view",
  "term.input",
  "workspace.change",
  "settings.change",
  "access.give",
  "owner.decide",
];

type Scope = SyncCursor["scope"];
const workingOnly = new Set(["settings.change", "access.give"]);
function offered(request: Record<string, unknown> | null): unknown {
  const wanted = request?.requestedPermissions;
  const target = request?.target as { kind?: string } | undefined;
  return target?.kind === "environment" && Array.isArray(wanted)
    ? wanted.filter((permission) => !workingOnly.has(String(permission)))
    : wanted;
}
type Content = (through: SyncCursor) => readonly unknown[];
type Signed = Extract<ControlMessage, { kind: "signedRequest" }>;

export class FakeEnvironment {
  identity!: EnvironmentIdentity;
  version = { major: 1, minor: 10 };
  down = false;
  inviteDead = false;
  machineLabel: string | null = null;
  readonly dialed: string[] = [];
  private id = "studio";
  principals = new Map<string, { kind: "device"; id: string; deviceId: string; ownerId: string }>();
  readonly requests: Signed[] = [];
  readonly content = new Map<string, Content>();
  readonly answers = new Map<string, (request: Signed) => unknown>();
  pairingRequest: Record<string, unknown> | null = null;
  keyLifetimeMs = 30 * 86_400_000;
  readonly signers: string[] = [];
  readonly rejecting = new Map<string, string>();
  private key!: CryptoKey;
  private pairingReply: ((message: unknown) => void) | null = null;
  private passes = 0;
  private readonly sockets = new Set<() => void>();
  private readonly controls = new Set<(message: ControlMessage) => void>();

  static async create(id = "studio") {
    const environment = new FakeEnvironment();
    environment.id = id;
    await environment.rotate();
    return environment;
  }

  async rotate() {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
      "sign",
      "verify",
    ]);
    this.key = pair.privateKey;
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    this.identity = {
      id: this.id,
      publicKey: base64url(raw),
      keyVersion: 1,
    } as EnvironmentIdentity;
  }

  get invite() {
    return `${origin}/#${new URLSearchParams({
      environmentId: this.identity.id,
      publicKey: this.identity.publicKey,
      keyVersion: String(this.identity.keyVersion),
      projectId: "project",
      inviteId: "invite-1",
    })}`;
  }

  linkedInvite(at: string, inviteId = "0b7e6f1d-2a40-4c3a-9c55-0d5c2b7e9a11") {
    return `${at}/#environmentId=${encodeURIComponent(this.identity.id)}&publicKey=${this.identity.publicKey}&keyVersion=${this.identity.keyVersion}&inviteId=${inviteId}`;
  }

  async hello(nonce: string): Promise<ServerHello> {
    const fields = {
      kind: "server.hello",
      connectionId: crypto.randomUUID(),
      challengeId: crypto.randomUUID(),
      challenge: random(),
      clientNonce: nonce,
      protocolVersion: this.version,
      features: [
        "strictSchemas",
        "signedRequests",
        "objectReplacementSync",
        "perStreamFlowControl",
        "binaryContentChunks",
        "queueEditing",
        "timelineItems",
      ],
      identity: this.identity,
    };
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      this.key,
      utf8.encode(canonicalJson(fields)),
    );
    return v.parse(ServerHelloSchema, {
      ...fields,
      identityProof: base64url(new Uint8Array(signature)),
    });
  }

  handshake(hello: ServerHello, auth: Record<string, unknown>) {
    const signer = auth.signer as { deviceId: string; keyId: string };
    this.signers.push(signer.keyId);
    const refusal = this.rejecting.get(signer.keyId);
    if (refusal !== undefined) return [{ kind: "session.rejected", reason: refusal }];
    const principal = this.principals.get(signer.deviceId);
    if (!principal) return [];
    const authorized = v.parse(SessionAuthorizedSchema, {
      kind: "session.authorized",
      connectionId: hello.connectionId,
      environmentId: hello.identity.id,
      environmentSessionId: `session-${hello.connectionId}`,
      principal,
      signer: auth.signer,
      authorizedAt: Date.now(),
      protocolVersion: auth.protocolVersion,
      features: auth.features,
    });
    const configuration = v.parse(SessionConfigurationSchema, {
      kind: "session.configuration",
      connectionId: hello.connectionId,
      environmentSessionId: `session-${hello.connectionId}`,
      environment: { id: hello.identity.id, version: "1" },
      version: "1",
      executors: [],
      transportLimits: TRANSPORT_LIMITS,
      ...(this.machineLabel === null ? {} : { machineLabel: this.machineLabel }),
    });
    return [authorized, configuration];
  }

  requested(): unknown {
    return this.pairingRequest?.requestId;
  }

  approve() {
    const request = this.pairingRequest;
    if (!request || !this.pairingReply) throw Error("No pairing to approve");
    this.pairingReply({
      kind: "pairing.challenge",
      requestId: request.requestId,
      claimId: "claim-1",
      challengeId: "challenge-1",
      challenge: random(),
    });
  }

  endControl: (code: number) => void = () => undefined;

  closedControls = 0;

  reject(reason: string) {
    const request = this.pairingRequest;
    if (!request || !this.pairingReply) throw Error("No pairing to reject");
    this.pairingReply({ kind: "pairing.rejected", requestId: request.requestId, reason });
  }

  control(): BrowserSocketFactory {
    return (url, receive) => {
      this.dialed.push(url);
      const nonce = new URL(url).searchParams.get("nonce") ?? "";
      let open = true;
      if (this.down || (this.inviteDead && new URL(url).searchParams.has("invite"))) {
        setTimeout(() => receive({ kind: "close", code: 1006, reason: "" }), 0);
        return { send: () => undefined, close: () => undefined };
      }
      let hello: ServerHello | null = null;
      const reply = (message: unknown) => {
        const data = JSON.stringify(message);
        setTimeout(() => {
          if (open) receive({ kind: "message", data });
        }, 0);
      };
      this.endControl = (code) => {
        if (!open) return;
        open = false;
        setTimeout(() => receive({ kind: "close", code, reason: "" }), 0);
      };
      void this.hello(nonce).then((made) => {
        hello = made;
        reply(made);
      });
      return {
        send: (data) => {
          const message = JSON.parse(String(data)) as Record<string, unknown>;
          if (message.kind === "pairing.request") {
            this.pairingRequest = message;
            this.pairingReply = reply;
            reply({
              kind: "pairing.pending",
              inviteId: message.inviteId,
              environmentId: message.environmentId,
              deviceId: message.deviceId,
              publicKey: message.publicKey,
              target: message.target,
              permissions: offered(message),
              requestId: message.requestId,
              confirmationCode: "424242",
            });
          } else if (message.kind === "pairing.exchange") {
            const principal = {
              kind: "device" as const,
              id: "person-browser",
              deviceId: String(message.deviceId),
              ownerId: "person-owner",
            };
            this.principals.set(principal.deviceId, principal);
            reply({
              kind: "pairing.completed",
              requestId: message.requestId,
              principal,
              deviceKey: {
                id: message.deviceKeyId,
                deviceId: message.deviceId,
                publicKey: message.publicKey,
                state: { kind: "usable", expiresAt: Date.now() + this.keyLifetimeMs },
              },
              permissions: offered(this.pairingRequest),
            });
          } else if (message.kind === "client.authenticate" && hello) {
            for (const answer of this.handshake(hello, message)) reply(answer);
          }
        },
        close: () => {
          if (open) this.closedControls += 1;
          open = false;
        },
      };
    };
  }

  drop() {
    for (const close of [...this.sockets]) close();
  }

  thread(): WorkSocketFactory {
    return (url, events) => {
      const nonce = new URL(url).searchParams.get("nonce") ?? "";
      let open = true;
      let hello: ServerHello | null = null;
      let controlOffset = 0;
      const offsets = new Map<number, number>();
      const staged = new Map<number, { length: number; received: number; chunks: Uint8Array[] }>();
      const close = () => {
        if (!open) return;
        open = false;
        this.sockets.delete(close);
        this.controls.delete(control);
        setTimeout(() => events.closed(1006), 0);
      };
      this.sockets.add(close);
      const write = (frame: TransportFrame) => {
        if (!open) return;
        const wire = encodeFrame(frame, utf8);
        if (frame.lane === "control") controlOffset += wireBytes(wire, utf8);
        else if (frame.lane === "data")
          offsets.set(frame.streamId, (offsets.get(frame.streamId) ?? 0) + wireBytes(wire, utf8));
        setTimeout(() => {
          if (open) events.message(wire);
        }, 0);
      };
      const control = (message: ControlMessage) => {
        if (!hello) return;
        write({
          lane: "control",
          streamId: 0,
          epoch: hello.connectionId,
          offsetBytes: controlOffset,
          message,
        });
      };
      this.controls.add(control);
      const data = (streamId: number, message: unknown) => {
        if (!hello) return;
        write({
          lane: "data",
          epoch: hello.connectionId,
          streamId,
          offsetBytes: offsets.get(streamId) ?? 0,
          message,
        } as TransportFrame);
      };
      if (this.down) close();
      else
        void this.hello(nonce).then((made) => {
          hello = made;
          write({
            lane: "control",
            streamId: 0,
            epoch: made.connectionId,
            offsetBytes: 0,
            message: made,
          });
        });
      return {
        send: (wire: WireMessage) => {
          if (!open || !hello) return;
          const frame = decodeFrame(wire, utf8);
          if (frame.lane === "data" && "payload" in frame) {
            const part = staged.get(frame.streamId);
            if (!part) return;
            part.chunks.push(frame.payload.slice());
            part.received += frame.payload.length;
            if (part.received < part.length) return;
            staged.delete(frame.streamId);
            const bytes = new Uint8Array(part.length);
            let at = 0;
            for (const chunk of part.chunks) {
              bytes.set(chunk, at);
              at += chunk.length;
            }
            const request = JSON.parse(utf8.decode(bytes)) as Signed;
            this.handle(request, control, data);
            return;
          }
          if (frame.lane !== "control") return;
          const message = frame.message;
          if (message.kind === "client.authenticate")
            for (const answer of this.handshake(hello, message)) control(answer);
          else if (message.kind === "transport.content")
            staged.set(message.streamId, { length: message.byteLength, received: 0, chunks: [] });
          else if (message.kind === "signedRequest") this.handle(message, control, data);
        },
        close,
      };
    };
  }

  private handle(
    request: Signed,
    control: (message: ControlMessage) => void,
    data: (streamId: number, message: unknown) => void,
  ) {
    this.requests.push(request);
    const accept = (result: unknown) =>
      control({ kind: "accepted", commandId: request.commandId, result } as ControlMessage);
    if (
      request.method === "subscription.openList" ||
      request.method === "subscription.openThread"
    ) {
      const { streamId, subscriptionId, after } = request.payload;
      const scope: Scope =
        request.method === "subscription.openList"
          ? { kind: "list", projectId: request.payload.projectId }
          : { kind: "thread", threadId: request.payload.threadId };
      accept({ kind: "subscriptionOpened", subscriptionId, streamId, permissions: granted });
      const content = this.content.get(canonicalJson(scope));
      if (!content) return;
      this.passes += 1;
      const through = {
        environmentId: this.identity.id,
        databaseGeneration: "db",
        visibilityGeneration: "owner",
        scope,
        shapeVersion:
          request.method === "subscription.openList" ? request.payload.windowShapeVersion : 1,
        through: String(Number(after?.through ?? 0) + 10 + this.passes),
      } as SyncCursor;
      const passId = `pass-${this.passes}`;
      control({
        kind: "subscription.begin",
        subscriptionId,
        passId,
        base: after,
        through,
        mode: after ? "merge" : "replace",
      } as ControlMessage);
      const changes = content(through);
      const pages = Math.max(1, Math.ceil(changes.length / 2));
      for (let pageNumber = 0; pageNumber < pages; pageNumber += 1)
        data(streamId, {
          kind: "subscription.page",
          subscriptionId,
          passId,
          through,
          pageNumber,
          pageCount: pages,
          changes: changes.slice(pageNumber * 2, pageNumber * 2 + 2),
        });
      control({
        kind: "subscription.seal",
        subscriptionId,
        passId,
        cursor: through,
        pages,
      } as ControlMessage);
      return;
    }
    const answer = this.answers.get(request.method);
    if (answer) {
      const reply = answer(request);
      if (reply !== undefined)
        control({ ...(reply as object), commandId: request.commandId } as ControlMessage);
      return;
    }
    accept({ kind: "actionAccepted" });
  }

  notify(message: ControlMessage) {
    for (const control of this.controls) control(message);
  }

  of(method: SignedRequest["method"]): Signed[] {
    return this.requests.filter((request) => request.method === method);
  }
}

export async function until(check: () => boolean | Promise<boolean>, label: string): Promise<void> {
  const deadline = Date.now() + 4000;
  while (!(await check())) {
    if (Date.now() > deadline) throw Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

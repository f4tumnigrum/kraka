import * as v from "valibot";
import {
  base64url,
  canonicalJson,
  CommandIdSchema,
  decodeFrame,
  SignedRequestSchema,
  SubscriptionIdSchema,
  TerminalAttachSchema,
  type CommandId,
  type CommandReceipt,
  type ServerHello,
  type TerminalGrid,
  type TerminalOffset,
  type TerminalSession,
  type WireMessage,
} from "@kraka/protocol";
import { verifyP256 } from "@kraka/protocol/web-crypto";
import {
  readTerminalInput,
  selectBrowserRoute,
  SubscriptionSession,
  type TerminalInputReading,
  type TerminalUpdate,
} from "@kraka/client-runtime";
import type { BrowserSessionInput } from "./platform";
import { createBrowserPlatform, readBrowserCatalog } from "./storage";

const encoder = new TextEncoder();
const utf8 = {
  encode: (s: string) => encoder.encode(s),
  decode: (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(b),
};
type Attach = v.InferOutput<typeof TerminalAttachSchema>;
function signal() {
  let resolve = () => {},
    reject = (_: Error) => {};
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  // A late socket close after a settled attach must not surface as an unhandled rejection.
  promise.catch(() => {});
  return { promise, resolve, reject };
}
export type BrowserTerminalView = {
  /** The last session the environment confirmed, with the grid the shell really has. */
  session: TerminalSession | null;
  /** Text decoded from installed output only. Keys typed here appear when the shell's echo is installed. */
  text: string;
  /** The next byte this device has not installed. A later attach resumes here. */
  next: TerminalOffset;
  lease: CommandId | null;
  inputs: Record<string, TerminalInputReading>;
  ended: string | null;
};

/** Watch one shell generation from this page and sign input with the device key registered for its origin. */
export async function openBrowserTerminal(
  input: BrowserSessionInput,
  open: Pick<Attach, "threadId" | "terminalId" | "generation" | "grid"> & {
    after?: TerminalOffset | string;
  },
) {
  const { page } = createBrowserPlatform(input.credentials, input.socketFactory);
  const actual = page();
  if (
    location.origin !== input.pageOrigin ||
    input.credentials.origin !== actual.origin ||
    input.credentials.environmentId !== input.expectedIdentity.id
  )
    throw Error("Wrong origin or environment");
  const selection = selectBrowserRoute(
    {
      actualOrigin: actual.origin,
      pageOrigin: input.pageOrigin,
      secureContext: actual.secureContext,
      subtleAvailable: actual.subtleAvailable,
      expectedIdentity: input.expectedIdentity,
      selectedEnvironmentId: input.expectedIdentity.id,
      catalog: await readBrowserCatalog(),
      offeredCatalog: input.routeCatalog,
      generation: 0,
    },
    URL,
  );
  if (selection.kind !== "selected") throw Error(selection.reason);
  const discovery = await input.credentials.discover(input.expectedIdentity.id);
  if (
    discovery.kind !== "available" ||
    discovery.registration.kind !== "registered" ||
    canonicalJson(discovery.registration.identity) !== canonicalJson(input.expectedIdentity)
  )
    throw Error("Registration unavailable");
  const reg = discovery.registration;
  const signer = { kind: "device" as const, deviceId: reg.deviceId, keyId: reg.keyId };
  const sign = (canonical: string) => input.credentials.sign(reg.keyId, encoder.encode(canonical));
  const attach = v.parse(TerminalAttachSchema, {
    threadId: open.threadId,
    terminalId: open.terminalId,
    generation: open.generation,
    grid: open.grid,
    after: open.after ?? "0",
    subscriptionId: v.parse(SubscriptionIdSchema, crypto.randomUUID()),
    streamId: 1,
  });
  const { threadId, terminalId, generation, subscriptionId } = attach;
  const viewer = { threadId, terminalId, generation, subscriptionId };
  const view: BrowserTerminalView = {
    session: null,
    text: "",
    next: attach.after,
    lease: null,
    inputs: {},
    ended: null,
  };
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listen of [...listeners]) listen();
  };
  let decoder = new TextDecoder();
  let acknowledging = Promise.resolve();
  function install(update: TerminalUpdate) {
    if (update.kind === "state") view.session = update.session;
    else if (update.kind === "ended") view.ended = update.reason;
    else {
      // A snapshot replaces the screen. Appending it would draw its overlap with earlier output twice.
      if (update.block.kind === "terminal.snapshot") {
        decoder = new TextDecoder();
        view.text = "";
      }
      view.text += decoder.decode(update.bytes, { stream: true });
      view.next = update.cursor.next;
      if (update.block.kind !== "terminal.gap") {
        const through = update.cursor.next;
        acknowledging = acknowledging
          .then(async () => {
            if (view.ended === null) await request("terminal.ack", { ...viewer, through });
          })
          .catch(() => {});
      }
    }
    notify();
  }
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const url = new URL("/ws", location.href);
  url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("nonce", nonce);
  const socket = new WebSocket(url, "kraka.thread.v1");
  socket.binaryType = "arraybuffer";
  const ready = signal();
  let session: SubscriptionSession | undefined,
    hello: ServerHello | undefined,
    sequence = 0;
  function fail(error: Error) {
    view.ended ??= error.message;
    session?.close();
    ready.reject(error);
    socket.close();
    notify();
  }
  let signing = Promise.resolve();
  async function request(
    method: string,
    payload: unknown,
    commandId: string = crypto.randomUUID(),
  ): Promise<CommandReceipt> {
    const turn = signing.then(async () => {
      if (!hello || !session) throw Error("Terminal disconnected");
      const body = {
        kind: "signedRequest",
        protocolVersion: hello.protocolVersion,
        environmentId: hello.identity.id,
        connectionId: hello.connectionId,
        challengeId: hello.challengeId,
        challenge: hello.challenge,
        signer,
        sequence: sequence + 1,
        commandId,
        method,
        payload,
      };
      const signed = v.parse(SignedRequestSchema, {
        ...body,
        signature: await sign(canonicalJson(body)),
      });
      sequence++;
      return { receipt: session.rpc(signed) };
    });
    signing = turn.then(
      () => {},
      () => {},
    );
    return (await turn).receipt;
  }
  async function receive(wire: WireMessage) {
    if (!session) {
      const frame = decodeFrame(wire, utf8);
      if (frame.lane !== "control" || frame.message.kind !== "server.hello")
        throw Error("Expected server hello");
      hello = frame.message;
      const { identityProof, ...body } = hello;
      if (
        hello.clientNonce !== nonce ||
        canonicalJson(hello.identity) !== canonicalJson(input.expectedIdentity) ||
        !(await verifyP256(input.expectedIdentity.publicKey, canonicalJson(body), identityProof))
      )
        throw Error("Environment identity mismatch");
      const features = hello.features.filter((f) =>
        [
          "strictSchemas",
          "signedRequests",
          "perStreamFlowControl",
          "binaryContentChunks",
          "objectReplacementSync",
        ].includes(f),
      );
      session = new SubscriptionSession(
        hello,
        { principal: reg.principal, signer, features, protocolVersion: hello.protocolVersion },
        {
          utf8,
          now: () => performance.now(),
          write: (data) => {
            socket.send(typeof data === "string" ? data : data.slice());
            return 1;
          },
        },
        () => {},
        undefined,
        undefined,
        undefined,
        install,
      );
      session.peer.input(wire);
      const auth = {
        kind: "client.authenticate" as const,
        method: "session.authenticate" as const,
        protocolVersion: hello.protocolVersion,
        environmentId: hello.identity.id,
        connectionId: hello.connectionId,
        challengeId: hello.challengeId,
        challenge: hello.challenge,
        clientNonce: nonce,
        features,
        signer,
        sequence: ++sequence,
      };
      session.peer.control({ ...auth, signature: await sign(canonicalJson(auth)) });
    } else session.peer.input(wire);
    session.peer.pump();
    if (session.snapshot(0).environment === "ready") ready.resolve();
  }
  let incoming = Promise.resolve();
  socket.onmessage = (event) => {
    const wire = typeof event.data === "string" ? event.data : new Uint8Array(event.data);
    incoming = incoming.then(() => receive(wire)).catch((e) => fail(Error(String(e))));
  };
  socket.onerror = () => fail(Error("Terminal socket failed"));
  const disconnected = signal();
  socket.onclose = () => {
    view.ended ??= "disconnected";
    session?.close();
    ready.reject(Error("Terminal socket closed"));
    disconnected.resolve();
    notify();
  };
  function close() {
    session?.close();
    socket.close();
  }
  try {
    await ready.promise;
    const bound = await request("terminal.attach", attach);
    if (bound.kind !== "accepted")
      throw Error(
        "Terminal attach " + (bound.kind === "rejected" ? bound.failure.kind : bound.code),
      );
  } catch (error) {
    close();
    throw error;
  }
  return {
    viewer,
    view: (): BrowserTerminalView => ({ ...view, inputs: { ...view.inputs } }),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Resolve at the first installed update for which `read` returns a value. */
    wait<T>(read: (current: BrowserTerminalView) => T | null | undefined | false): Promise<T> {
      return new Promise<T>((resolve) => {
        const check = () => {
          const value = read(view);
          if (value === null || value === undefined || value === false) return;
          listeners.delete(check);
          resolve(value);
        };
        listeners.add(check);
        check();
      });
    },
    async control(commandId?: string) {
      const receipt = await request("terminal.control", viewer, commandId);
      if (receipt.kind === "accepted" && receipt.result.kind === "terminalControl")
        view.lease = receipt.result.control.lease;
      notify();
      return receipt;
    },
    /** Send keys under the lease. Nothing is drawn here: the echo arrives as installed output. */
    async write(
      keys: string | Uint8Array,
      commandId: string = crypto.randomUUID(),
      lease?: string,
    ) {
      const bytes = typeof keys === "string" ? encoder.encode(keys) : keys;
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      const receipt = await request(
        "terminal.write",
        { ...viewer, lease: lease ?? view.lease ?? commandId, bytes: btoa(binary) },
        commandId,
      );
      view.inputs[commandId] = readTerminalInput(
        { ...viewer, commandId: v.parse(CommandIdSchema, commandId) },
        receipt,
      );
      notify();
      return receipt;
    },
    resize: (grid: TerminalGrid, commandId?: string) =>
      request("terminal.resize", { ...viewer, grid }, commandId),
    async detach() {
      await acknowledging;
      const receipt = await request("terminal.detach", viewer);
      view.ended ??= "clientClosed";
      view.lease = null;
      close();
      await disconnected.promise;
      return receipt;
    },
    close,
  };
}

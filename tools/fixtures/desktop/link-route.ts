import * as v from "valibot";
import { decodeFrame, type WireMessage } from "@kraka/protocol";
import { Journal } from "../shared/journal";

const encoder = new TextEncoder(),
  decoder = new TextDecoder("utf-8", { fatal: true });
const utf8 = {
  encode: (text: string) => encoder.encode(text),
  decode: (bytes: Uint8Array) => decoder.decode(bytes),
};
function control(wire: WireMessage): { kind?: unknown; [key: string]: unknown } | null {
  try {
    const frame = decodeFrame(wire, utf8);
    return frame.lane === "control" ? frame.message : null;
  } catch {
    try {
      return typeof wire === "string" ? JSON.parse(wire) : null;
    } catch {
      return null;
    }
  }
}

/** What one connection carried: public IDs, method names and counts. Never a proof or a body. */
export type LinkRouteRecord = {
  serial: number;
  /** The label of the daemon this connection was forwarded to. */
  target: string;
  hello: { environmentId: string; connectionId: string } | null;
  /** Incoming `client.authenticate` frames. */
  proofs: number;
  /** The method of each signed request the client sent, in order. */
  requests: string[];
  /** Every frame the client sent after the upgrade, of any kind. */
  clientFrames: number;
  closed: boolean;
};
export type LinkRouteInput = {
  kind: "sent" | "receipt";
  serial: number;
  commandId: string;
  messageId?: string;
  roundId?: string;
};
type Connection = {
  record: LinkRouteRecord;
  url: string;
  protocol: string | null;
  origin: string | null;
};

/**
 * The phone's one trusted HTTPS origin, in front of a daemon. It forwards the page and the
 * business WebSocket unchanged, can be pointed at another daemon, and counts what each one received.
 */
export function linkRoute(options: {
  tls: { cert: string; key: string };
  hostname?: string;
  port?: number;
  /** The public origin the phone uses, when it differs from the listening address. */
  origin?: string;
}) {
  let target = { url: "http://127.0.0.1:9", label: "none" };
  let held = false;
  const records: LinkRouteRecord[] = [];
  const seen = new Journal<LinkRouteRecord>();
  const inputs = new Journal<LinkRouteInput>();
  const peers = new Map<Bun.ServerWebSocket<Connection>, WebSocket | null>();
  const pending = new Map<Bun.ServerWebSocket<Connection>, WireMessage[]>();
  const server = Bun.serve({
    hostname: options.hostname ?? "127.0.0.1",
    port: options.port ?? 0,
    tls: { cert: Bun.file(options.tls.cert), key: Bun.file(options.tls.key) },
    async fetch(request, listener) {
      const url = new URL(request.url);
      if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
        const record: LinkRouteRecord = {
          serial: records.length + 1,
          target: target.label,
          hello: null,
          proofs: 0,
          requests: [],
          clientFrames: 0,
          closed: false,
        };
        records.push(record);
        const protocol = request.headers.get("sec-websocket-protocol");
        const upgraded = listener.upgrade(request, {
          ...(protocol && { headers: { "Sec-WebSocket-Protocol": protocol } }),
          data: {
            record,
            url: target.url.replace(/^http/, "ws") + url.pathname + url.search,
            protocol,
            origin: request.headers.get("origin"),
          },
        });
        return upgraded ? undefined : new Response(null, { status: 400 });
      }
      if (request.method !== "GET" || !["/", "/assets/browser-host.js"].includes(url.pathname))
        return new Response(null, { status: 404 });
      try {
        const page = await fetch(new URL(url.pathname, target.url));
        return new Response(await page.arrayBuffer(), {
          status: page.status,
          headers: { "Content-Type": page.headers.get("content-type") ?? "text/plain" },
        });
      } catch {
        return new Response(null, { status: 502 });
      }
    },
    websocket: {
      data: {} as Connection,
      open(socket) {
        peers.set(socket, null);
        // A held route accepts the upgrade and stays silent, like a path that drops every packet.
        if (held) return;
        const { record, url, protocol, origin } = socket.data;
        const upstream = new WebSocket(url, {
          ...(protocol && { protocols: [protocol] }),
          ...(origin && { headers: { Origin: origin } }),
        });
        upstream.binaryType = "arraybuffer";
        peers.set(socket, upstream);
        pending.set(socket, []);
        upstream.onopen = () => {
          for (const wire of pending.get(socket) ?? []) upstream.send(wire);
          pending.delete(socket);
        };
        upstream.onmessage = ({ data }) => {
          const wire: WireMessage = typeof data === "string" ? data : new Uint8Array(data);
          const message = control(wire);
          if (message?.kind === "server.hello") {
            const hello = v.parse(
              v.object({ identity: v.object({ id: v.string() }), connectionId: v.string() }),
              message,
            );
            record.hello = {
              environmentId: hello.identity.id,
              connectionId: hello.connectionId,
            };
            seen.push(record);
          }
          const result = message?.kind === "accepted" ? message.result : null;
          if (
            result &&
            typeof result === "object" &&
            "kind" in result &&
            result.kind === "inputScheduled"
          ) {
            const scheduled = v.parse(
              v.object({ messageId: v.string(), roundId: v.string() }),
              result,
            );
            inputs.push({
              kind: "receipt",
              serial: record.serial,
              commandId: String(message?.commandId),
              ...scheduled,
            });
          }
          if (!record.closed) socket.send(wire);
        };
        upstream.onclose = () => socket.close();
        upstream.onerror = () => socket.close();
      },
      message(socket, data) {
        const wire: WireMessage = typeof data === "string" ? data : new Uint8Array(data);
        const { record } = socket.data;
        record.clientFrames++;
        const message = control(wire);
        if (message?.kind === "client.authenticate") {
          record.proofs++;
          seen.push(record);
        }
        if (message?.kind === "signedRequest") {
          const method = String(message.method);
          record.requests.push(method);
          if (method === "input.send")
            inputs.push({
              kind: "sent",
              serial: record.serial,
              commandId: String(message.commandId),
            });
        }
        const upstream = peers.get(socket);
        const queued = pending.get(socket);
        if (queued) queued.push(wire);
        else if (upstream?.readyState === WebSocket.OPEN) upstream.send(wire);
      },
      close(socket) {
        socket.data.record.closed = true;
        peers.get(socket)?.close();
        peers.delete(socket);
        pending.delete(socket);
      },
    },
  });
  const at = server.port;
  if (at === undefined) throw Error("The link route has no port");
  function cut() {
    for (const [socket, upstream] of peers) {
      upstream?.close();
      socket.terminate();
    }
  }
  return {
    origin: options.origin ?? `https://127.0.0.1:${at}`,
    records,
    /** Each hello and proof as it passes. */
    seen,
    /** Each `input.send` the client wrote and each receipt that scheduled it. */
    inputs,
    /** What the connections forwarded to one daemon carried, summed. */
    received(label: string) {
      const mine = records.filter((record) => record.target === label);
      return {
        connections: mine.length,
        hellos: mine.filter((record) => record.hello).length,
        proofs: mine.reduce((total, record) => total + record.proofs, 0),
        requests: mine.flatMap((record) => record.requests),
        clientFrames: mine.reduce((total, record) => total + record.clientFrames, 0),
      };
    },
    /** Forward new connections to another daemon. Existing ones stay until they are cut. */
    point(url: string, label: string) {
      target = { url, label };
    },
    /** Keep serving the page but leave every new business connection without a reply. */
    hold() {
      held = true;
    },
    release() {
      held = false;
    },
    cut,
    async stop() {
      cut();
      await server.stop(true);
    },
  };
}
export type LinkRoute = ReturnType<typeof linkRoute>;

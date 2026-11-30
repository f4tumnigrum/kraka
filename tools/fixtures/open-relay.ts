import { mkdir } from "node:fs/promises";
import { connect, createServer, type Socket } from "node:net";
import { once } from "node:events";
import * as v from "valibot";
import { DESKTOP_OPEN_LIMITS, DesktopOpenResultSchema } from "@kraka/protocol";
import type { DesktopOpenEndpoint } from "../../packages/client-runtime/hosts/desktop-open";
import { Journal } from "./route-network";

/** Everything a peer sends until it stops, or until the first line terminator. */
function collect(socket: Socket, untilLine: boolean) {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const done = () => resolve(Buffer.concat(chunks));
    socket.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.byteLength;
      if (size > 2 * DESKTOP_OPEN_LIMITS.maxMessageBytes) reject(Error("Relay message too large"));
      else if (untilLine && chunk.includes(0x0a)) done();
    });
    socket.once("end", done);
    socket.once("close", done);
    socket.once("error", reject);
  });
}

/** Write captured request bytes to the host's own endpoint and read its one reply. */
export async function submitOpenBytes(endpoint: DesktopOpenEndpoint, bytes: Uint8Array) {
  const socket = connect(endpoint.path);
  try {
    await once(socket, "connect");
    const reply = collect(socket, false);
    socket.write(bytes);
    return v.parse(DesktopOpenResultSchema, JSON.parse((await reply).toString("utf8")));
  } finally {
    socket.destroy();
  }
}

export type RelayedOpen = {
  kind: "forwarded" | "dropped";
  /** The exact bytes the command wrote. */
  request: Buffer;
  /** The host's reply to them, which a dropped exchange never passed on. */
  reply: Buffer;
};

/**
 * Stands between `kraka open` and the desktop host. It passes one request through unchanged and,
 * when armed, loses the host's acknowledgement after the host produced it.
 */
export async function openRelay(listen: DesktopOpenEndpoint, upstream: DesktopOpenEndpoint) {
  if (listen.kind === "socket") await mkdir(listen.directory, { recursive: true, mode: 0o700 });
  const exchanges = new Journal<RelayedOpen>();
  const sockets = new Set<Socket>();
  let drops = 0;
  const server = createServer((client) => {
    sockets.add(client);
    client.once("close", () => sockets.delete(client));
    client.on("error", () => {});
    void (async () => {
      const request = await collect(client, true);
      const host = connect(upstream.path);
      sockets.add(host);
      host.once("close", () => sockets.delete(host));
      await once(host, "connect");
      const answered = collect(host, false);
      host.write(request);
      const reply = await answered;
      if (drops > 0) {
        drops--;
        // The host already accepted and answered. Only the acknowledgement is lost.
        client.destroy();
        exchanges.push({ kind: "dropped", request, reply });
      } else {
        client.end(reply);
        exchanges.push({ kind: "forwarded", request, reply });
      }
    })().catch(() => client.destroy());
  });
  server.listen(listen.path);
  await once(server, "listening");
  return {
    endpoint: listen,
    exchanges,
    /** Lose the acknowledgement of the next request. */
    dropNextAcknowledgement() {
      drops++;
    },
    close() {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

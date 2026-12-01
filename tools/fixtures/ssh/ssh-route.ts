import { join } from "node:path";
import * as v from "valibot";
import {
  DEFAULT_DEVICE_PERMISSIONS,
  RouteIdSchema,
  SshProfileSchema,
  decodeFrame,
  sshRemoteOrigin,
  type DeviceId,
  type DeviceKeyId,
  type EnvironmentId,
  type PermissionItem,
  type Route,
  type WireMessage,
} from "@kraka/protocol";
import { openDeviceCredentials } from "@kraka/cli-client";
import { openDesktopProfile } from "@kraka/desktop/testing";
import type { CatalogRoute } from "@kraka/desktop/testing";
import { startInstalled } from "../common/installed";
import { approve, beginApplication, connectDevice, invite } from "../common/paired-project";
import { commandId } from "../shared/command-id";
import { Journal } from "../shared/journal";
import { seed } from "../service/service-client";
import { sshHostAlias } from "./ssh-host";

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

/** What one connection through a door carried: IDs and counts, never a proof or a challenge value. */
export type DoorRecord = {
  serial: number;
  hello: { environmentId: string; connectionId: string; challengeId: string } | null;
  /** Incoming `client.authenticate` frames. */
  proofs: number;
  deviceId: string | null;
  rejected: string | null;
  closed: boolean;
};
type DoorSocket = {
  record: DoorRecord;
  url: string;
  protocol: string | null;
  origin: string | null;
};

/**
 * A loopback listener in front of a daemon. It forwards the page and the business WebSocket
 * unchanged and counts hellos and device proofs by connection.
 */
export function door(options: {
  target: string;
  port?: number;
  tls?: { cert: string; key: string };
}) {
  let target = options.target;
  let held = false;
  const records: DoorRecord[] = [];
  const closes = new Journal<DoorRecord>();
  const seen = new Journal<DoorRecord>();
  const peers = new Map<Bun.ServerWebSocket<DoorSocket>, WebSocket | null>();
  const pending = new Map<Bun.ServerWebSocket<DoorSocket>, WireMessage[]>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: options.port ?? 0,
    ...(options.tls && {
      tls: { cert: Bun.file(options.tls.cert), key: Bun.file(options.tls.key) },
    }),
    async fetch(request, listener) {
      const url = new URL(request.url);
      if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
        const record: DoorRecord = {
          serial: records.length + 1,
          hello: null,
          proofs: 0,
          deviceId: null,
          rejected: null,
          closed: false,
        };
        records.push(record);
        const protocol = request.headers.get("sec-websocket-protocol");
        const upgraded = listener.upgrade(request, {
          ...(protocol && { headers: { "Sec-WebSocket-Protocol": protocol } }),
          data: {
            record,
            url: target.replace(/^http/, "ws") + url.pathname + url.search,
            protocol,
            origin: request.headers.get("origin"),
          },
        });
        return upgraded ? undefined : new Response(null, { status: 400 });
      }
      if (request.method !== "GET" || !["/", "/assets/browser-host.js"].includes(url.pathname))
        return new Response(null, { status: 404 });
      const page = await fetch(new URL(url.pathname, target));
      return new Response(await page.arrayBuffer(), {
        status: page.status,
        headers: { "Content-Type": page.headers.get("content-type") ?? "text/plain" },
      });
    },
    websocket: {
      data: {} as DoorSocket,
      open(socket) {
        peers.set(socket, null);
        // A held door accepts the upgrade and stays silent, like a path that drops every packet.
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
              v.object({
                identity: v.object({ id: v.string() }),
                connectionId: v.string(),
                challengeId: v.string(),
              }),
              message,
            );
            record.hello = {
              environmentId: hello.identity.id,
              connectionId: hello.connectionId,
              challengeId: hello.challengeId,
            };
            seen.push(record);
          }
          if (message?.kind === "session.rejected") {
            record.rejected = String(message.reason);
            seen.push(record);
          }
          if (!record.closed) socket.send(wire);
        };
        upstream.onclose = () => socket.close();
        upstream.onerror = () => socket.close();
      },
      message(socket, data) {
        const wire: WireMessage = typeof data === "string" ? data : new Uint8Array(data);
        const message = control(wire);
        if (message?.kind === "client.authenticate") {
          socket.data.record.proofs++;
          const signer = message.signer;
          if (signer && typeof signer === "object" && "deviceId" in signer)
            socket.data.record.deviceId = String(signer.deviceId);
          seen.push(socket.data.record);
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
        closes.push(socket.data.record);
      },
    },
  });
  const at = server.port;
  if (at === undefined) throw Error("The door has no port");
  return {
    port: at,
    origin: `${options.tls ? "https" : "http"}://127.0.0.1:${at}`,
    records,
    /** Each hello, proof and rejection as it passes. */
    seen,
    closes,
    proofs: () => records.reduce((total, record) => total + record.proofs, 0),
    point(next: string) {
      target = next;
    },
    /** Keep serving the page but leave every new business connection without a reply. */
    hold() {
      held = true;
    },
    release() {
      held = false;
    },
    cut() {
      for (const [socket, upstream] of peers) {
        upstream?.close();
        socket.terminate();
      }
    },
    async stop() {
      for (const [socket, upstream] of peers) {
        upstream?.close();
        socket.terminate();
      }
      await server.stop(true);
    },
  };
}
export type Door = ReturnType<typeof door>;

/** A loopback port whose listener has already closed, so a connect is refused. */
export function closedPort() {
  const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const at = listener.port;
  listener.stop(true);
  return at;
}

/** Start one installed daemon on its own seeded state, with its owner connected. */
export async function remoteEnvironment(root: string, bin: string, browserOrigin?: string) {
  const seeded = await seed(root, bin);
  const site = {
    ...seeded.site,
    env: { ...seeded.site.env, ...(browserOrigin && { KRAKA_BROWSER_ORIGIN: browserOrigin }) },
  };
  const daemon = startInstalled(site);
  const stops: Array<() => unknown> = [daemon.close];
  const close = async () => {
    for (const stop of stops.splice(0).reverse()) await stop();
  };
  try {
    const publication = await daemon.ready();
    const origin = new URL(publication.endpoint.replace(/^ws/, "http")).origin;
    const key = await openDeviceCredentials(join(site.client, "device.sqlite"));
    stops.push(key.close);
    const owner = await connectDevice(origin, seeded.identity, key, seeded.principal);
    stops.push(owner.close);
    return {
      ...seeded,
      site,
      publication,
      origin,
      owner,
      ownerKey: key,
      stderrTail: daemon.stderrTail,
      close,
      /** Pair a desktop profile with its own key and the selected project permissions. */
      async pairProfile(
        profileDir: string,
        permissions: readonly PermissionItem[] = DEFAULT_DEVICE_PERMISSIONS,
      ) {
        const device = await openDeviceCredentials(join(profileDir, "device.sqlite"));
        try {
          const application = await beginApplication(
            device,
            origin,
            seeded.identity,
            seeded.projectId,
            await invite(owner, seeded.projectId),
            [...permissions],
          );
          try {
            await approve(owner, application.pending);
            application.socket.send(await application.proof());
            return application.finish(await application.socket.result());
          } finally {
            application.socket.close();
          }
        } finally {
          device.close();
        }
      },
      async revoke(device: { deviceId: DeviceId; keyId: DeviceKeyId }) {
        const receipt = await owner.request({
          method: "device.revoke",
          commandId: commandId(),
          payload: { deviceId: device.deviceId, deviceKeyId: device.keyId },
        });
        if (receipt.kind !== "accepted")
          throw Error("Device revocation failed: " + JSON.stringify(receipt));
        return receipt;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
export type RemoteEnvironment = Awaited<ReturnType<typeof remoteEnvironment>>;

export const routeId = (name: string) => v.parse(RouteIdSchema, name);
export function directRoute(environmentId: EnvironmentId, id: string, endpoint: string): Route {
  return {
    id: routeId(id),
    environmentId,
    kind: "lan",
    endpoint,
    status: { kind: "untested" },
  };
}
/** A saved SSH route and its profile: a reference, the fixture host alias and a remote loopback port. */
export function sshRoute(environmentId: EnvironmentId, id: string, remotePort: number) {
  const profile = v.parse(SshProfileSchema, {
    reference: id + "-profile",
    environmentId,
    hostAlias: sshHostAlias,
    remotePort,
  });
  const route: CatalogRoute = {
    id: routeId(id),
    environmentId,
    kind: "ssh",
    endpoint: sshRemoteOrigin(profile),
    sshProfileReference: profile.reference,
    status: { kind: "untested" },
  };
  return { route, profile };
}
/** Write routes through the desktop's own persistence port, with the desktop closed. */
export async function saveDesktopRoutes(
  profileDir: string,
  remote: Pick<RemoteEnvironment, "identity" | "threadId">,
  direct: Route[],
  ssh: Array<ReturnType<typeof sshRoute>>,
) {
  const profile = await openDesktopProfile(profileDir, remote.identity.id, remote.threadId);
  try {
    // The direct rows are saved last to first so that the first one keeps the head of the list.
    for (const route of [...direct].reverse()) await profile.saveLocalRoute(route);
    for (const { route, profile: saved } of ssh) await profile.saveSshRoute(route, saved);
  } finally {
    profile.close();
  }
}

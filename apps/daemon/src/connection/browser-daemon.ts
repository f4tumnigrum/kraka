import { lstat } from "node:fs/promises";
import { join } from "node:path";
import type { ExecutorFamily, InstancePublication } from "@kraka/environment";
import { openAccessHost } from "./access";
import { listenIdentity } from "./identity";
import { identityRequests } from "./identity-source";
import { startWriter } from "../host/writer-host";
import { commandRunner, TailscaleReach } from "../host/tailscale-reach";
import { browserAssets, preflight, type BrowserListenerOptions } from "./browser-listener";
import { discoverInterface, linkedConnectSources } from "./static-interface";
import { PrivatePreviewRoutes } from "../preview/private-preview-routes";
import { advertisedMinor } from "../signed-requests/registry";

export interface BrowserDaemonParts {
  replay?: Parameters<typeof startWriter>[1];
  access?: Awaited<ReturnType<typeof openAccessHost>>;
  families?: readonly ExecutorFamily[];
  recentFoldersTemporary?: readonly string[];
  locateTailscale?: () => string | null;
}

export function loopbackEndpoint(origin: string): string | null {
  const endpoint = new URL("/ws", origin);
  if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1") return null;
  endpoint.protocol = "ws:";
  return endpoint.href;
}

export async function listenBrowserDaemon(
  stateDir: string,
  options: BrowserListenerOptions,
  parts: BrowserDaemonParts = {},
) {
  const binding = await preflight(options);
  const configured = options.linkedOrigins ?? [];
  linkedConnectSources(null, configured);
  const asset = await browserAssets();
  const site = await discoverInterface(options.interfaceDirectory);

  const host = parts.access ?? (await openAccessHost(stateDir));
  const release = () => {
    if (!parts.access) host.close();
  };
  let closeWriter: (() => Promise<void>) | undefined;
  try {
    const port = host.port;
    const hasOwner = await lstat(join(stateDir, "local-owner.json")).then(
      (s) => s.isFile(),
      (e: NodeJS.ErrnoException) => {
        if (e.code !== "ENOENT") throw e;
        return false;
      },
    );
    let instance: InstancePublication | null = null;
    let publish: ((endpoint: string) => InstancePublication) | undefined;
    if (hasOwner) {
      const writer = await startWriter(stateDir, parts.replay ?? null, {
        options: {
          accessHost: host,
          ...(parts.families ? { families: parts.families } : {}),
          ...(parts.recentFoldersTemporary
            ? { recentFoldersTemporary: parts.recentFoldersTemporary }
            : {}),
          ...(binding.tls
            ? {
                previewRoutes: new PrivatePreviewRoutes({
                  bindHost: binding.host,
                  publishedHost: binding.publishedHost,
                  tls: binding.tls,
                }),
              }
            : {}),
        },
      });
      if (writer.kind !== "ready") throw Error("Durable writer already owned or unavailable");
      closeWriter = writer.close;
      instance = writer.instance;
      publish = writer.publish;
      port.confirmInstance = writer.confirmInstance;
      port.openThread = (nonce, linkedOrigin) => writer.openThread(nonce, true, linkedOrigin);
      port.protocolMinor = advertisedMinor;
      port.request = identityRequests({ services: writer.services, access: port.request });
    }
    let tailscale: () => { phase: string; dnsName: string | null } | null = () => null;
    const listener = listenIdentity(port, binding.port, [], undefined, {
      binding,
      asset,
      interface: site,
      linkedSources: () => linkedConnectSources(tailscale(), configured),
    });
    const locate = parts.locateTailscale;
    const reach = locate
      ? new TailscaleReach({
          store: host.store,
          locate,
          runner: (binary) => commandRunner(binary),
          openDoor: (origin) => listener.openReach(origin),
        })
      : null;
    if (reach) {
      tailscale = () => reach.current();
      host.store.origins = () => {
        const published = reach.origin();
        return [
          ...(published ? [{ origin: published, via: "tailscale" as const }] : []),
          { origin: listener.origin, via: "loopback" as const },
        ];
      };
      host.controls = {
        runsAs: "foreground",
        reach: () => ({ origins: [...host.store.origins()], tailscale: reach.current() }),
        setTailscale: (enabled) =>
          reach
            .setEnabled(enabled)
            .then((tailscale) => ({ origins: [...host.store.origins()], tailscale })),
        revision: () => reach.revision(),
      };
      reach.start();
    }
    const local = loopbackEndpoint(listener.ready.origin);
    if (publish && local !== null) publish(local);
    return {
      ready: listener.ready,
      instance,
      async shutdown() {
        try {
          await reach?.close();
          await listener.close();
        } finally {
          try {
            await closeWriter?.();
          } finally {
            release();
          }
        }
      },
    };
  } catch (e) {
    try {
      await closeWriter?.();
    } finally {
      release();
    }
    throw e;
  }
}

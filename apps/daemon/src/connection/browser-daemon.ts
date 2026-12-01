import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { openAccessHost } from "./access";
import { listenIdentity } from "./identity";
import { identityRequests } from "./identity-source";
import { startWriter } from "../host/writer-host";
import { browserAssets, preflight, type BrowserListenerOptions } from "./browser-listener";
import { PrivatePreviewRoutes } from "../preview/private-preview-routes";

export async function listenBrowserDaemon(stateDir: string, options: BrowserListenerOptions) {
  const binding = await preflight(options);
  const asset = await browserAssets();

  const host = await openAccessHost(stateDir);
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
    if (hasOwner) {
      const writer = await startWriter(stateDir, null, {
        options: {
          accessHost: host,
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
      port.openThread = (nonce) => writer.openThread(nonce, true);
      port.request = identityRequests({
        services: writer.services,
        methods: ["forge.account", "project.repositorySource", "project.register", "thread.rename"],
        access: port.request,
      });
    }
    const listener = listenIdentity(port, binding.port, [], undefined, { binding, asset });
    return {
      ready: listener.ready,
      async shutdown() {
        try {
          await listener.close();
        } finally {
          try {
            await closeWriter?.();
          } finally {
            host.close();
          }
        }
      },
    };
  } catch (e) {
    try {
      await closeWriter?.();
    } finally {
      host.close();
    }
    throw e;
  }
}

import { protocol, session, type Session, type WebContents } from "electron";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { appEntry, appHost, appScheme } from "@kraka/interface-core";
import { assetFor, manifestName, parseManifest, type Manifest } from "./assets";
import { devPolicy, policy } from "./policy";
import { log } from "./log";

export const appPartition = appScheme;

const develop = APP_BUILD === "dev";
const server = new URL(APP_DEV_SERVER);
const local = new Set([`${appScheme}:`, "data:", "blob:"]);
const granted = "clipboard-sanitized-write";

export const entry = develop ? `${server.origin}/` : appEntry;

export function isPage(address: string): boolean {
  const url = URL.parse(address);
  if (url === null) {
    return false;
  }
  return develop
    ? url.origin === server.origin
    : url.protocol === `${appScheme}:` && url.host === appHost;
}

function allowed(address: string): boolean {
  const url = URL.parse(address);
  if (url === null) {
    return false;
  }
  if (local.has(url.protocol)) {
    return true;
  }
  return develop && (url.protocol === "devtools:" || url.host === server.host);
}

export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: appScheme, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

function serve(ses: Session, root: string, manifest: Manifest): void {
  ses.protocol.handle(appScheme, async (request) => {
    const asset = assetFor(root, manifest, request.url);
    if (asset === null) {
      return new Response(null, { status: 404 });
    }
    try {
      return new Response(await readFile(asset.file), {
        headers: {
          "content-type": asset.type,
          "content-security-policy": policy,
          "x-content-type-options": "nosniff",
          "cross-origin-opener-policy": "same-origin",
          "cross-origin-resource-policy": "same-origin",
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

function guard(ses: Session): void {
  let refused = 0;
  ses.webRequest.onBeforeRequest((details, callback) => {
    const cancel = !allowed(details.url);
    if (cancel) {
      refused += 1;
      log("warn", `a request outside the app was cancelled (${String(refused)})`);
    }
    callback({ cancel });
  });
  ses.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(permission === granted && details.isMainFrame && isPage(details.requestingUrl));
  });
  ses.setPermissionCheckHandler(
    (_contents, permission, origin, details) =>
      permission === granted && details.isMainFrame && isPage(details.requestingUrl ?? origin),
  );
  ses.setDevicePermissionHandler(() => false);
  ses.on("will-download", (event) => {
    event.preventDefault();
  });
}

function markDevServer(ses: Session): void {
  ses.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "content-security-policy": [devPolicy(server)],
        "x-content-type-options": ["nosniff"],
      },
    });
  });
}

export function configureSessions(root: string): void {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.setPermissionCheckHandler(() => false);
  const ses = session.fromPartition(appPartition);
  guard(ses);
  if (develop) {
    markDevServer(ses);
  } else {
    serve(ses, root, parseManifest(readFileSync(path.join(root, manifestName), "utf8")));
  }
  void ses.clearCache();
}

export function harden(contents: WebContents): void {
  const stop = (event: { readonly preventDefault: () => void }, address: string): void => {
    if (!(develop && isPage(address))) {
      event.preventDefault();
    }
  };
  contents.on("will-navigate", (event, address) => {
    stop(event, address);
  });
  contents.on("will-redirect", (event, address) => {
    stop(event, address);
  });
  contents.on("will-frame-navigate", (event) => {
    stop(event, event.url);
  });
  contents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
}

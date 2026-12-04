import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { exactLinkedOrigin } from "@kraka/protocol";

declare const KRAKA_BROWSER_JS: string;

const contentTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".woff2", "font/woff2"],
  [".woff", "font/woff"],
]);
const servedPath = /^(\/[A-Za-z0-9_@-][A-Za-z0-9_.@-]*)+$/;
const hashedAsset = /^\/[A-Za-z0-9_@-]+-[0-9a-hjkmnp-tv-z]{8}\.(?:js|css|svg|png|jpg|woff2|woff)$/;
const machine =
  "(?!(?:local|settings|c|new|general|appearance|keys|usage|executors|devices|machines|about)/)[A-Za-z0-9_-]{1,128}";
const ulid = "[0-9A-HJKMNP-TV-Z]{26}";
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const item = "[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}";
const appRoute = new RegExp(
  [
    "^/(?:",
    "|new(?:/[A-Za-z0-9_-]{1,128})?",
    "|c/[A-Za-z0-9_-]{1,128}",
    "|settings(?:/[a-z]{1,32})?",
    `|settings/executors/${item}`,
    `|settings/machines/${item}`,
    `|c/${machine}/(?:cnv_${ulid}|${uuid})`,
    `|new/${machine}/(?:prj_${ulid}|${uuid})`,
    `|settings/${machine}/(?:usage|devices|executors(?:/${item})?)`,
    ")$",
  ].join(""),
);
const entry = "/index.html";

interface InterfaceFile {
  readonly file: string;
  readonly type: string;
  readonly tag: string;
  readonly immutable: boolean;
}
export interface InterfaceReply {
  readonly status: 200 | 304;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array | null;
}
export type StaticInterface = (
  target: string,
  websocket: string,
  tag: string | undefined,
  linked?: readonly string[],
) => Promise<InterfaceReply | null>;

export function linkedConnectSources(
  tailscale: { phase: string; dnsName: string | null } | null,
  configured: readonly string[],
): string[] {
  const tailnet =
    tailscale?.phase === "serving"
      ? /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\.ts\.net$/.exec(
          tailscale.dnsName ?? "",
        )?.[1]
      : undefined;
  const sources = tailnet ? [`https://*.${tailnet}.ts.net:*`, `wss://*.${tailnet}.ts.net:*`] : [];
  for (const origin of configured) {
    const exact = exactLinkedOrigin(origin, URL);
    if (!exact) throw Error(`A linked origin is one exact HTTPS origin: ${origin}`);
    sources.push(exact, exact.replace(/^https/, "wss"));
  }
  return [...new Set(sources)];
}

export function interfacePolicy(websocket: string, linked: readonly string[] = []) {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${["'self'", websocket, ...linked].join(" ")}`,
    "worker-src 'self'",
    "media-src 'self' blob:",
    "manifest-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

async function served(root: string, directory = ""): Promise<[string, InterfaceFile][]> {
  const found: [string, InterfaceFile][] = [];
  for (const item of await readdir(join(root, directory), { withFileTypes: true })) {
    const path = `${directory}/${item.name}`;
    if (!servedPath.test(path)) continue;
    if (item.isDirectory()) found.push(...(await served(root, path)));
    const type = contentTypes.get(extname(item.name));
    if (!item.isFile() || type === undefined) continue;
    const file = join(root, ...path.split("/"));
    const facts = await stat(file);
    found.push([
      path,
      {
        file,
        type,
        tag: `"${facts.size.toString(36)}-${Math.trunc(facts.mtimeMs).toString(36)}"`,
        immutable: path !== entry && hashedAsset.test(path),
      },
    ]);
  }
  return found;
}

export async function loadInterface(directory: string): Promise<StaticInterface | null> {
  const present = await stat(join(directory, "index.html")).then(
    (s) => s.isFile(),
    (e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT" || e.code === "ENOTDIR") return false;
      throw e;
    },
  );
  if (!present) return null;
  const files = new Map(await served(directory));
  if (!files.has(entry)) return null;
  return async (target, websocket, tag, linked = []) => {
    const path = target.split("?", 1)[0] ?? "";
    const found = files.get(appRoute.test(path) ? entry : path);
    if (!found) return null;
    const headers = {
      "Content-Type": found.type,
      "Content-Security-Policy": interfacePolicy(websocket, linked),
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Frame-Options": "DENY",
      "Cache-Control": found.immutable ? "public, max-age=31536000, immutable" : "no-cache",
      ETag: found.tag,
    };
    if (tag === found.tag) return { status: 304, headers, body: null };
    try {
      return { status: 200, headers, body: await readFile(found.file) };
    } catch {
      return null;
    }
  };
}

export function namedInterface(
  flag: string | undefined,
  environment: Readonly<Record<string, string | undefined>> = process.env,
) {
  const named = flag ?? environment.KRAKA_INTERFACE_DIR;
  return named === undefined || named === "" ? undefined : named;
}

export async function discoverInterface(explicit?: string): Promise<StaticInterface | null> {
  if (explicit !== undefined) {
    const loaded = await loadInterface(explicit);
    if (!loaded) throw Error(`No built interface at ${explicit}`);
    return loaded;
  }
  if (typeof KRAKA_BROWSER_JS === "undefined") return null;
  return loadInterface(join(dirname(process.execPath), "web"));
}

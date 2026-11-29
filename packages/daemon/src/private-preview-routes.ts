import { createHash, randomBytes, X509Certificate } from "node:crypto";
import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import { isIP } from "node:net";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket as ServerSocket } from "ws";
import { matchesPortService, PORT_LIMITS, type DeviceId, type PortService } from "@kraka/protocol";

const ticketParameter = "__kraka_preview_ticket";
const credentialCookie = "__Host-kraka-preview";
const requestBodyLimit = 32 * 1024 * 1024;
const titleSniffLimit = 64 * 1024;
const hopByHop = new Set([
  "connection",
  "content-length",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

export type PrivatePreviewRefusal = "isolation" | "routing" | "tlsRejected";
export type PrivatePreviewDocument =
  | { kind: "success"; accessUrl: string; title: string | null; sampledAt: number }
  | { kind: "loadFailed"; reason: "network" | "timeout"; sampledAt: number };
export type PrivatePreviewOpen = {
  service: PortService;
  deviceId: DeviceId;
  /** The service URL the device asked for. Only its path and query reach the preview origin. */
  requestedUrl: string;
  /** Read on every request, so a revoked device loses the page it already has. */
  authorize(): boolean;
  /** Read once per accepted connection, before any byte reaches the service. */
  currentService(): Promise<PortService | null>;
  /** Called once, with the first document this open loads or with why none loaded. */
  onDocument(result: PrivatePreviewDocument): void;
};
export type PrivatePreviewEntry = {
  origin: string;
  /** Carries a single-use ticket. The first request trades it for a cookie on the preview origin. */
  entryUrl: string;
  revoke(): void;
};

type Grant = PrivatePreviewOpen & { reported: boolean; expiry: Timer | undefined };
type Route = {
  key: string;
  hostname: string;
  origin: string;
  upstream: string;
  service: PortService;
  server: Server;
  upgrades: WebSocketServer;
  tickets: Map<string, Grant>;
  sessions: Map<string, Grant>;
  verified: WeakSet<object>;
  sockets: Set<ServerSocket>;
  changed: boolean;
};

/**
 * Serves each discovered service on its own HTTPS origin so a device loads it with its own site data.
 * The origin differs from the control origin by host name, and nothing here accepts control credentials.
 */
export class PrivatePreviewRoutes {
  private readonly routes = new Map<string, Route>();
  private readonly certificate: X509Certificate;
  private closed = false;

  constructor(
    private readonly options: {
      /** The address the control listener binds. Preview origins bind the same interface. */
      bindHost: string;
      /** The host name devices use for the control origin. */
      publishedHost: string;
      tls: { cert: Buffer; key: Buffer };
    },
  ) {
    this.certificate = new X509Certificate(options.tls.cert);
  }

  async open(
    input: PrivatePreviewOpen,
  ): Promise<
    | { kind: "opened"; entry: PrivatePreviewEntry }
    | { kind: "unavailable"; reason: PrivatePreviewRefusal }
  > {
    const refuse = (reason: PrivatePreviewRefusal) => ({ kind: "unavailable" as const, reason });
    if (this.closed) return refuse("routing");
    const upstream = upstreamOrigin(input.service);
    if (!upstream) return refuse("routing");
    // Cookies ignore ports, so only a distinct host name keeps one service's site data from another's.
    if (isIP(this.options.publishedHost)) return refuse("isolation");
    const id = createHash("sha256")
      .update(input.service.environmentId)
      .update("\0")
      .update(input.service.serviceId)
      .digest("hex")
      .slice(0, 24);
    const hostname = `p-${id}.${this.options.publishedHost}`.toLowerCase();
    if (!this.certificate.checkHost(hostname, { subject: "never" })) return refuse("tlsRejected");
    const key = `${input.service.environmentId}\0${input.service.serviceId}`;
    let route = this.routes.get(key);
    if (route && (route.changed || !matchesPortService(route.service, input.service))) {
      await this.closeRoute(route);
      route = undefined;
    }
    route ??= await this.listen(key, hostname, upstream, input.service);
    if (!route) return refuse("routing");
    if (!input.authorize()) {
      if (!route.tickets.size && !route.sessions.size) await this.closeRoute(route);
      return refuse("routing");
    }
    const requested = new URL(input.requestedUrl);
    const entry = new URL(requested.pathname + requested.search, route.origin);
    const ticket = randomBytes(32).toString("base64url");
    entry.searchParams.set(ticketParameter, ticket);
    const grant: Grant = { ...input, reported: false, expiry: undefined };
    const opened = route;
    grant.expiry = setTimeout(() => {
      if (opened.tickets.delete(ticket))
        report(grant, { kind: "loadFailed", reason: "timeout", sampledAt: Date.now() });
    }, PORT_LIMITS.ticketLifetimeMs);
    grant.expiry.unref();
    route.tickets.set(ticket, grant);
    return {
      kind: "opened",
      entry: {
        origin: route.origin,
        entryUrl: entry.href,
        revoke: () => {
          clearTimeout(grant.expiry);
          opened.tickets.delete(ticket);
          for (const [credential, session] of opened.sessions)
            if (session === grant) opened.sessions.delete(credential);
          if (!opened.tickets.size && !opened.sessions.size) void this.closeRoute(opened);
        },
      },
    };
  }

  async close() {
    this.closed = true;
    await Promise.all([...this.routes.values()].map((route) => this.closeRoute(route)));
  }

  private async listen(key: string, hostname: string, upstream: string, service: PortService) {
    const upgrades = new WebSocketServer({ noServer: true, maxPayload: requestBodyLimit });
    const server = createServer(this.options.tls);
    const route: Route = {
      key,
      hostname,
      origin: "",
      upstream,
      service,
      server,
      upgrades,
      tickets: new Map(),
      sessions: new Map(),
      verified: new WeakSet(),
      sockets: new Set(),
      changed: false,
    };
    server.on("request", (request, response) => {
      void this.request(route, request, response).catch(() => {
        if (!response.headersSent) response.writeHead(502);
        response.end();
      });
    });
    server.on("upgrade", (request, socket, head) => {
      void this.upgrade(route, request, socket, head).catch(() => socket.destroy());
    });
    const bound = Promise.withResolvers<boolean>();
    server.once("error", () => bound.resolve(false));
    server.listen(0, this.options.bindHost, () => bound.resolve(true));
    const address = (await bound.promise) ? server.address() : null;
    if (!address || typeof address === "string" || this.closed) {
      upgrades.close();
      if (server.listening) await new Promise<void>((done) => server.close(() => done()));
      return undefined;
    }
    route.origin = `https://${hostname}:${address.port}`;
    this.routes.set(key, route);
    return route;
  }

  /** A changed service ends the origin. The device asks again and gets an origin for the new service. */
  private async admitted(route: Route, connection: object, grant: Grant) {
    if (!grant.authorize()) return false;
    if (route.verified.has(connection)) return true;
    const current = await grant.currentService().catch(() => null);
    if (!current || !matchesPortService(route.service, current)) {
      route.changed = true;
      return false;
    }
    if (!grant.authorize()) return false;
    route.verified.add(connection);
    return true;
  }

  /** Answer first, then close, so the device reads a refusal instead of a reset connection. */
  private refuse(route: Route, response: ServerResponse) {
    response.writeHead(403, { "cache-control": "no-store", connection: "close" });
    response.end(() => {
      if (route.changed) void this.closeRoute(route);
    });
  }

  private async request(route: Route, request: IncomingMessage, response: ServerResponse) {
    const url = requestUrl(route, request);
    if (!url) {
      response.writeHead(421);
      response.end();
      return;
    }
    const ticket = url.searchParams.get(ticketParameter);
    if (ticket !== null) {
      const grant = route.tickets.get(ticket);
      route.tickets.delete(ticket);
      if (!grant || !(await this.admitted(route, request.socket, grant))) {
        // The ticket is spent, so this open can never load a document.
        if (grant) report(grant, { kind: "loadFailed", reason: "network", sampledAt: Date.now() });
        this.refuse(route, response);
        return;
      }
      clearTimeout(grant.expiry);
      const credential = randomBytes(32).toString("base64url");
      route.sessions.set(credential, grant);
      url.searchParams.delete(ticketParameter);
      response.writeHead(303, {
        location: url.pathname + url.search,
        "set-cookie": `${credentialCookie}=${credential}; Path=/; Secure; HttpOnly; SameSite=Lax`,
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      });
      response.end();
      return;
    }
    const grant = route.sessions.get(cookies(request).get(credentialCookie) ?? "");
    if (!grant || !(await this.admitted(route, request.socket, grant))) {
      this.refuse(route, response);
      return;
    }
    const method = request.method ?? "GET";
    const chunks: Buffer[] = [];
    if (method !== "GET" && method !== "HEAD") {
      let length = 0;
      for await (const raw of request) {
        const chunk = Buffer.from(raw);
        length += chunk.length;
        if (length > requestBodyLimit) {
          response.writeHead(413);
          response.end();
          return;
        }
        chunks.push(chunk);
      }
    }
    const document = !grant.reported && method === "GET";
    const abort = new AbortController();
    response.once("close", () => abort.abort());
    let upstream: Response;
    try {
      upstream = await fetch(route.upstream + url.pathname + url.search, {
        method,
        headers: forwardedHeaders(route, request),
        ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
        redirect: "manual",
        signal: abort.signal,
      });
    } catch {
      if (document) report(grant, { kind: "loadFailed", reason: "network", sampledAt: Date.now() });
      response.writeHead(502);
      response.end();
      return;
    }
    const location = upstream.headers.get("location");
    if (location) {
      const target = new URL(location, route.upstream + url.pathname);
      // A redirect off the authorized service would hand this origin's cookies to another page.
      if (target.origin !== route.upstream) {
        await upstream.body?.cancel().catch(() => {});
        response.writeHead(502);
        response.end();
        return;
      }
      response.setHeader("location", route.origin + target.pathname + target.search + target.hash);
    }
    const setCookies = upstream.headers
      .getSetCookie()
      .filter((cookie) => !cookie.startsWith(`${credentialCookie}=`))
      .map((cookie) => cookie.replace(/;\s*domain=[^;]*/gi, ""));
    if (setCookies.length) response.setHeader("set-cookie", setCookies);
    for (const [name, value] of upstream.headers) {
      const header = name.toLowerCase();
      // fetch already decoded the body, so the upstream encoding no longer describes it.
      if (
        hopByHop.has(header) ||
        header === "set-cookie" ||
        header === "location" ||
        header === "content-encoding"
      )
        continue;
      response.setHeader(name, value);
    }
    response.writeHead(upstream.status);
    const html = (upstream.headers.get("content-type") ?? "").includes("html");
    let sniffed = Buffer.alloc(0);
    const reader = method === "HEAD" ? undefined : upstream.body?.getReader();
    try {
      for (;;) {
        const part = await reader?.read();
        if (!part || part.done) break;
        if (document && html && sniffed.length < titleSniffLimit)
          sniffed = Buffer.concat([sniffed, part.value]).subarray(0, titleSniffLimit);
        if (!response.write(part.value)) await once(response, "drain");
      }
    } finally {
      if (document) {
        const title = /<title[^>]*>([^<]*)<\/title>/i.exec(sniffed.toString("utf8"))?.[1]?.trim();
        report(grant, {
          kind: "success",
          accessUrl: route.origin + url.pathname + url.search,
          title: title || null,
          sampledAt: Date.now(),
        });
      }
      response.end();
    }
  }

  private async upgrade(route: Route, request: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = requestUrl(route, request);
    const grant = route.sessions.get(cookies(request).get(credentialCookie) ?? "");
    if (!url || !grant || !(await this.admitted(route, socket, grant))) {
      socket.destroy();
      if (route.changed) void this.closeRoute(route);
      return;
    }
    const target = new URL(route.upstream + url.pathname + url.search);
    target.protocol = "ws:";
    const offered = request.headers["sec-websocket-protocol"];
    const protocols = offered ? offered.split(",").map((value) => value.trim()) : [];
    const cookie = forwardedCookie(request);
    route.upgrades.handleUpgrade(request, socket, head, (client) => {
      route.sockets.add(client);
      const service = new WebSocket(target.href, {
        protocols,
        headers: { origin: route.upstream, ...(cookie ? { cookie } : {}) },
      });
      service.binaryType = "arraybuffer";
      const waiting: (string | Buffer)[] = [];
      service.addEventListener("open", () => {
        for (const data of waiting.splice(0)) service.send(data);
      });
      service.addEventListener("message", (event) => {
        if (client.readyState !== client.OPEN) return;
        if (typeof event.data === "string") client.send(event.data);
        else client.send(Buffer.from(event.data as ArrayBuffer), { binary: true });
      });
      service.addEventListener("close", () => client.close());
      service.addEventListener("error", () => client.close(1011));
      client.on("message", (data, binary) => {
        if (!grant.authorize()) return client.close(1008);
        const bytes = Buffer.isBuffer(data) ? data : Buffer.concat(data as Buffer[]);
        const message = binary ? bytes : bytes.toString("utf8");
        if (service.readyState === WebSocket.OPEN) service.send(message);
        else waiting.push(message);
      });
      const stop = () => {
        route.sockets.delete(client);
        service.close();
      };
      client.on("close", stop);
      client.on("error", stop);
    });
  }

  private async closeRoute(route: Route) {
    if (this.routes.get(route.key) === route) this.routes.delete(route.key);
    for (const grant of [...route.tickets.values(), ...route.sessions.values()]) {
      clearTimeout(grant.expiry);
      report(grant, { kind: "loadFailed", reason: "network", sampledAt: Date.now() });
    }
    route.tickets.clear();
    route.sessions.clear();
    for (const socket of route.sockets) socket.terminate();
    route.sockets.clear();
    route.upgrades.close();
    if (!route.server.listening) return;
    const closed = new Promise<void>((done) => route.server.close(() => done()));
    route.server.closeAllConnections();
    await closed;
  }
}

function report(grant: Grant, result: PrivatePreviewDocument) {
  if (grant.reported) return;
  grant.reported = true;
  grant.onDocument(result);
}

/** Dial the loopback of the listener's own family when it bound a wildcard or loopback address. */
function upstreamOrigin(service: PortService) {
  const listening = service.listeningAddress;
  if (!listening) return null;
  const { kind, address } = listening;
  const local = address === "0.0.0.0" || address === "::" || address === "::1";
  const host =
    kind === "ipv4"
      ? local || address.startsWith("127.")
        ? "127.0.0.1"
        : address
      : local
        ? "[::1]"
        : `[${address}]`;
  return `http://${host}:${service.port}`;
}

function requestUrl(route: Route, request: IncomingMessage) {
  const host = request.headers.host?.toLowerCase();
  if (!request.url || !host || `https://${host}` !== route.origin) return null;
  try {
    return new URL(request.url, route.origin);
  } catch {
    return null;
  }
}

function cookies(request: IncomingMessage) {
  const values = new Map<string, string>();
  for (const pair of request.headers.cookie?.split(";") ?? []) {
    const at = pair.indexOf("=");
    if (at > 0) values.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
  }
  return values;
}

/** The service never sees the credential that admits the device to this origin. */
function forwardedCookie(request: IncomingMessage) {
  return [...cookies(request)]
    .filter(([name]) => name !== credentialCookie)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

function forwardedHeaders(route: Route, request: IncomingMessage) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    const header = name.toLowerCase();
    if (value === undefined || hopByHop.has(header) || header === "cookie") continue;
    for (const item of Array.isArray(value) ? value : [value])
      headers.append(name, header === "origin" && item === route.origin ? route.upstream : item);
  }
  const cookie = forwardedCookie(request);
  if (cookie) headers.set("cookie", cookie);
  headers.set("x-forwarded-host", new URL(route.origin).host);
  headers.set("x-forwarded-proto", "https");
  return headers;
}

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import * as v from "valibot";
const control = process.env.PEER_CONTROL;
if (!control) throw Error("Missing fixture control endpoint");
const streams = new Set<ReadableStreamDefaultController<Uint8Array>>(),
  encoder = new TextEncoder();
type Session = {
  id: string;
  title: string;
  projectID: string;
  location: { directory: string };
  permissions: unknown[];
  parentID?: string | undefined;
  model?: { id: string; variant: string | null };
  revert?: { messageID: string; files: boolean } | null;
  cost: number;
  tokens: { input: 0; output: 0; reasoning: 0; cache: { read: 0; write: 0 } };
  time: { created: number; updated: number };
};
type Entry = {
  sessionID: string;
  id: string;
  type: "user";
  payload: { text: string; files?: unknown[] };
  delivery: "steer" | "queue";
  time: { created: number };
};
type Row = Record<string, unknown> & { id: string };
type Pending = Record<string, unknown> & { id: string; sessionID: string };
// Everything a real service keeps in its database. Callbacks and login attempts stay in memory.
type Database = {
  id: string;
  sessions: Record<string, Session>;
  messages: Record<string, Row[]>;
  ledger: Entry[];
  compactions: (Omit<Entry, "type" | "payload"> & { type: "compaction"; payload: object })[];
  writes: Record<string, number>;
};
const databasePath = process.env.OPENCODE_DB || null;
const database: Database =
  databasePath && existsSync(databasePath)
    ? JSON.parse(readFileSync(databasePath, "utf8"))
    : {
        id: crypto.randomUUID(),
        sessions: {},
        messages: {},
        ledger: [],
        compactions: [],
        writes: {},
      };
function save() {
  if (!databasePath) return;
  writeFileSync(databasePath + ".next", JSON.stringify(database));
  renameSync(databasePath + ".next", databasePath);
}
save();
const sessions = new Map(Object.entries(database.sessions));
const ledger = database.ledger;
const count = (action: string, target: string) => {
  const key = action + ":" + target;
  database.writes[key] = (database.writes[key] ?? 0) + 1;
};
let legacyHistory: unknown[] | null = null,
  pageSize = 0;
const active = new Set<string>(),
  permissions = new Map<string, Pending>(),
  forms = new Map<string, Pending>(),
  replies: unknown[] = [],
  diffs = new Map<string, unknown[]>(),
  mcp = new Map<string, { url: string; headers: Record<string, string> }>(),
  attempts = new Map<string, { status: string; integrationID: string; expiresAt: number }>();
let models: { id: string; variants: { id: string }[] }[] = [
  {
    id: "default",
    variants: [],
  },
];
let limits: unknown = null,
  integrations: unknown[] = [],
  credentials: unknown[] = [];
// A service that the environment starts cannot be reached before its probe, so it is seeded here.
const seed = process.env.PEER_SEED ? JSON.parse(process.env.PEER_SEED) : null;
if (seed?.models) models = seed.models;
if (seed?.credentials) credentials = seed.credentials;
if (seed?.integrations) integrations = seed.integrations;
if (seed && "limits" in seed) limits = seed.limits;
const service = crypto.randomUUID();
const pending = new Set<AbortController>();
async function note(details: object) {
  const abort = new AbortController();
  pending.add(abort);
  try {
    const response = await fetch(control!, {
      method: "POST",
      body: JSON.stringify({ service, pid: process.pid, ...details }),
      signal: abort.signal,
    });
    if (!response.ok) throw Error("Control failed");
  } finally {
    pending.delete(abort);
  }
}
const data = (value: unknown, extra: object = {}) => Response.json({ data: value, ...extra });
const missing = () => new Response(null, { status: 404 });
const refused = (message: string, status = 409) =>
  Response.json({ error: { message } }, { status });
const text = v.string();
async function body<const S extends v.GenericSchema>(req: Request, schema: S) {
  return v.parse(schema, await req.json());
}
async function controlRoute(path: string, req: Request): Promise<Response> {
  if (path === "/control/ledger") return Response.json(ledger);
  if (path === "/control/state")
    return Response.json({
      database: database.id,
      writes: database.writes,
      compactions: database.compactions,
      sessions: database.sessions,
      messages: database.messages,
      replies,
      mcp: [...mcp.keys()],
      streams: streams.size,
    });
  if (path === "/control/history") {
    legacyHistory = await body(req, v.array(v.unknown()));
    return new Response("ok");
  }
  if (path === "/control/emit") {
    const frame = await req.json();
    for (const stream of streams)
      stream.enqueue(encoder.encode("data: " + JSON.stringify(frame) + "\n\n"));
    return new Response("ok");
  }
  if (path === "/control/drop-streams") {
    for (const stream of [...streams]) {
      streams.delete(stream);
      stream.close();
    }
    return new Response("ok");
  }
  if (path === "/control/set") {
    const set = await body(
      req,
      v.object({
        pageSize: v.optional(v.number()),
        models: v.optional(
          v.array(v.looseObject({ id: text, variants: v.array(v.object({ id: text })) })),
        ),
        limits: v.optional(v.unknown()),
        integrations: v.optional(v.array(v.unknown())),
        credentials: v.optional(v.array(v.unknown())),
        active: v.optional(v.object({ sessionID: text, value: v.boolean() })),
        messages: v.optional(
          v.object({
            sessionID: text,
            rows: v.array(v.looseObject({ id: text })),
            append: v.optional(v.boolean()),
          }),
        ),
        permission: v.optional(v.looseObject({ id: text, sessionID: text })),
        form: v.optional(v.looseObject({ id: text, sessionID: text })),
        diff: v.optional(v.object({ key: text, files: v.array(v.unknown()) })),
        attempt: v.optional(v.object({ id: text, status: text })),
      }),
    );
    if (set.pageSize !== undefined) pageSize = set.pageSize;
    if (set.models) models = set.models;
    if ("limits" in set) limits = set.limits;
    if (set.integrations) integrations = set.integrations;
    if (set.credentials) credentials = set.credentials;
    if (set.active)
      if (set.active.value) active.add(set.active.sessionID);
      else active.delete(set.active.sessionID);
    if (set.messages) {
      const prior = set.messages.append ? (database.messages[set.messages.sessionID] ?? []) : [];
      database.messages[set.messages.sessionID] = [...prior, ...set.messages.rows];
      save();
    }
    if (set.permission) permissions.set(set.permission.id, set.permission);
    if (set.form) forms.set(set.form.id, set.form);
    if (set.diff) diffs.set(set.diff.key, set.diff.files);
    if (set.attempt) {
      const attempt = attempts.get(set.attempt.id);
      if (attempt) attempt.status = set.attempt.status;
    }
    return new Response("ok");
  }
  if (path === "/control/mcp-call") {
    // The service calls a registered tool server the way a model turn would.
    const call = await body(
      req,
      v.object({ server: text, name: text, arguments: v.record(text, v.unknown()) }),
    );
    const server = mcp.get(call.server);
    if (!server) return refused("MCP server is not registered", 404);
    let id = 0;
    const rpc = async (method: string, params: unknown) => {
      const response = await fetch(server.url, {
        method: "POST",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      });
      if (!response.ok) throw Error("MCP HTTP " + response.status);
      return v.parse(
        v.object({ result: v.optional(v.unknown()), error: v.optional(v.unknown()) }),
        await response.json(),
      );
    };
    const initialized = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "opencode-peer", version: "2.3.0" },
    });
    const listed = await rpc("tools/list", {});
    const called = await rpc("tools/call", { name: call.name, arguments: call.arguments });
    return Response.json({ initialized, listed, called });
  }
  return missing();
}
function view(session: Session) {
  const { revert, ...rest } = session;
  return revert ? { ...rest, revert } : rest;
}
function quiet(sessionID: string) {
  return !active.has(sessionID);
}
async function sessionRoute(
  session: Session,
  rest: string[],
  req: Request,
  url: URL,
): Promise<Response> {
  const sessionID = session.id,
    [action, id, verb] = rest;
  const rows = () => (database.messages[sessionID] ??= []);
  if (!action) {
    if (req.method === "PATCH") {
      const patch = await body(
        req,
        v.object({ permissions: v.optional(v.array(v.unknown())), title: v.optional(text) }),
      );
      if (patch.permissions) session.permissions = patch.permissions;
      if (patch.title !== undefined) session.title = patch.title;
      session.time.updated = Date.now();
      count("permissions", sessionID);
      save();
    }
    return data(view(session));
  }
  if (action === "prompt" && req.method === "POST") {
    const input = await body(
      req,
      v.object({
        id: text,
        text,
        delivery: v.picklist(["steer", "queue"]),
        files: v.optional(v.array(v.object({ uri: text, mime: v.optional(text) }))),
      }),
    );
    const prior = ledger.find((e) => e.sessionID === sessionID && e.id === input.id);
    const entry: Entry = prior ?? {
      id: input.id,
      sessionID,
      type: "user",
      payload: { text: input.text, ...(input.files && { files: input.files }) },
      delivery: input.delivery,
      time: { created: Date.now() },
    };
    if (!prior) {
      ledger.push(entry);
      rows().push({
        id: entry.id,
        type: "user",
        text: input.text,
        ...(input.files && { files: input.files }),
        ...(session.model && { model: session.model }),
        time: entry.time,
      });
      count("prompt", sessionID);
      save();
    }
    await note({ kind: "postSeen", id: entry.id, sessionID });
    return data(entry);
  }
  if (action === "compact" && req.method === "POST") {
    const input = await body(req, v.object({ id: text, delivery: v.literal("steer") }));
    const prior = database.compactions.find((e) => e.sessionID === sessionID && e.id === input.id);
    const entry = prior ?? {
      id: input.id,
      sessionID,
      type: "compaction" as const,
      payload: {},
      delivery: input.delivery,
      time: { created: Date.now() },
    };
    if (!prior) database.compactions.push(entry);
    count("compact", sessionID);
    save();
    await note({ kind: "compactSeen", id: entry.id, sessionID });
    return data(entry);
  }
  if (action === "message" && id) {
    const row = rows().find((r) => r.id === id);
    return row ? data(row) : missing();
  }
  if (action === "message") {
    const cursor = url.searchParams.get("cursor");
    await note({ kind: "history", sessionID, cursor: cursor ?? "" });
    if (legacyHistory) return data(legacyHistory.slice(), { cursor: {} });
    const all = rows(),
      start = cursor ? Number(cursor) : 0,
      end = pageSize ? start + pageSize : all.length;
    return data(all.slice(start, end), { cursor: end < all.length ? { next: String(end) } : {} });
  }
  if (action === "inbox")
    return data([
      ...ledger.filter((r) => r.sessionID === sessionID),
      ...database.compactions.filter((r) => r.sessionID === sessionID),
    ]);
  if (action === "active") return data({ active: active.has(sessionID) });
  if (action === "interrupt" && req.method === "POST") {
    const interrupted = active.delete(sessionID);
    count("interrupt", sessionID);
    return Response.json({ interrupted });
  }
  if (action === "fork" && req.method === "POST") {
    const input = await body(req, v.object({ before: v.optional(text) }));
    if (!quiet(sessionID)) return refused("Session is running");
    const all = rows(),
      at = input.before === undefined ? all.length : all.findIndex((r) => r.id === input.before);
    if (at < 0) return refused("Unknown fork boundary", 400);
    const now = Date.now();
    const child: Session = {
      ...session,
      id: "ses_fork" + crypto.randomUUID().replaceAll("-", ""),
      revert: null,
      time: { created: now, updated: now },
    };
    sessions.set(child.id, child);
    database.sessions[child.id] = child;
    database.messages[child.id] = structuredClone(all.slice(0, at));
    count("fork", sessionID);
    save();
    return data(view(child));
  }
  if (action === "revert") {
    if (!quiet(sessionID)) return refused("Session is running");
    if (req.method === "DELETE") {
      session.revert = null;
      count("revert.clear", sessionID);
      save();
      return data(view(session));
    }
    if (id === "commit" && req.method === "POST") {
      const staged = session.revert;
      if (!staged) return refused("No staged revert");
      const all = rows(),
        at = all.findIndex((r) => r.id === staged.messageID);
      if (at < 0) return refused("Staged boundary is gone");
      database.messages[sessionID] = all.slice(0, at);
      session.revert = null;
      count("revert.commit", sessionID);
      save();
      return data(view(session));
    }
    if (req.method === "POST") {
      const input = await body(req, v.object({ messageID: text, files: v.boolean() }));
      if (!rows().some((r) => r.id === input.messageID))
        return refused("Unknown revert boundary", 400);
      session.revert = input;
      count("revert.stage", sessionID);
      count("revert.stage.files=" + input.files, sessionID);
      save();
      return data(view(session));
    }
  }
  if (action === "model" && req.method === "POST") {
    const input = await body(
      req,
      v.object({ modelID: text, variant: v.optional(v.nullable(text)) }),
    );
    const model = models.find((m) => m.id === input.modelID),
      variant = input.variant ?? null;
    if (!model || (variant !== null && !model.variants.some((x) => x.id === variant)))
      return refused("Unknown model or variant", 400);
    session.model = { id: model.id, variant };
    count("model", sessionID);
    save();
    await note({ kind: "modelApplied", sessionID, id: model.id + (variant ? "#" + variant : "") });
    return data({ model: session.model });
  }
  if (action === "permission" || action === "form") {
    const live = action === "permission" ? permissions : forms;
    if (!id) return data([...live.values()].filter((p) => p.sessionID === sessionID));
    const request = live.get(id);
    if (!request || request.sessionID !== sessionID) return missing();
    if (!verb) return data(request);
    if (req.method !== "POST" || (verb !== "reply" && verb !== "cancel")) return missing();
    const answer = verb === "cancel" ? null : await req.json();
    live.delete(id);
    replies.push({ kind: action, id, sessionID, verb, body: answer });
    count(action + "." + verb, id);
    return new Response(null, { status: 204 });
  }
  if (action === "diff")
    return data(diffs.get(sessionID + ":" + (url.searchParams.get("messageID") ?? "")) ?? []);
  return missing();
}
const portFlag = process.argv.indexOf("--port");
const server = Bun.serve({
  hostname: "127.0.0.1",
  // A restarted external service comes back on the address it was registered under.
  port: portFlag < 0 ? 0 : Number(process.argv[portFlag + 1] ?? 0),
  idleTimeout: 0,
  async fetch(req): Promise<Response> {
    const url = new URL(req.url),
      path = url.pathname;
    if (path.startsWith("/control/")) return controlRoute(path, req);
    const password = process.env.OPENCODE_PASSWORD;
    if (
      password &&
      req.headers.get("Authorization") !==
        "Basic " + Buffer.from("opencode:" + password).toString("base64")
    )
      return new Response(null, { status: 401 });
    if (path === "/api/info")
      return Response.json({
        version: process.env.PEER_VERSION ?? "2.3.0",
        pid: process.pid,
        urls: [server.url.href],
        paths: { tmp: service, ...(databasePath && { data: databasePath }) },
        ...(databasePath && { database: database.id }),
      });
    if (path === "/api/event") {
      let sub: ReadableStreamDefaultController<Uint8Array>;
      return new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            sub = c;
            streams.add(c);
            c.enqueue(
              encoder.encode(
                'data: {"id":"evt_connected","type":"server.connected","data":{}}\n\n',
              ),
            );
            void note({ kind: "sseAttached" }).catch(() => {});
          },
          cancel() {
            streams.delete(sub);
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    }
    if (path === "/api/model") return data(models);
    if (path === "/api/experimental/usage/limits") return data(limits);
    if (path === "/api/integration") return data(integrations);
    if (path === "/api/credential") return data(credentials);
    if (path === "/api/experimental/mcp" && req.method === "POST" && !process.env.PEER_NO_MCP) {
      const input = await body(
        req,
        v.object({
          name: text,
          config: v.object({
            type: v.literal("remote"),
            url: text,
            headers: v.optional(v.record(text, text), {}),
          }),
        }),
      );
      mcp.set(input.name, input.config);
      count("mcp", input.name);
      return data({ name: input.name, status: "connected" });
    }
    const oauth = /^\/api\/integration\/([^/]+)\/oauth(?:\/([^/]+))?(?:\/(complete|cancel))?$/.exec(
      path,
    );
    if (oauth) {
      const [, integrationID = "", attemptID, verb] = oauth;
      if (!attemptID && req.method === "POST") {
        const id = "oat_" + crypto.randomUUID().replaceAll("-", ""),
          expiresAt = Date.now() + 600000;
        attempts.set(id, { status: "pending", integrationID, expiresAt });
        count("oauth.connect", integrationID);
        return data({
          attemptID: id,
          url: server.url.origin + "/authorize/" + id,
          time: { expires: expiresAt },
        });
      }
      const attempt = attemptID ? attempts.get(attemptID) : undefined;
      if (!attempt || attempt.integrationID !== integrationID) return missing();
      if (verb === "cancel") attempt.status = "failed";
      if (verb === "complete" && attempt.status === "pending") attempt.status = "complete";
      return data({ status: attempt.status, time: { expires: attempt.expiresAt } });
    }
    if (path === "/api/session" && req.method === "GET") {
      const directory = url.searchParams.get("location[directory]");
      return data(
        [...sessions.values()]
          .filter((s) => !directory || s.location.directory === directory)
          .map(view),
        { cursor: {} },
      );
    }
    if (path === "/api/session" && req.method === "POST") {
      const input = await body(
        req,
        v.object({
          id: text,
          title: text,
          location: v.object({ directory: text }),
          permissions: v.array(v.unknown()),
          parentID: v.optional(text),
        }),
      );
      const now = Date.now();
      const prior = sessions.get(input.id);
      const session: Session = prior ?? {
        ...input,
        projectID: "global",
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: now, updated: now },
      };
      sessions.set(session.id, session);
      database.sessions[session.id] = session;
      count("session", session.id);
      save();
      await note({ kind: "sessionSeen", sessionID: session.id });
      return data(view(session));
    }
    const [, , , sessionID, ...rest] = path.split("/");
    const session = sessionID ? sessions.get(decodeURIComponent(sessionID)) : undefined;
    if (!path.startsWith("/api/session/") || !session) return missing();
    return sessionRoute(session, rest.map(decodeURIComponent), req, url);
  },
});
const owned = process.argv.includes("--stdio");
console.log(
  owned ? JSON.stringify({ url: server.url.origin }) : "server listening on " + server.url.origin,
);
await note({ kind: "ready", url: server.url.origin, database: database.id });
async function close() {
  for (const p of pending) p.abort();
  await server.stop(true);
  await note({ kind: "exit" });
}
process.once("SIGTERM", () => {
  void close().finally(() => process.exit(0));
});

if (owned) {
  process.stdin.once("end", () => {
    void close().finally(() => process.exit(0));
  });
  process.stdin.resume();
}

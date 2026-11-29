import * as v from "valibot";
const control = process.env.PEER_CONTROL;
if (!control) throw Error("Missing fixture control endpoint");
const streams = new Set<ReadableStreamDefaultController<Uint8Array>>(),
  encoder = new TextEncoder();
const sessions = new Map<
  string,
  { id: string; title: string; location: { directory: string }; permissions: unknown[] }
>();
const ledger: {
  sessionID: string;
  id: string;
  type: "user";
  payload: { text: string };
  delivery: "steer";
  time: { created: number };
}[] = [];
let history: unknown[] = [];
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
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 0,
  async fetch(req): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path.startsWith("/control/")) {
      if (path === "/control/ledger") return Response.json(ledger);
      if (path === "/control/history") {
        history = v.parse(v.array(v.unknown()), await req.json());
        return new Response("ok");
      }
      if (path === "/control/emit") {
        const data = await req.json();
        for (const stream of streams)
          stream.enqueue(encoder.encode("data: " + JSON.stringify(data) + "\n\n"));
        return new Response("ok");
      }
    }
    const password = process.env.OPENCODE_PASSWORD;
    if (
      password &&
      req.headers.get("Authorization") !==
        "Basic " + Buffer.from("opencode:" + password).toString("base64")
    )
      return new Response(null, { status: 401 });
    if (path === "/api/info")
      return Response.json({
        version: "2.3.0",
        pid: process.pid,
        urls: [server.url.href],
        paths: { tmp: service },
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
          },
          cancel() {
            streams.delete(sub);
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    }
    if (path === "/api/session" && req.method === "POST") {
      const session = v.parse(
        v.object({
          id: v.string(),
          title: v.string(),
          location: v.object({ directory: v.string() }),
          permissions: v.array(v.unknown()),
        }),
        await req.json(),
      );
      sessions.set(session.id, session);
      return Response.json({ data: session });
    }
    const [, , , sessionID, action] = path.split("/");
    if (!sessionID || !sessions.has(sessionID)) return new Response(null, { status: 404 });
    if (!action) return Response.json({ data: sessions.get(sessionID) });
    if (action === "prompt" && req.method === "POST") {
      const body = v.parse(
        v.object({ id: v.string(), text: v.string(), delivery: v.literal("steer") }),
        await req.json(),
      );
      const entry = {
        id: body.id,
        sessionID,
        type: "user" as const,
        payload: { text: body.text },
        delivery: body.delivery,
        time: { created: Date.now() },
      };
      ledger.push(entry);
      await note({ kind: "postSeen", id: entry.id, sessionID });
      return Response.json({ data: entry });
    }
    if (action === "message") {
      const rows = history.slice();
      await note({ kind: "history", sessionID });
      return Response.json({ data: rows, cursor: {} });
    }
    if (action === "inbox")
      return Response.json({ data: ledger.filter((r) => r.sessionID === sessionID) });
    return new Response(null, { status: 404 });
  },
});
const owned = process.argv.includes("--stdio");
console.log(
  owned ? JSON.stringify({ url: server.url.origin }) : "server listening on " + server.url.origin,
);
await note({ kind: "ready", url: server.url.origin });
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

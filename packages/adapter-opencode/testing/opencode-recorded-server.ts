type Frame =
  | {
      kind: "frame";
      direction: "toExecutor";
      channel: "http";
      frame: { method: string; path: string; body: unknown };
    }
  | {
      kind: "frame";
      direction: "fromExecutor";
      channel: "http";
      frame: { status: number; body: unknown };
    }
  | {
      kind: "frame";
      direction: "fromExecutor";
      channel: "sse";
      frame: { event: string; data: { type: string; data: Record<string, unknown> } };
    };
type Step =
  | { kind: "event"; text: string }
  | {
      kind: "request";
      gate: string;
      method: string;
      path: string;
      body: unknown;
      status: number;
      reply: unknown;
    };

const gates: readonly [RegExp, string][] = [
  [/\/prompt$/, "prompt"],
  [/\/interrupt$/, "interrupt"],
  [/\/compact$/, "compact"],
  [/\/permission\/[^/]+\/reply$/, "reply"],
  [/\/form\/[^/]+\/reply$/, "reply"],
];
const gateOf = (method: string, path: string) =>
  method === "POST" ? (gates.find(([pattern]) => pattern.test(path))?.[1] ?? null) : null;

export function openRecordedServer(recording: string, version = "2.4.4") {
  const rows = recording
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Frame | { kind: "header" });
  const steps: Step[] = [];
  const reads = new Map<string, { status: number; reply: unknown }>();
  let session: string | null = null;
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    if (!row || row.kind !== "frame") continue;
    if (row.channel === "sse") {
      if (row.frame.data.type !== "server.connected")
        steps.push({ kind: "event", text: JSON.stringify(row.frame.data) });
      continue;
    }
    if (row.direction !== "toExecutor") continue;
    const answer = rows[index + 1];
    const reply =
      answer?.kind === "frame" && answer.direction === "fromExecutor" && answer.channel === "http"
        ? answer.frame
        : { status: 204, body: null };
    const { method, path, body } = row.frame;
    if (method === "POST" && path === "/api/session") {
      const data = (reply.body as { data?: { id?: string } } | null)?.data;
      session ??= data?.id ?? null;
      continue;
    }
    const gate = gateOf(method, path);
    if (gate)
      steps.push({
        kind: "request",
        gate,
        method,
        path,
        body,
        status: reply.status,
        reply: reply.body,
      });
    else reads.set(method + " " + path, { status: reply.status, reply: reply.body });
  }
  const ids = new Map<string, string>();
  const swap = (text: string) => {
    let out = text;
    for (const [from, to] of ids) out = out.replaceAll(from, to);
    return out;
  };
  let cursor = 0;
  let wake = Promise.withResolvers<void>();
  const streams = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();
  const send = (text: string) => {
    for (const stream of streams) stream.enqueue(encoder.encode("data: " + text + "\n\n"));
  };
  const pump = () => {
    while (cursor < steps.length) {
      const step = steps[cursor];
      if (!step || step.kind !== "event") return;
      cursor++;
      send(swap(step.text));
    }
  };
  const info = { version, pid: 1, urls: [], paths: { tmp: "/tmp/opencode-recorded" } };
  let sessionInfo: Record<string, unknown> | null = null;
  const json = (status: number, body: unknown) =>
    status === 204 || body === null
      ? new Response(null, { status })
      : new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const path = url.pathname + url.search;
      const method = request.method;
      const text = method === "GET" || method === "DELETE" ? "" : await request.text();
      const body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
      if (path === "/api/info") return json(200, info);
      if (url.pathname === "/api/event") {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            streams.add(controller);
            controller.enqueue(
              encoder.encode(
                "data: " +
                  JSON.stringify({
                    id: "evt_connected",
                    type: "server.connected",
                    data: { stream: "replay" },
                  }) +
                  "\n\n",
              ),
            );
          },
          cancel() {
            streams.clear();
          },
        });
        return new Response(stream, { headers: { "content-type": "text/event-stream" } });
      }
      if (method === "POST" && url.pathname === "/api/session" && body) {
        if (session && typeof body.id === "string") ids.set(session, body.id);
        sessionInfo = {
          id: body.id,
          location: body.location,
          permissions: body.permissions ?? [],
          model: { id: "stub-model", providerID: "stub", variant: "default" },
          time: { created: 1 },
        };
        return json(200, { data: sessionInfo });
      }
      if (
        method === "GET" &&
        sessionInfo &&
        url.pathname === "/api/session/" + String(sessionInfo.id)
      )
        return json(200, { data: sessionInfo });
      if (url.pathname === "/api/session/active") return json(200, { data: {} });
      const gate = gateOf(method, url.pathname);
      if (gate) {
        for (;;) {
          pump();
          const step = steps[cursor];
          if (step?.kind === "request" && step.gate === gate) {
            const recordedId = (step.body as { id?: unknown } | null)?.id;
            if (
              typeof recordedId === "string" &&
              typeof body?.id === "string" &&
              recordedId !== body.id
            )
              ids.set(recordedId, body.id);
            cursor++;
            const reply = step.reply === null ? null : JSON.parse(swap(JSON.stringify(step.reply)));
            queueMicrotask(() => {
              pump();
              wake.resolve();
            });
            return json(step.status, reply);
          }
          if (cursor >= steps.length)
            return json(409, { message: "Recording has no such request" });
          await wake.promise;
          wake = Promise.withResolvers<void>();
        }
      }
      const unswap = (value: string) => {
        let out = value;
        for (const [from, to] of ids) out = out.replaceAll(to, from);
        return out;
      };
      const read = reads.get(method + " " + unswap(path));
      if (read)
        return json(
          read.status,
          read.reply === null ? null : JSON.parse(swap(JSON.stringify(read.reply))),
        );
      if (method === "GET" && /\/(message|permission|form|inbox)$/.test(url.pathname))
        return json(200, { data: [], cursor: { previous: null, next: null } });
      return json(404, { message: "Not in the recording: " + method + " " + path });
    },
  });
  return {
    url: server.url.href,
    remaining: () =>
      steps
        .slice(cursor)
        .filter((step) => step.kind === "request")
        .map((step) => step.gate),
    close: () => server.stop(true),
  };
}

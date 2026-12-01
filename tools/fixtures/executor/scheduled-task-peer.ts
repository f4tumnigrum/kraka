import { appendFileSync } from "node:fs";
import * as v from "valibot";

// A native peer owned by the test. It outlives the daemon, keeps its own delivery ledger and
// holds every root at its start and at its end until the test releases it.
const [ledger] = process.argv.slice(2);
if (!ledger || !process.send) throw Error("Expected a ledger path and a private channel");
const send = process.send.bind(process);
const delivery = v.object({
  attemptId: v.string(),
  deliveryId: v.string(),
  messageId: v.string(),
  sessionId: v.string(),
  text: v.string(),
});
type Step =
  | { kind: "started"; at: number }
  | { kind: "background"; itemId: string }
  | { kind: "ended"; outcome: "completed" | "failed"; at: number };
type Root = v.InferOutput<typeof delivery> & { root: string; itemId: string; steps: Step[] };
const roots = new Map<string, Root>();
let changed = Promise.withResolvers<void>();
function notify() {
  const previous = changed;
  changed = Promise.withResolvers<void>();
  previous.resolve();
}
const record = (row: object) => appendFileSync(ledger, JSON.stringify(row) + "\n");
const command = v.object({
  id: v.string(),
  op: v.picklist(["start", "background", "finish", "fail", "roots"]),
  deliveryId: v.optional(v.string()),
  at: v.optional(v.number()),
});
process.on("message", (raw: unknown) => {
  const { id, op, deliveryId, at } = v.parse(command, raw);
  if (op === "roots") {
    send({ reply: id, roots: [...roots.values()].map(({ steps: _steps, ...root }) => root) });
    return;
  }
  const root = deliveryId === undefined ? undefined : roots.get(deliveryId);
  if (!root) {
    send({ reply: id, error: "Unknown delivery " + deliveryId });
    return;
  }
  const time = at ?? Date.now();
  let itemId: string | undefined;
  if (op === "start") root.steps.push({ kind: "started", at: time });
  else if (op === "background") {
    itemId = "background-" + crypto.randomUUID();
    root.steps.push({ kind: "background", itemId });
  } else
    root.steps.push({ kind: "ended", outcome: op === "finish" ? "completed" : "failed", at: time });
  record({ step: op, deliveryId, root: root.root, ...(itemId ? { itemId } : {}) });
  notify();
  send({ reply: id, root: root.root, ...(itemId ? { itemId } : {}) });
});
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 0,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/deliver") {
      const input = v.parse(delivery, await request.json());
      let root = roots.get(input.deliveryId);
      // The same delivery written again is the same root. The ledger shows the repeat.
      record({ step: root ? "duplicate" : "delivered", ...input });
      if (!root) {
        root = {
          ...input,
          root: "root-" + input.deliveryId,
          itemId: "item-" + input.deliveryId,
          steps: [],
        };
        roots.set(input.deliveryId, root);
        send({ event: "delivered", ...input, root: root.root });
      }
      return Response.json({ root: root.root, itemId: root.itemId });
    }
    if (url.pathname === "/next") {
      const root = roots.get(url.searchParams.get("delivery") ?? "");
      const after = Number(url.searchParams.get("after"));
      if (!root) return new Response(null, { status: 404 });
      for (;;) {
        const step = root.steps[after];
        if (step) return Response.json(step);
        if (request.signal.aborted) return new Response(null, { status: 499 });
        await Promise.race([
          changed.promise,
          new Promise<void>((resolve) =>
            request.signal.addEventListener("abort", () => resolve(), { once: true }),
          ),
        ]);
      }
    }
    return new Response(null, { status: 404 });
  },
});
send({ event: "ready", origin: server.url.origin });
process.once("disconnect", () => {
  void server.stop(true);
  process.exit(0);
});

import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import * as v from "valibot";

// One native process that serves every session of its instance. The test drives each root through the control socket.
const control = process.env.PEER_CONTROL,
  ledger = process.env.PEER_LEDGER;
if (!control || !ledger) throw Error("Missing peer control or ledger");
const handle = process.pid;
// A process ID can return with a later process. The instance tells two peer processes apart.
const instance = crypto.randomUUID();
const log = (event: string, session: string) =>
  appendFileSync(ledger, `${JSON.stringify({ handle, event, id: null, session })}\n`);
const write = (frame: object) => process.stdout.write(`${JSON.stringify(frame)}\n`);
const roots = new Map<string, string>();
const ws = new WebSocket(control);
await new Promise<void>((resolve, reject) => {
  ws.onopen = () => resolve();
  ws.onerror = () => reject(Error("Peer control socket"));
});
const note = (event: string, session = "", details: object = {}) =>
  ws.send(
    JSON.stringify({
      event,
      handle,
      instance,
      epoch: 1,
      session,
      root: roots.get(session) ?? "",
      ...details,
    }),
  );
ws.onmessage = (message) => {
  const [action, session] = String(message.data).split(" ");
  const root = session && roots.get(session);
  if (!session || !root || (action !== "finish" && action !== "stop"))
    throw Error("Unexpected action " + message.data);
  const outcome = action === "finish" ? "completed" : "stopped";
  log("root-ended", session);
  write({ event: "ended", session, root, outcome, at: Date.now() });
  note("root-ended", session, { outcome });
  roots.delete(session);
};
log("spawn", "");
note("spawn");
const request = v.object({
  op: v.picklist(["turn", "interrupt"]),
  session: v.string(),
  root: v.string(),
  text: v.optional(v.string()),
});
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const r = v.parse(request, JSON.parse(line));
  log(r.op, r.session);
  if (r.op === "turn") {
    roots.set(r.session, r.root);
    note("turn", r.session, { text: r.text });
  } else {
    if (roots.get(r.session) !== r.root) throw Error("Foreign interrupt");
    // The interrupt is received and never answered.
    note("interrupt-received", r.session);
  }
}
log("exit", "");
ws.close();

import * as v from "valibot";
import { StopResultSchema } from "@kraka/protocol";
import type { FirstSendStore } from "@kraka/environment";
import { startWriter } from "../../packages/daemon/src/host/writer-host";
import { sharedChildFamily } from "./force-stop-family";

// A real writer whose only changes are the ones a test asks for: a faster stop deadline,
// a family with one shared native child, or one lost force reply.
const [state, rate, mode] = process.argv.slice(2);
const scale = Number(rate);
if (!state || !(scale >= 1)) throw Error("Expected a state directory and a clock rate");
let store: FirstSendStore | undefined;
const published = new Set<string>();
function publishTimeouts() {
  const rows =
    store?.db
      .query<{ data: string }, []>(
        "SELECT data FROM round_stops WHERE json_extract(data,'$.timedOutAt') IS NOT NULL",
      )
      .all() ?? [];
  for (const row of rows) {
    const stop = v.parse(StopResultSchema, JSON.parse(row.data));
    if (published.has(stop.stopCommandId)) continue;
    published.add(stop.stopCommandId);
    process.send?.({ kind: "stopTimedOut", stopCommandId: stop.stopCommandId });
  }
}
let dropped = false;
const writer = await startWriter(state, null, {
  stopClock: {
    now: Date.now,
    monotonic: () => performance.now() * scale,
    after(ms, fn) {
      const timer = setTimeout(() => {
        fn();
        publishTimeouts();
      }, ms / scale);
      timer.unref();
      return () => clearTimeout(timer);
    },
  },
  ...(mode === "shared" ? { families: [sharedChildFamily] } : {}),
  opened(opened) {
    store = opened;
  },
  committed(request) {
    if (mode !== "lost-reply" || dropped || request.method !== "round.forceStop") return;
    dropped = true;
    return "disconnect";
  },
});
if (writer.kind !== "ready") throw Error("Expected owned writer");
const close = writer.close;
async function shutdown() {
  await close();
  if (process.connected) process.disconnect?.();
}
process.stdin.once("end", shutdown);
process.stdin.resume();
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
console.log(JSON.stringify({ kind: writer.kind, publication: writer.instance }));

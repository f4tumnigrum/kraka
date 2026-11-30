import * as v from "valibot";
import { Journal } from "./route-network";

const row = v.object({
  kind: v.string(),
  key: v.string(),
  session: v.string(),
  detail: v.unknown(),
});
export function claudePeerControl() {
  const events = new Journal<v.InferOutput<typeof row>>();
  const recent: { at: number; kind: string; session: string; key: string; detail: unknown }[] = [];
  const peers = new Map<string, Bun.ServerWebSocket<null>>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, s) {
      if (s.upgrade(req, { data: null })) return;
      return new Response(null, { status: 400 });
    },
    websocket: {
      data: null as null,
      message(ws, raw) {
        const e = v.parse(row, JSON.parse(String(raw)));
        // The last word of a closing CLI must not take the conversation from the one that follows it.
        if (e.kind !== "eof") peers.set(e.session, ws);
        events.push(e);
        recent.push({
          at: Date.now(),
          kind: e.kind,
          session: e.session,
          key: e.key,
          detail: e.detail,
        });
      },
    },
  });
  return {
    recent: () => recent.slice(-24),
    totalInputs: () => events.items.filter((e) => e.kind === "input").length,
    url: "ws://127.0.0.1:" + server.port,
    waitFor(kind: string, session: string, key: string) {
      return events.until((e) => e.kind === kind && e.session === session && e.key === key);
    },
    count(kind: string, session: string, key: string) {
      return events.items.filter((e) => e.kind === kind && e.session === session && e.key === key)
        .length;
    },
    /** Asks the peer of one conversation to emit a held frame or call a provided tool. */
    command(session: string, name: string, detail: object | null = null) {
      const peer = peers.get(session);
      if (!peer) throw Error("No fixture CLI for session " + session);
      peer.send(JSON.stringify({ kind: "command", session, name, detail }));
    },
    countFor(kind: string, session: string) {
      return events.items.filter((e) => e.kind === kind && e.session === session).length;
    },
    details(kind: string, session: string) {
      return events.items.flatMap((e) =>
        e.kind === kind && e.session === session ? [e.detail] : [],
      );
    },
    /** Waits for the event of one conversation whose detail the caller recognizes. */
    where(kind: string, session: string, match: (detail: unknown) => boolean) {
      return events.until((e) => e.kind === kind && e.session === session && match(e.detail));
    },
    until(kind: string, session: string, since = 0) {
      return events.until((e) => e.kind === kind && e.session === session, since);
    },
    get length() {
      return events.items.length;
    },
    release(session: string, key: string) {
      peers.get(session)?.send(JSON.stringify({ kind: "release", session, key }));
    },
    releaseHeld() {
      for (const e of events.items)
        if (e.kind === "held")
          peers
            .get(e.session)
            ?.send(JSON.stringify({ kind: "release", session: e.session, key: e.key }));
    },
    async close() {
      try {
        await Promise.all(
          [...peers.keys()].filter(Boolean).map((session) =>
            events
              .until((e) => e.kind === "eof" && e.session === session)
              .catch((cause) => {
                throw new Error("Waiting for CLI stdin EOF in session " + session, { cause });
              }),
          ),
        );
      } finally {
        await server.stop(true);
      }
    },
  };
}

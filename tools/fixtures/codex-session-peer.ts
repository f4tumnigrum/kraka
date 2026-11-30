import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as v from "valibot";

type Row = Record<string, unknown>;
type Saved = { session: string; epoch: number; turns: Row[] };
type Host = {
  session(): string;
  root(): string;
  statePath(): string;
  saved(): Saved;
  frame(recording: string, seq: number): Row;
  write(frame: unknown): void;
  note(event: string, details?: object): void;
};
const optional = v.object({ requests: v.array(v.string()), notices: v.array(v.string()) });
/** Optional methods a test switches on by writing `session-actions.json` beside the native history. */
export function advertisedActions(directory: string | undefined) {
  const path = directory && join(directory, "session-actions.json");
  return path && existsSync(path)
    ? v.parse(optional, JSON.parse(readFileSync(path, "utf8")))
    : { requests: [], notices: [] };
}
const tokens = (input: number, cached: number, output: number, reasoning: number) => ({
  inputTokens: input,
  cachedInputTokens: cached,
  outputTokens: output,
  reasoningOutputTokens: reasoning,
  totalTokens: input + output,
});
const usage = {
  first: { last: tokens(100, 20, 30, 5), total: tokens(100, 20, 30, 5) },
  second: { last: tokens(50, 10, 20, 0), total: tokens(150, 30, 50, 5) },
};
/** Fork, revert, paged history, compact and token snapshots for the controlled Codex peer. */
export function sessionActions(host: Host) {
  let maintenance = "";
  const maintenanceFrame = (seq: number) =>
    JSON.parse(
      JSON.stringify(host.frame("compact", seq), (key, value) =>
        key === "threadId"
          ? host.session()
          : key === "turnId" ||
              key === "rootTurnId" ||
              (key === "id" && typeof value === "string" && /^019b76da-abe8/.test(value))
            ? maintenance
            : value,
      ),
    );
  return {
    request(method: string, id: number, p: Row) {
      if (method === "thread/turns/list") {
        const turns = host.saved().turns,
          start = p.cursor == null ? 0 : Number(p.cursor);
        host.write({
          id,
          result: {
            data: turns.slice(start, start + 1),
            nextCursor: start + 1 < turns.length ? String(start + 1) : null,
          },
        });
        return true;
      }
      if (method === "thread/fork") {
        const source = host.saved(),
          at = source.turns.findIndex((t) => t.id === p.lastTurnId);
        if (at < 0) throw Error("Fork boundary is not in this thread");
        const child = crypto.randomUUID(),
          turns = source.turns.slice(0, at + 1);
        writeFileSync(
          join(dirname(host.statePath()), child + ".json"),
          JSON.stringify({ session: child, epoch: 0, turns, forkedFromId: source.session }),
        );
        host.note("forked", { child, lastTurnId: p.lastTurnId, turns: turns.map((t) => t.id) });
        host.write({ id, result: { thread: { id: child, forkedFromId: source.session, turns } } });
        return true;
      }
      if (method === "thread/revert") {
        const history = host.saved(),
          at = history.turns.findIndex((t) => t.id === p.beforeTurnId);
        if (at < 0) throw Error("Revert boundary is not in this thread");
        history.turns.splice(at);
        writeFileSync(host.statePath(), JSON.stringify(history));
        host.note("reverted", { beforeTurnId: p.beforeTurnId });
        host.write({ id, result: { thread: { id: history.session, turns: history.turns } } });
        return true;
      }
      if (method === "thread/compact/start") {
        maintenance = crypto.randomUUID();
        host.write({ id, result: host.frame("compact", 2).result });
        // The maintenance turn and its item start. Their two terminal frames wait for the test.
        host.write(maintenanceFrame(3));
        host.write(maintenanceFrame(4));
        host.note("compact-started", { id, maintenance });
        return true;
      }
      return false;
    },
    control(action: string) {
      if (action === "compact-turn-end") {
        host.write(maintenanceFrame(6));
        host.note("compact-turn-ended", { maintenance });
        return true;
      }
      if (action === "compact-proof") {
        host.write(maintenanceFrame(5));
        host.write(maintenanceFrame(6));
        host.note("compact-proved", { maintenance });
        return true;
      }
      if (action === "usage-first" || action === "usage-second") {
        host.write({
          method: "thread/tokenUsage/updated",
          params: {
            threadId: host.session(),
            turnId: host.root(),
            tokenUsage: {
              ...usage[action === "usage-first" ? "first" : "second"],
              modelContextWindow: null,
            },
          },
        });
        host.note(action);
        return true;
      }
      return false;
    },
  };
}

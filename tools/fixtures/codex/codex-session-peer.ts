import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as v from "valibot";

type Row = Record<string, unknown>;
type Saved = { session: string; epoch: number; turns: Row[] };
type Host = {
  /** Record a terminal turn in native history and publish it. */
  end(outcome: string, publish: boolean, error?: object): void;
  session(): string;
  root(): string;
  statePath(): string;
  saved(): Saved;
  frame(recording: string, seq: number): Row;
  write(frame: unknown): void;
  note(event: string, details?: object): void;
};
const optional = v.object({
  requests: v.array(v.string()),
  notices: v.array(v.string()),
  /** Requests the app-server sends to the host, beyond the three approval callbacks. */
  server: v.optional(v.array(v.string()), []),
  /** Item kinds named in the notification schema. */
  items: v.optional(v.array(v.string()), []),
  /** Input kinds a request accepts besides text. */
  inputs: v.optional(v.record(v.string(), v.array(v.string())), {}),
  /** Report `CODEX_HOME` as the home in use, as a real app-server does. */
  echoHome: v.optional(v.boolean(), false),
});
export type AdvertisedActions = v.InferInput<typeof optional>;
/** Optional methods a test switches on by writing `session-actions.json` beside the native history. */
export function advertisedActions(directory: string | undefined) {
  const path = directory && join(directory, "session-actions.json");
  return v.parse(
    optional,
    path && existsSync(path)
      ? JSON.parse(readFileSync(path, "utf8"))
      : { requests: [], notices: [] },
  );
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
  const turnFrame = (method: string, params: object) =>
    host.write({ method, params: { threadId: host.session(), turnId: host.root(), ...params } });
  const item = (phase: "started" | "completed", body: object) =>
    turnFrame("item/" + phase, { item: body });
  let toolCall: number | null = null;
  return {
    /** The host's answer to a dynamic tool call. Any other reply belongs to an approval. */
    reply(r: Row) {
      if (toolCall === null || r.id !== toolCall) return false;
      toolCall = null;
      host.note("tool-replied", { id: r.id, result: r.result ?? null, error: r.error ?? null });
      return true;
    },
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
      if (action === "reasoning") {
        const id = "sample-reasoning";
        item("started", { type: "reasoning", id, summary: [], content: [] });
        // Raw text arrives first, then the published summary in two parts.
        turnFrame("item/reasoning/textDelta", { itemId: id, delta: "raw ", contentIndex: 0 });
        turnFrame("item/reasoning/summaryPartAdded", { itemId: id, summaryIndex: 0 });
        turnFrame("item/reasoning/summaryTextDelta", {
          itemId: id,
          delta: "Checked the jar.",
          summaryIndex: 0,
        });
        turnFrame("item/reasoning/textDelta", { itemId: id, delta: "hidden", contentIndex: 0 });
        turnFrame("item/reasoning/summaryPartAdded", { itemId: id, summaryIndex: 1 });
        turnFrame("item/reasoning/summaryTextDelta", {
          itemId: id,
          delta: "Chose coral.",
          summaryIndex: 1,
        });
        const done = {
          type: "reasoning",
          id,
          summary: ["Checked the jar.", "Chose coral."],
          content: ["raw hidden"],
        };
        item("completed", done);
        item("completed", done);
        // An item with nothing published produces nothing.
        item("completed", {
          type: "reasoning",
          id: "sample-unpublished",
          summary: [],
          content: [],
        });
        host.note("reasoning");
        return true;
      }
      if (action === "plan") {
        const plan = (second: string) => ({
          explanation: null,
          plan: [
            { step: "Read the label", status: "completed" },
            { step: "Pick a color", status: second },
            { step: "Write it down", status: "pending" },
          ],
        });
        turnFrame("turn/plan/updated", plan("inProgress"));
        turnFrame("turn/plan/updated", plan("inProgress"));
        turnFrame("turn/plan/updated", plan("completed"));
        host.note("plan");
        return true;
      }
      if (action === "file-change") {
        item("completed", {
          type: "fileChange",
          id: "sample-file-change",
          status: "completed",
          changes: [
            { path: "notes/new.txt", kind: { type: "add" }, diff: "+coral\n" },
            {
              path: "notes/old.txt",
              kind: { type: "update", movePath: "notes/moved.txt" },
              diff: "-teal\n+coral\n",
            },
            { path: "notes/gone.txt", kind: { type: "delete" }, diff: "-teal\n" },
          ],
        });
        host.note("file-change");
        return true;
      }
      if (action.startsWith("child:")) {
        // A parent tool item names the child thread. The child's own turn then proves its root.
        const [, thread, outcome] = action.split(":");
        const child = "turn-of-" + thread;
        const call = {
          type: "collabAgentToolCall",
          id: "sample-spawn-" + thread,
          tool: "spawnAgent",
          senderThreadId: host.session(),
          receiverThreadIds: [thread],
        };
        const childTurn = (method: string, status: string) =>
          host.write({
            method,
            params: {
              threadId: thread,
              turn: {
                id: child,
                rootTurnId: child,
                status,
                startedAt: 1767225601,
                completedAt: status === "inProgress" ? null : 1767225603,
              },
            },
          });
        item("started", { ...call, status: "inProgress" });
        // A turn on a thread nobody named is not this root's child.
        host.write({
          method: "turn/started",
          params: {
            threadId: "unnamed-" + thread,
            turn: { id: "turn-unnamed", rootTurnId: "turn-unnamed", status: "inProgress" },
          },
        });
        childTurn("turn/started", "inProgress");
        item("started", {
          type: "subAgentActivity",
          id: "sample-activity-" + thread,
          agentThreadId: thread,
          agentPath: "/root/" + thread,
          kind: "explorer",
        });
        childTurn("turn/started", "inProgress");
        childTurn("turn/completed", outcome ?? "completed");
        childTurn("turn/completed", outcome ?? "completed");
        item("completed", { ...call, status: "completed" });
        host.note("child", { thread, child });
        return true;
      }
      if (action.startsWith("tool-call:")) {
        const call = v.parse(
          v.object({ tool: v.string(), arguments: v.unknown(), turnId: v.optional(v.string()) }),
          JSON.parse(action.slice("tool-call:".length)),
        );
        toolCall = 5001;
        host.write({
          id: toolCall,
          method: "item/tool/call",
          params: {
            threadId: host.session(),
            turnId: call.turnId ?? host.root(),
            callId: "sample-tool-call",
            tool: call.tool,
            arguments: call.arguments,
          },
        });
        host.note("tool-called", { id: toolCall, tool: call.tool });
        return true;
      }
      if (action.startsWith("fail:")) {
        // The turn ends failed, with the native error class a real app-server attaches.
        const info = action.slice("fail:".length);
        host.end("failed", true, {
          message: "Synthetic " + info,
          ...(info === "plain" ? {} : { codexErrorInfo: info }),
          ...(info === "usageLimitExceeded" ? { resetsAt: 1767229200 } : {}),
        });
        return true;
      }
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

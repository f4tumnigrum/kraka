import { expect, test } from "bun:test";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttemptIdSchema,
  CAPABILITY_IDS,
  ExecutorInstanceIdSchema,
  MessageIdSchema,
  NativeSessionIdSchema,
} from "@kraka/protocol";
import type { AdapterEventPayload } from "@kraka/environment";
import { codexNoticeMethods, notification } from "./native";
import { codexRefusal } from "./requests";
import { CodexSessionHandle } from "./session-handle";
import type { CodexConnection } from "./stdio";

const folder = join(import.meta.dir, "../../../fixtures/executors/codex");
const recorded = [...new Bun.Glob("recorded-*.jsonl").scanSync({ cwd: folder })].sort();
type Frame = Record<string, unknown> & {
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
};
type Row = { direction: string; frame: Frame };
async function rows(name: string): Promise<Row[]> {
  const text = await Bun.file(join(folder, `recorded-${name}.jsonl`)).text();
  return text
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => JSON.parse(line));
}
const attemptId = v.parse(AttemptIdSchema, "attempt-recorded");

async function replayTurn(all: Row[], start: number) {
  const startRequest = all[start]?.frame;
  if (startRequest?.method !== "turn/start") throw Error("Not a turn start");
  const params = startRequest.params ?? {};
  const threadId = v.parse(NativeSessionIdSchema, params.threadId);
  const answer = all.findIndex(
    (r, i) =>
      i > start &&
      r.direction === "fromExecutor" &&
      r.frame.id === startRequest.id &&
      !r.frame.method,
  );
  const next = all.findIndex((r, i) => i > answer && r.frame.method === "turn/start");
  const after = all.slice(answer + 1, next < 0 ? undefined : next);
  const replies: { id: string | number; body: object }[] = [];
  const rpc = {
    clock: () => 1796329000000,
    onNotice: (_m: string, _p: unknown, _o: number, _a: number | null) => {},
    onRequest: (_m: string, _p: unknown, _i: string | number, _o: number) => false,
    onLost: () => {},
    refuse(method: string, id: string | number) {
      const refusal = codexRefusal(method);
      replies.push({ id, body: "error" in refusal ? { error: refusal.error } : refusal.result });
      return refusal;
    },
    async respond(id: string | number, body: object) {
      replies.push({ id, body });
    },
    async request(method: string) {
      if (method === "turn/start") return all[answer]?.frame.result;
      throw Error("Unexpected native method " + method);
    },
  };
  const handle = new CodexSessionHandle(
    rpc as unknown as CodexConnection,
    { family: "codex", instanceId: v.parse(ExecutorInstanceIdSchema, "codex-recorded") },
    threadId,
    1,
    attemptId,
    [],
    {
      approvalsReviewer: "user",
      approvalPolicy: "untrusted",
      sandbox: { type: "readOnly", networkAccess: false },
    },
    Object.fromEntries(CAPABILITY_IDS.map((key) => [key, { kind: "native" }])) as never,
    null,
    null,
    "ask",
    "gpt-recorded",
  );
  const delivered = await handle.deliver(
    {
      kind: "deliverInput",
      capability: "submitTextInput",
      attemptId,
      deliveryId: params.clientUserMessageId as never,
      input: {
        id: v.parse(MessageIdSchema, "message"),
        text: "recorded",
        attachments: [],
        references: [],
      },
    },
    { id: "gpt-recorded", options: {} },
  );
  expect(delivered.kind).toBe("ok");
  let ordinal = 0;
  for (const { direction, frame } of after) {
    if (direction !== "fromExecutor" || typeof frame.method !== "string") continue;
    if (frame.id !== undefined) rpc.onRequest(frame.method, frame.params, frame.id, ++ordinal);
    else rpc.onNotice(frame.method, frame.params, ++ordinal, 1796329000000 + ordinal);
  }
  const events: AdapterEventPayload[] = [];
  for await (const event of handle.stream(null)) events.push(event.payload);
  return { events, replies, native: after.map((r) => r.frame) };
}
async function replay(name: string) {
  const all = await rows(name);
  const turns = all.flatMap((r, i) => (r.frame.method === "turn/start" ? [i] : []));
  const results = [];
  for (const at of turns) results.push(await replayTurn(all, at));
  return results;
}
async function firstTurn(name: string) {
  const [turn] = await replay(name);
  if (!turn) throw Error("No recorded turn in " + name);
  return turn;
}
const itemOf = (e: AdapterEventPayload) =>
  e.kind === "contentDelta" ? e.itemId : e.kind === "toolActivity" ? e.callId : null;
function nativeItemOrder(native: Frame[], wanted: ReadonlySet<string>) {
  const seen: string[] = [];
  for (const f of native) {
    const p = f.params ?? {};
    const item = p.item as { id?: string } | undefined;
    const id = item?.id ?? (typeof p.itemId === "string" ? p.itemId : undefined);
    if (id && wanted.has(id) && !seen.includes(id)) seen.push(id);
  }
  return seen;
}

test("Every recorded notice the adapter reads parses, and every recorded turn ends in native order", async () => {
  expect(recorded.length).toBeGreaterThanOrEqual(8);
  for (const file of recorded) {
    const name = file.replace(/^recorded-|\.jsonl$/g, "");
    for (const { direction, frame } of await rows(name))
      if (
        direction === "fromExecutor" &&
        codexNoticeMethods.some((m) => m === frame.method) &&
        frame.id === undefined
      )
        expect(() => notification(String(frame.method), frame.params, [])).not.toThrow();
    for (const { events, native } of await replay(name)) {
      expect(
        events.filter(
          (e) => e.kind === "sessionObservation" && e.redactedSummary.includes("does not read"),
        ),
      ).toEqual([]);
      expect(events.at(-1)?.kind).toBe("roundEnded");
      const emitted: string[] = [];
      for (const e of events) {
        const id = itemOf(e);
        if (id && !emitted.includes(id)) emitted.push(id);
      }
      expect(emitted).toEqual(nativeItemOrder(native, new Set(emitted)));
    }
  }
}, 30000);

test("A recorded text turn reports receipt, final text, usage with its model and the compaction point", async () => {
  const { events } = await firstTurn("basic");
  const deltas = events.filter((e) => e.kind === "contentDelta");
  const rest = events.filter((e) => e.kind !== "contentDelta");
  expect(rest.map((e) => e.kind)).toEqual([
    "roundStarted",
    "deliveryReceived",
    "usageUpdated",
    "usageUpdated",
    "contextUpdated",
    "roundEnded",
  ]);
  expect(deltas.map((e) => e.kind === "contentDelta" && e.text).join("")).toBe("pineapple");
  expect(deltas.at(-1)).toMatchObject({ role: "assistant", finalText: "pineapple" });
  expect(rest[2]).toMatchObject({ scope: "round", model: "gpt-recorded" });
  expect(rest[4]).toMatchObject({ windowTokens: 665000, autoCompactAt: 630000 });
  expect(rest[5]).toMatchObject({ outcome: { reason: "completed" } });
}, 30000);

test("A recorded command approval opens and closes a request around the command", async () => {
  const { events } = await firstTurn("command");
  const kinds = events.map((e) => e.kind);
  expect(kinds.indexOf("requestOpened")).toBeLessThan(kinds.indexOf("requestClosed"));
  expect(events.find((e) => e.kind === "requestOpened")).toMatchObject({
    body: { kind: "approval", tool: "command" },
  });
  expect(
    events.find(
      (e) => e.kind === "toolActivity" && e.phase === "ended" && e.tool?.hint === "command",
    ),
  ).toMatchObject({ output: { text: "kraka-marker", exitCode: 0 } });
}, 30000);

test("A recorded MCP tool approval becomes an approval request instead of a refusal", async () => {
  const { events, replies } = await firstTurn("web");
  const opened = events.filter((e) => e.kind === "requestOpened");
  expect(
    opened.map((e) => e.kind === "requestOpened" && e.body.kind === "approval" && e.body.tool),
  ).toEqual(["other", "command"]);
  expect(replies).toEqual([]);
  expect(events.filter((e) => e.kind === "requestClosed")).toHaveLength(2);
}, 30000);

test("A recorded rename is reported as a move without the native trailer in its patch", async () => {
  const { events } = await firstTurn("rename");
  const moved = events.find((e) => e.kind === "fileChanged");
  expect(moved).toMatchObject({
    change: "moved",
    path: "/sample/workspace/notes.txt",
    destination: "/sample/workspace/renamed.txt",
  });
  expect(moved?.kind === "fileChanged" && moved.patch).not.toContain("Moved to:");
}, 30000);

test("Recorded interrupt, steer and automatic compaction keep their native meaning", async () => {
  const [stopped] = await replay("interrupt");
  expect(stopped?.events.at(-1)).toMatchObject({ outcome: { reason: "stopped" } });
  const [steered] = await replay("steer");
  expect(steered?.events.find((e) => e.kind === "contentDelta" && e.finalText)).toMatchObject({
    finalText: "banana",
  });
  const [first, second] = await replay("autocompact");
  expect(first?.events.some((e) => e.kind === "sessionObservation")).toBe(false);
  const kinds = second?.events.map((e) => e.kind) ?? [];
  expect(kinds.filter((k) => k === "sessionObservation")).toHaveLength(1);
  expect(kinds.indexOf("sessionObservation")).toBeLessThan(kinds.indexOf("contentDelta"));
  expect(second?.events.find((e) => e.kind === "sessionObservation")).toMatchObject({
    category: "history",
  });
  const [business] = await replay("compact");
  expect(business?.events.some((e) => e.kind === "sessionObservation")).toBe(false);
}, 30000);

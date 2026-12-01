import * as v from "valibot";
import {
  TextReturnedEventSchema,
  HistoryPageSchema,
  type HistoryRow,
  type SignedRequest,
  type CommandReceipt,
  RoundSchema,
  RoundPhaseSchema,
  MessageSchema,
  SyncPositionSchema,
  ThreadIdSchema,
  RoundIdSchema,
  ToolActivityFileChangeSchema,
} from "@kraka/protocol";
import { seedRound, round as requestRound, todoFor, choices, native } from "./todo";
import { type EnvironmentStore, readRound, setRoundPhase } from "@kraka/environment";
import { searchControl, serveSearchControls } from "../common/thread-search-controls";
const schema = HistoryPageSchema.entries.rows.item;
export function persist(store: EnvironmentStore, rows: HistoryRow[]) {
  store.db.transaction(() => {
    for (const row of rows) {
      if (
        row.objectType === "thread" ||
        row.objectType === "message" ||
        row.objectType === "round"
      ) {
        const table =
          row.objectType === "thread"
            ? "threads"
            : row.objectType === "round"
              ? "rounds"
              : "messages";
        store.db.run(
          `INSERT INTO ${table} VALUES(?,?${table === "rounds" ? ",'person'" : ""}) ON CONFLICT(id) DO UPDATE SET data=excluded.data`,
          [row.value.id, JSON.stringify(row.value)],
        );
      }
    }
    store.sync.record(rows);
  })();
  store.sync.notify();
}
export function scenarioInput(
  request: SignedRequest,
  store: EnvironmentStore,
): CommandReceipt | null {
  if (request.method !== "input.send" || request.payload.threadId.toString() !== "thread-notes")
    return null;
  const { threadId, content } = request.payload;
  const message = v.parse(MessageSchema, {
    ...content,
    id: "message-heading",
    threadId,
    roundId: "round-heading",
    author: { kind: "person", id: "person-lee" },
    version: "2",
  });
  const round = v.parse(RoundSchema, {
    id: "round-heading",
    threadId,
    messageId: message.id,
    place: "1",
    version: "2",
    attempt: {
      attemptId: "attempt-round-heading",
      deliveryId: "delivery-round-heading",
      phase: { kind: "filed", gate: "eligible" },
    },
  });
  persist(store, [
    { objectType: "message", value: message },
    { objectType: "round", value: round },
  ]);
  return {
    kind: "accepted",
    commandId: request.commandId,
    result: {
      kind: "inputScheduled",
      messageId: message.id,
      roundId: round.id,
      attemptId: round.attempt.attemptId,
      deliveryId: round.attempt.deliveryId,
    },
  };
}
const activity = v.strictObject({
  threadId: ThreadIdSchema,
  roundId: v.optional(RoundIdSchema),
  instanceId: v.string(),
  nativeSessionId: v.string(),
  epoch: v.number(),
  eventId: v.string(),
  callId: v.string(),
  attemptId: v.string(),
  nativeRootTurnId: v.string(),
  phase: v.picklist(["started", "progress", "ended"]),
  inputJson: v.nullable(v.string()),
  outputText: v.nullable(v.string()),
  exitCode: v.nullable(v.number()),
  at: v.number(),
  changes: v.optional(v.array(ToolActivityFileChangeSchema)),
});
const sent = new Map<string, Map<number, number>>();
export function recordFixtureFrame(epoch: string, wire: import("@kraka/protocol").WireMessage) {
  let streams = sent.get(epoch);
  if (!streams) {
    streams = new Map();
    sent.set(epoch, streams);
  }
  if (typeof wire === "string") return;
  const length = new DataView(wire.buffer, wire.byteOffset).getUint32(0);
  const frame = JSON.parse(new TextDecoder().decode(wire.subarray(4, 4 + length)));
  streams.set(frame.streamId, (streams.get(frame.streamId) ?? 0) + wire.length - 4 - length);
}
const seedCommand = v.union([
  v.strictObject({
    ledger: v.strictObject({ epoch: v.string(), streamId: v.number(), bytes: v.number() }),
  }),
  v.strictObject({ activity }),
  v.strictObject({
    unattributed: v.strictObject({
      ...ToolActivityFileChangeSchema.entries,
      threadId: ThreadIdSchema,
      eventId: v.string(),
      attemptId: v.string(),
    }),
  }),
  v.strictObject({ transactions: v.array(v.array(schema)) }),
  v.strictObject({ rows: v.array(schema) }),
  v.strictObject({ floor: SyncPositionSchema }),
  v.strictObject({ phase: RoundPhaseSchema }),
  v.strictObject({ requests: v.literal("prepare") }),
  v.strictObject({ offer: v.picklist(["approval", "question"]) }),
  v.strictObject({ lose: v.picklist(["approval", "question"]) }),
  v.strictObject({
    round: v.string(),
    quota: v.nullable(v.object({ resetAt: v.nullable(v.number()) })),
  }),
  v.strictObject({ returned: TextReturnedEventSchema }),
  v.strictObject({ search: searchControl }),
]);

export function serveSeed(store: EnvironmentStore) {
  if (!process.send) throw Error("Seed writer requires a private IPC channel");
  const reply = process.send.bind(process);
  const callbacks = new Map<string, ReturnType<typeof store.services.todos.open>>();
  const search = serveSearchControls(store);
  process.on("message", (message: unknown) => {
    const { id, command } = v.parse(v.object({ id: v.string(), command: v.unknown() }), message);
    let error: string | null = null;
    let result: unknown;
    try {
      const op = v.parse(seedCommand, command);
      if ("search" in op) result = search(op.search);
      else if ("ledger" in op) {
        const streams = sent.get(op.ledger.epoch);
        if (!streams || (streams.get(op.ledger.streamId) ?? 0) !== op.ledger.bytes)
          throw Error("Sent-byte ledger mismatch");
      } else if ("activity" in op) {
        if (store.sync.recordToolActivity(op.activity) === "conflict")
          throw Error("Conflicting activity seed");
      } else if ("unattributed" in op) store.sync.recordUnattributedToolChange(op.unattributed);
      else if ("transactions" in op) {
        for (const rows of op.transactions) persist(store, rows);
      } else if ("rows" in op) persist(store, op.rows);
      else if ("floor" in op) store.db.run("UPDATE sync_meta SET floor=?", [op.floor]);
      else if ("requests" in op) {
        seedRound(store);
        setRoundPhase(store, requestRound, { kind: "filed", gate: "eligible" });
      } else if ("offer" in op) {
        const round = readRound(store.db, requestRound.id);
        if (!round) throw Error("Missing request source");
        if (round.attempt.phase.kind === "filed")
          setRoundPhase(store, round, requestRound.attempt.phase);
        callbacks.set(
          op.offer,
          store.services.todos.open(todoFor(op.offer), {
            ...native,
            attemptId: round.attempt.attemptId,
            ...(op.offer === "approval"
              ? { approval: { permission: "term.input" as const, choices } }
              : {}),
            async send(answer) {
              return answer.deliveryId;
            },
          }),
        );
      } else if ("lose" in op) callbacks.get(op.lose)?.close();
      else if ("quota" in op) {
        const round = readRound(store.db, op.round);
        if (!round) throw Error("Missing quota attempt");
        store.sync.observeQuota(round, op.quota);
      } else if ("returned" in op) {
        store.db.transaction(() => store.sync.record([], { returns: [op.returned] }))();
        store.sync.notify();
      } else {
        const round = readRound(store.db, "round-heading");
        if (!round) throw Error("Missing test round");
        setRoundPhase(store, round, op.phase);
      }
    } catch (e) {
      error = String(e);
    }
    reply({ id, error, ...(result === undefined ? {} : { result }) });
  });
  process.channel?.unref();
}

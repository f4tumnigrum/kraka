import { expect, test } from "bun:test";
import * as v from "valibot";
import { AttentionFactsSchema } from "../attention";
import {
  MessageSchema,
  TodoRequestBodySchema,
  TodoRequestSchema,
  messageForProtocol,
  todoBodyForProtocol,
} from "../objects";
import {
  TIMELINE_DETAIL_MINOR,
  TimelineItemSchema,
  ToolActivityHistoryItemSchema,
  ToolKindSchema,
  sendsTimelineItem,
  toolActivityForProtocol,
} from "../timeline";
import { objectChangeForProtocol, type ObjectChange } from "./sync";
import { ObjectChangeSchema } from "./transport";

const message = {
  id: "message",
  threadId: "thread",
  roundId: "round",
  author: { kind: "person", id: "owner" },
  text: "hello",
  references: [],
  attachments: [],
  version: "1",
};

test("a message carries an optional creation time and native item that older peers never receive", () => {
  const untimed = v.parse(MessageSchema, message);
  const timed = v.parse(MessageSchema, { ...message, createdAt: 1_700_000_000_000 });
  const streamed = v.parse(MessageSchema, {
    ...message,
    author: { kind: "executor", id: "instance" },
    createdAt: 5,
    nativeItemId: "native-item",
  });
  expect("createdAt" in untimed || "nativeItemId" in untimed).toBe(false);
  expect(timed.createdAt).toBe(1_700_000_000_000);
  expect(String(streamed.nativeItemId)).toBe("native-item");
  expect(v.safeParse(MessageSchema, { ...message, createdAt: -1 }).success).toBe(false);
  expect(v.safeParse(MessageSchema, { ...message, createdAt: 1.5 }).success).toBe(false);
  expect(v.safeParse(MessageSchema, { ...message, nativeItemId: "" }).success).toBe(false);

  expect(messageForProtocol(timed, TIMELINE_DETAIL_MINOR)).toBe(timed);
  expect(messageForProtocol(streamed, TIMELINE_DETAIL_MINOR)).toBe(streamed);
  expect(messageForProtocol(untimed, TIMELINE_DETAIL_MINOR - 1)).toBe(untimed);
  const older = messageForProtocol(timed, TIMELINE_DETAIL_MINOR - 1);
  expect(older).toEqual(untimed);
  expect("createdAt" in older).toBe(false);
  const plain = messageForProtocol(streamed, TIMELINE_DETAIL_MINOR - 1);
  expect(plain).toEqual({ ...untimed, author: streamed.author });
  expect("createdAt" in plain || "nativeItemId" in plain).toBe(false);
  const onlyItem = v.parse(MessageSchema, { ...message, nativeItemId: "native-item" });
  expect(messageForProtocol(onlyItem, TIMELINE_DETAIL_MINOR - 1)).toEqual(untimed);
});

const source = {
  instanceId: "instance",
  nativeSessionId: "session",
  epoch: 1,
  eventId: "event",
  sourceId: "native",
};
const assignment = {
  kind: "attempt",
  attemptId: "attempt",
  relationship: { kind: "root", nativeRootTurnId: "root" },
};
const tool = {
  kind: "toolActivity",
  id: "tool",
  threadId: "thread",
  source: { ...source, callId: "native" },
  assignment,
  phase: "ended",
  inputSummary: "bun test",
  outputSummary: "ok",
  createdAt: 10,
  createdPosition: "4",
  version: "2",
};

test("a tool item may name its tool, outcome and end time, which older peers never receive", () => {
  const plain = v.parse(ToolActivityHistoryItemSchema, tool);
  const detailed = v.parse(ToolActivityHistoryItemSchema, {
    ...tool,
    tool: { name: "Bash", kind: "command", subject: "bun test" },
    status: "failed",
    exitCode: 1,
    changedFiles: 2,
    endedAt: 20,
  });
  expect(JSON.stringify(toolActivityForProtocol(detailed, TIMELINE_DETAIL_MINOR - 1))).toBe(
    JSON.stringify(plain),
  );
  expect(toolActivityForProtocol(detailed, TIMELINE_DETAIL_MINOR)).toBe(detailed);
  expect(
    v.safeParse(ToolActivityHistoryItemSchema, { ...tool, endedAt: null, exitCode: null }).success,
  ).toBe(true);
  for (const wrong of [
    { tool: { name: "", kind: "command", subject: null } },
    { tool: { name: "Bash", kind: "shell", subject: null } },
    { tool: { name: "Bash", kind: "command" } },
    { status: "ended" },
    { changedFiles: -1 },
    { endedAt: -1 },
  ])
    expect(v.safeParse(ToolActivityHistoryItemSchema, { ...tool, ...wrong }).success).toBe(false);
  expect(ToolKindSchema.options).toEqual([
    "read",
    "search",
    "edit",
    "command",
    "fetch",
    "webSearch",
    "agent",
    "plan",
    "other",
  ]);
});

test("reasoning and plans are timeline items that only peers on the detail minor are sent", () => {
  const reasoning = v.parse(TimelineItemSchema, {
    kind: "reasoning",
    id: "reasoning",
    threadId: "thread",
    source: { ...source, itemId: "native" },
    assignment,
    text: "Weighing two outlines",
    state: "streaming",
    truncated: false,
    createdAt: 10,
    createdPosition: "4",
    version: "1",
  });
  const plan = v.parse(TimelineItemSchema, {
    kind: "plan",
    id: "plan",
    threadId: "thread",
    roundId: "round",
    attemptId: "attempt",
    steps: [{ id: "1", text: "Draft", state: "active" }],
    createdAt: 10,
    updatedAt: 12,
    createdPosition: "5",
    version: "3",
  });
  const activity = v.parse(TimelineItemSchema, tool);
  for (const item of [reasoning, plan]) {
    expect(sendsTimelineItem(item, TIMELINE_DETAIL_MINOR)).toBe(true);
    expect(sendsTimelineItem(item, TIMELINE_DETAIL_MINOR - 1)).toBe(false);
  }
  expect(sendsTimelineItem(activity, 0)).toBe(true);
  expect(
    v.safeParse(ObjectChangeSchema, { kind: "timeline.reasoning", item: reasoning }).success,
  ).toBe(true);
  expect(v.safeParse(ObjectChangeSchema, { kind: "timeline.plan", item: plan }).success).toBe(true);
  expect(v.safeParse(ObjectChangeSchema, { kind: "timeline.plan", item: reasoning }).success).toBe(
    false,
  );
  expect(
    v.safeParse(TimelineItemSchema, { ...reasoning, state: "open" }).success ||
      v.safeParse(TimelineItemSchema, { ...plan, steps: [{ id: "1", text: "x", state: "done" }] })
        .success,
  ).toBe(false);
});

test("approvals and questions carry optional detail that older peers never receive", () => {
  const choices = [{ key: "allow", scope: "once" as const, allowsEdit: false }];
  const approval = v.parse(TodoRequestBodySchema, {
    kind: "approval",
    tool: "command",
    detail: { title: null, command: "bun test", cwd: "/repo", paths: [], reason: null },
    choices,
  });
  const question = v.parse(TodoRequestBodySchema, {
    kind: "question",
    questions: [
      {
        key: "tone",
        text: "Which tone?",
        choices: ["Formal", "Casual"],
        header: "Tone",
        multiple: false,
        options: [
          { label: "Formal", description: "Plain" },
          { label: "Casual", description: null },
        ],
      },
      { key: "note", text: "Any note?", choices: [] },
    ],
  });
  const secret = v.parse(TodoRequestBodySchema, { kind: "secret", slot: "token" });
  expect(todoBodyForProtocol(approval, TIMELINE_DETAIL_MINOR)).toBe(approval);
  expect(todoBodyForProtocol(question, TIMELINE_DETAIL_MINOR)).toBe(question);
  expect(todoBodyForProtocol(secret, 0)).toBe(secret);
  expect(todoBodyForProtocol(approval, TIMELINE_DETAIL_MINOR - 1)).toEqual({
    kind: "approval",
    tool: "command",
    choices,
  });
  expect(todoBodyForProtocol(question, TIMELINE_DETAIL_MINOR - 1)).toEqual({
    kind: "question",
    questions: [
      { key: "tone", text: "Which tone?", choices: ["Formal", "Casual"] },
      { key: "note", text: "Any note?", choices: [] },
    ],
  });
  expect(
    v.safeParse(TodoRequestBodySchema, { ...approval, detail: { command: "bun test" } }).success,
  ).toBe(false);

  const request = v.parse(TodoRequestSchema, {
    id: "todo",
    threadId: "thread",
    roundId: "round",
    body: approval,
    state: { kind: "expired", reason: "roundEnded" },
    version: "1",
  });
  const older = (change: ObjectChange) =>
    objectChangeForProtocol(change, TIMELINE_DETAIL_MINOR - 1);
  const replaced: ObjectChange = {
    kind: "object.replace",
    object: { objectType: "todoRequest", value: request },
  };
  expect(objectChangeForProtocol(replaced, TIMELINE_DETAIL_MINOR)).toBe(replaced);
  expect(older(replaced)).toEqual({
    kind: "object.replace",
    object: {
      objectType: "todoRequest",
      value: { ...request, body: { kind: "approval", tool: "command", choices } },
    },
  });
  const reconciled = older({
    kind: "todo.reconcile",
    todoRequestId: request.id,
    result: { kind: "current", request },
  });
  expect(JSON.stringify(reconciled)).not.toContain("detail");
  const facts = v.parse(AttentionFactsSchema, {
    ownerId: "owner",
    environmentId: "environment",
    databaseGeneration: "generation",
    through: "9",
    root: {
      threadId: "thread",
      readThrough: null,
      grouping: "ordinary",
      requests: [{ request: { id: "todo", body: approval, state: request.state }, openedAt: "3" }],
      rounds: [],
    },
    descendants: [
      {
        threadId: "child",
        readThrough: null,
        grouping: "ordinary",
        requests: [{ request: { id: "ask", body: question, state: request.state }, openedAt: "4" }],
        rounds: [],
      },
    ],
  });
  const sent = older({ kind: "attention.facts", facts });
  expect(JSON.stringify(sent)).not.toMatch(/detail|header|multiple|options/);
  expect(v.safeParse(ObjectChangeSchema, sent).success).toBe(true);
  const timed = v.parse(MessageSchema, { ...message, createdAt: 5 });
  expect(
    older({ kind: "object.replace", object: { objectType: "message", value: timed } }),
  ).toEqual({
    kind: "object.replace",
    object: { objectType: "message", value: v.parse(MessageSchema, message) },
  });
});

import { expect, test } from "bun:test";
import * as v from "valibot";
import { LINK_FACTS_MINOR } from "../link-facts";
import { ThreadSessionSchema } from "../session-transitions";
import { SessionSwitchHistoryItemSchema, sendsTimelineItem } from "../timeline";
import { objectChangeForProtocol, sendsObjectChange } from "./sync";
import { HistoryPageSchema, ObjectChangeSchema } from "./transport";

const older = LINK_FACTS_MINOR - 1;
const binding = {
  family: "codex",
  instanceId: "alpha",
  nativeSessionId: "native-alpha",
  epoch: 2,
  threadId: "thread",
  attemptId: "attempt",
};

test("from minor 11 a thread subscription carries the binding a session preview expects", () => {
  const session = v.parse(ThreadSessionSchema, { threadId: "thread", binding, version: "7" });
  const change = v.parse(ObjectChangeSchema, { kind: "thread.session", session });
  expect(sendsObjectChange(change, LINK_FACTS_MINOR)).toBe(true);
  expect(sendsObjectChange(change, older)).toBe(false);
  expect(objectChangeForProtocol(change, LINK_FACTS_MINOR)).toBe(change);
  expect(v.safeParse(ThreadSessionSchema, { ...session, binding: null }).success).toBe(false);
  expect(
    v.safeParse(ThreadSessionSchema, { ...session, binding: { ...binding, model: "m" } }).success,
  ).toBe(false);
});

test("a session switch record reaches only clients from minor 11", () => {
  const item = v.parse(SessionSwitchHistoryItemSchema, {
    kind: "sessionSwitch",
    id: "switch-1",
    threadId: "thread",
    roundId: "round",
    operationId: "operation",
    from: { instanceId: "alpha", model: { id: "model-a", options: {} } },
    to: { instanceId: "alpha", model: { id: "model-a", options: { effort: "high" } } },
    changes: ["options"],
    at: 10,
    createdPosition: "4",
    version: "1",
  });
  expect(sendsTimelineItem(item, LINK_FACTS_MINOR)).toBe(true);
  expect(sendsTimelineItem(item, older)).toBe(false);
  const change = v.parse(ObjectChangeSchema, { kind: "timeline.sessionSwitch", item });
  expect(sendsObjectChange(change, LINK_FACTS_MINOR)).toBe(true);
  expect(sendsObjectChange(change, older)).toBe(false);
  expect(
    v.safeParse(HistoryPageSchema, {
      kind: "history.page",
      threadId: "thread",
      anchor: "anchor",
      verifiedAt: {
        environmentId: "environment",
        databaseGeneration: "1",
        visibilityGeneration: "1",
        shapeVersion: 1,
        scope: { kind: "thread", threadId: "thread" },
        through: "4",
      },
      pageNumber: 0,
      pageCount: 1,
      rows: [{ objectType: "timelineItem", value: item }],
      olderAnchor: null,
    }).success,
  ).toBe(true);
  expect(
    v.safeParse(SessionSwitchHistoryItemSchema, { ...item, from: null, changes: ["effort"] })
      .success,
  ).toBe(false);
  expect(
    v.safeParse(SessionSwitchHistoryItemSchema, {
      ...item,
      from: null,
      changes: ["instance", "model"],
    }).success,
  ).toBe(true);
});

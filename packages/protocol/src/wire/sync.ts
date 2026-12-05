import * as v from "valibot";
import type { SyncCursor } from "../ids";
import { USAGE_CONTEXT_MINOR } from "../account-usage";
import { contextOperationForProtocol } from "../context-operations";
import { CHANGE_LINES_MINOR } from "../checkpoints";
import { CHILD_CONTROL_MINOR } from "../executor-tools";
import { LINK_FACTS_MINOR } from "../link-facts";
import {
  ObjectKeySchema,
  captureForProtocol,
  descendantRequestForProtocol,
  messageForProtocol,
  threadForProtocol,
  todoRequestForProtocol,
} from "../objects";
import { TIMELINE_DETAIL_MINOR, TOOL_FACTS_MINOR, toolActivityForProtocol } from "../timeline";
import type { HistoryPage, SubscriptionPage } from "./transport";

export type ObjectChange = SubscriptionPage["changes"][number];
export type ObjectKey = v.InferOutput<typeof ObjectKeySchema>;
export type HistoryRow = HistoryPage["rows"][number];
export type SyncObject = Exclude<HistoryRow, { objectType: "timelineItem" }>;

export function comparePositions(a: string, b: string) {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}
export function sameScope(a: SyncCursor["scope"], b: SyncCursor["scope"]) {
  return a.kind === "thread"
    ? b.kind === "thread" && a.threadId === b.threadId
    : b.kind === "list" && a.projectId === b.projectId;
}
export function sameRange(a: SyncCursor, b: SyncCursor) {
  return (
    a.environmentId === b.environmentId &&
    a.databaseGeneration === b.databaseGeneration &&
    a.visibilityGeneration === b.visibilityGeneration &&
    a.shapeVersion === b.shapeVersion &&
    sameScope(a.scope, b.scope)
  );
}
export function sameHead(a: SyncCursor | null, b: SyncCursor | null) {
  return a === b || (!!a && !!b && sameRange(a, b) && a.through === b.through);
}
export function rowKey(row: HistoryRow): ObjectKey {
  if (row.objectType === "timelineItem")
    return { objectType: "timelineItem", threadId: row.value.threadId, id: row.value.id };
  return v.parse(ObjectKeySchema, { objectType: row.objectType, id: row.value.id });
}
export function keyString(key: ObjectKey) {
  return JSON.stringify(
    key.objectType === "timelineItem"
      ? [key.objectType, key.threadId, key.id]
      : [key.objectType, key.id],
  );
}
export function sendsObjectChange(change: ObjectChange, minor: number) {
  if (change.kind === "thread.session" || change.kind === "timeline.sessionSwitch")
    return minor >= LINK_FACTS_MINOR;
  if (change.kind === "thread.context") return minor >= USAGE_CONTEXT_MINOR;
  return (
    minor >= CHILD_CONTROL_MINOR ||
    (change.kind !== "child.overview" && change.kind !== "descendant.request")
  );
}
export function objectChangeForProtocol(change: ObjectChange, minor: number): ObjectChange {
  if (change.kind === "descendant.request") {
    const request = descendantRequestForProtocol(change.request, minor);
    if (request !== change.request) return { kind: change.kind, request };
  }
  if (minor >= USAGE_CONTEXT_MINOR) return change;
  if (change.kind === "context.operation") {
    const operation = contextOperationForProtocol(change.operation, minor);
    return operation === change.operation ? change : { kind: change.kind, operation };
  }
  if (minor >= CHILD_CONTROL_MINOR) return change;
  if (change.kind === "object.replace" && change.object.objectType === "thread") {
    const value = threadForProtocol(change.object.value, minor);
    return value === change.object.value
      ? change
      : { kind: change.kind, object: { objectType: "thread", value } };
  }
  if (minor >= TOOL_FACTS_MINOR) return change;
  if (change.kind === "tool.activity") {
    const item = toolActivityForProtocol(change.item, minor);
    return item === change.item ? change : { kind: change.kind, item };
  }
  if (minor >= CHANGE_LINES_MINOR) return change;
  if (change.kind === "object.replace" && change.object.objectType === "checkpointCapture") {
    const value = captureForProtocol(change.object.value, minor);
    return value === change.object.value
      ? change
      : { kind: change.kind, object: { objectType: "checkpointCapture", value } };
  }
  if (minor >= TIMELINE_DETAIL_MINOR) return change;
  switch (change.kind) {
    case "object.replace": {
      const object = change.object;
      if (object.objectType === "message")
        return {
          kind: change.kind,
          object: { objectType: "message", value: messageForProtocol(object.value, minor) },
        };
      if (object.objectType === "todoRequest")
        return {
          kind: change.kind,
          object: { objectType: "todoRequest", value: todoRequestForProtocol(object.value, minor) },
        };
      return change;
    }
    case "todo.reconcile":
      return change.result.kind === "current"
        ? {
            ...change,
            result: {
              kind: "current",
              request: todoRequestForProtocol(change.result.request, minor),
            },
          }
        : change;
    case "attention.facts": {
      const source = (facts: typeof change.facts.root) => ({
        ...facts,
        requests: facts.requests.map((fact) => ({
          ...fact,
          request: todoRequestForProtocol(fact.request, minor),
        })),
      });
      return {
        kind: change.kind,
        facts: {
          ...change.facts,
          root: source(change.facts.root),
          descendants: change.facts.descendants.map(source),
        },
      };
    }
    default:
      return change;
  }
}

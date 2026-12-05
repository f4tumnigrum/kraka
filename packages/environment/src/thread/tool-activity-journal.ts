import { promoteSessionObservation } from "../session/session-observations";
import type {
  EnvironmentId,
  ObjectVersion,
  ThreadId,
  TimelineItemId,
  RoundId,
  ToolActivityHistoryItem,
  ToolActivityReference,
} from "@kraka/protocol";
import { ExecutorSessionObservationSchema, type NativeRootTurnId } from "@kraka/protocol";
import type { AdapterEventEnvelope } from "../executor/adapter-events";
import { matchesAdapterEvent } from "../executor/adapter-contract";
import type { ThreadSessionBinding } from "../executor/executor-records";

import { TOOL_ACTIVITY_DETAIL_MINOR } from "@kraka/protocol";
import * as v from "valibot";
import type { ThreadJournal } from "./thread-journal";
import type { StoredToolActivityVersion } from "./tool-activity";
import { visibleThreadRows, type AuthorizedScope } from "./thread-pass";

export type ToolActivityActor = {
  environmentId: EnvironmentId;
  visibility: string;
  timelineItems: boolean;
  protocolMinor: number;
  allows: (threadId: ThreadId, permission: "thread.view") => boolean;
};
export type ActivityRead =
  | { kind: "ready"; current: ToolActivityHistoryItem; version: StoredToolActivityVersion }
  | { kind: "expired"; current: ToolActivityHistoryItem; replacement: ToolActivityReference }
  | { kind: "unsupported" }
  | { kind: "notFound" };
export function readActivity(options: {
  actor: ToolActivityActor;
  journal: ThreadJournal;
  threadId: ThreadId;
  itemId: TimelineItemId;
  expectedVersion: ObjectVersion | null;
}): ActivityRead {
  const { actor, journal, threadId, itemId, expectedVersion } = options;
  if (actor.environmentId !== journal.environmentId || !actor.allows(threadId, "thread.view"))
    return { kind: "notFound" };

  const scope: AuthorizedScope = {
    threadId,
    environmentId: actor.environmentId,
    canRead: (source) => actor.allows(source, "thread.view"),
    timelineItems: true,
    protocolMinor: actor.protocolMinor,
  };
  const view = journal.read(scope, actor.visibility);
  const found = visibleThreadRows(scope, view).rows.find(
    (entry) =>
      entry.row.objectType === "timelineItem" &&
      entry.row.value.kind === "toolActivity" &&
      entry.row.value.id === itemId,
  );
  if (found?.row.objectType !== "timelineItem" || found.row.value.kind !== "toolActivity")
    return { kind: "notFound" };
  if (!actor.allows(found.row.value.threadId, "thread.view")) return { kind: "notFound" };
  if (!actor.timelineItems || actor.protocolMinor < TOOL_ACTIVITY_DETAIL_MINOR)
    return { kind: "unsupported" };

  const current = found.row.value;
  const requested = expectedVersion ?? current.version;
  const version = journal.activityTransfer(
    current.threadId,
    current.id,
    requested,
    actor.protocolMinor,
  );
  if (version) return { kind: "ready", current, version };
  const replacement = journal.activityTransfer(
    current.threadId,
    current.id,
    current.version,
    actor.protocolMinor,
  );
  return replacement
    ? { kind: "expired", current, replacement: replacement.reference }
    : { kind: "notFound" };
}
export function recordAdapterActivity(
  journal: ThreadJournal,
  binding: ThreadSessionBinding,
  roundId: RoundId,
  event: AdapterEventEnvelope,
  root: NativeRootTurnId | null,
) {
  const p = event.payload;
  if (!matchesAdapterEvent(binding, event)) throw Error("Foreign activity handle");
  if (p.kind === "sessionObservationLinked") {
    if (p.attemptId !== binding.attemptId) throw Error("Foreign observation attempt");
    const source = {
      instanceId: event.instanceId,
      nativeSessionId: event.sessionId,
      epoch: event.epoch,
      ...p.observation,
    };
    let refused: "wrongAttempt" | "idConflict" | undefined;
    const changed = journal.saveObservation(binding.threadId, source, (prior) => {
      if (!prior) {
        refused = "wrongAttempt";
        return null;
      }
      const linked = promoteSessionObservation(prior, {
        kind: "attempt",
        source,
        attemptId: p.attemptId,
        relationship: p.relationship,
      });
      if (linked.kind === "ok") return linked.value;
      refused = linked.reason === "idConflict" ? "idConflict" : "wrongAttempt";
      return prior;
    });
    return refused ?? changed;
  }
  if (p.kind === "sessionObservation") {
    const { kind, sourceId, ...payload } = p;
    const source = {
      instanceId: event.instanceId,
      nativeSessionId: event.sessionId,
      epoch: event.epoch,
      eventId: event.eventId,
      sourceId,
    };
    return journal.saveObservation(binding.threadId, source, (prior) => {
      if (prior) {
        if (
          prior.category !== payload.category ||
          prior.redactedSummary !== payload.redactedSummary ||
          prior.observedAt !== payload.observedAt
        )
          throw Error("Conflicting session observation");
        return prior;
      }
      return v.parse(ExecutorSessionObservationSchema, {
        ...payload,
        kind: "executorObservation",
        id: crypto.randomUUID(),
        threadId: binding.threadId,
        source,
        createdPosition: journal.nextPosition(),
        version: "1",
        assignment: { kind: "session" },
      });
    });
  }
  if (p.kind !== "toolActivity" && p.kind !== "fileChanged") return;
  if (p.attemptId !== binding.attemptId) throw Error("Foreign activity attempt");
  if (p.kind === "fileChanged") {
    journal.recordUnattributedToolChange({
      ...(p.itemId ? { itemId: p.itemId } : {}),
      threadId: binding.threadId,
      attemptId: p.attemptId,
      eventId: JSON.stringify([event.instanceId, event.sessionId, event.epoch, event.eventId]),
      path: p.path,
      change: p.change,
      destination: p.destination,
      patch: p.patch,
    });
    return;
  }
  const relationship =
    p.relationship ?? (root && { kind: "root" as const, nativeRootTurnId: root });
  if (
    !relationship ||
    (relationship.kind === "root" && root && relationship.nativeRootTurnId !== root)
  )
    throw Error("Missing or conflicting native activity relationship");
  const out = v.safeParse(
    v.object({
      text: v.optional(v.nullable(v.string())),
      exitCode: v.optional(v.nullable(v.pipe(v.number(), v.safeInteger()))),
      status: v.optional(v.nullable(v.string())),
      truncated: v.optional(v.boolean()),
    }),
    p.output,
  );
  const fields = out.success ? out.output : null;
  const status = fields?.status;
  return journal.recordToolActivity({
    threadId: binding.threadId,
    roundId,
    instanceId: event.instanceId,
    nativeSessionId: event.sessionId,
    epoch: event.epoch,
    eventId: event.eventId,
    attemptId: p.attemptId,
    callId: p.callId,
    nativeRootTurnId: root ?? "",
    relationship,
    ...(p.observation ? { observation: p.observation } : {}),
    phase: p.phase,
    inputJson: p.input === null ? null : JSON.stringify(p.input),
    outputText:
      fields && "text" in fields
        ? (fields.text ?? null)
        : p.output === null
          ? null
          : typeof p.output === "string"
            ? p.output
            : JSON.stringify(p.output),
    exitCode: fields?.exitCode ?? null,
    truncated: fields?.truncated ?? false,
    ...(status === "failed" || status === "completed" ? { reportedStatus: status } : {}),
    changes: p.changes,
    ...(p.tool ? { tool: p.tool } : {}),
    ...(p.facts ? { facts: p.facts } : {}),
    ...(p.parentCallId === undefined ? {} : { parentCallId: p.parentCallId }),
    at: Date.now(),
  });
}

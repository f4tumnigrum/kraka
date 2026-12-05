import type {
  ThreadId,
  TimelineItemId,
  ToolActivityBody,
  RoundId,
  NativeObservationRelationship,
  ToolActivityFileChange,
  ToolActivityHistoryItem,
  ToolActivityReference,
  ToolIdentity,
  ToolKind,
} from "@kraka/protocol";
import { ToolActivityBodySchema } from "@kraka/protocol";

import { ToolActivityHistoryItemSchema } from "@kraka/protocol";
import * as v from "valibot";
import type { AdapterToolFacts } from "../executor/adapter-events";
import { boundedSources, outputSources, toolFacts } from "./tool-facts";
import { classifyTool, summaryText as summary, toolSubject } from "./tool-identity";

export type ToolActivityEvent = {
  threadId: ThreadId;
  roundId?: RoundId | undefined;
  instanceId: string;
  nativeSessionId: string;
  epoch: number;
  eventId: string;
  callId: string;
  attemptId: string;
  nativeRootTurnId: string;
  relationship?: NativeObservationRelationship;
  observation?: { sourceId: string; eventId: string };
  truncated?: boolean;
  reportedStatus?: "completed" | "failed";
  phase: "started" | "progress" | "ended";
  inputJson: string | null;
  outputText: string | null;
  exitCode: number | null;
  changes?: readonly ToolActivityFileChange[] | undefined;
  tool?: { name: string; hint?: ToolKind } | undefined;
  facts?: AdapterToolFacts | undefined;
  parentCallId?: string | undefined;
  at: number;
};

export type StoredToolActivityVersion = {
  item: ToolActivityHistoryItem;
  reference: ToolActivityReference;
  read: (offset: number, length: number) => Uint8Array;
};

function inputSummary(inputJson: string | null) {
  if (inputJson === null) return null;
  const value: unknown = JSON.parse(inputJson);
  if (value && typeof value === "object" && !Array.isArray(value) && "command" in value)
    return typeof value.command === "string" ? summary(value.command) : summary(inputJson);
  return summary(inputJson);
}

function outputSummary(body: ToolActivityBody) {
  return body.output.kind === "unobserved" ? null : summary(body.output.text);
}

function nextTool(
  current: ToolIdentity | undefined,
  named: ToolActivityEvent["tool"],
  inputJson: string | null,
): ToolIdentity | undefined {
  if (!current) return named?.name ? classifyTool(named.name, inputJson, named.hint) : undefined;
  if (current.subject !== null) return current;
  const subject = toolSubject(current.kind, inputJson);
  return subject === null ? current : { ...current, subject };
}

function nextPhase(
  current: ToolActivityHistoryItem["phase"] | null,
  next: ToolActivityEvent["phase"],
): ToolActivityHistoryItem["phase"] {
  if (current === "ended" || next === "ended") return "ended";
  if (current === "progress" || next === "progress") return "progress";
  return "started";
}

function nextInput(current: ToolActivityBody["input"], event: ToolActivityEvent) {
  return event.inputJson !== null && current.kind === "unobserved"
    ? { kind: "captured" as const, json: event.inputJson }
    : current;
}

function updateBody(current: ToolActivityBody, event: ToolActivityEvent, kind: ToolKind | null) {
  const input = nextInput(current.input, event);

  let output = current.output;
  if (event.phase === "progress" && event.outputText !== null && output.kind !== "complete") {
    const text = (output.kind === "unobserved" ? "" : output.text) + event.outputText;
    output = { kind: "partial", text, truncated: false };
  }
  if (
    event.phase === "ended" &&
    event.outputText !== null &&
    event.truncated &&
    output.kind !== "complete"
  ) {
    const text =
      output.kind === "partial" && output.text.length > event.outputText.length
        ? output.text
        : event.outputText;
    output = { kind: "partial", text, truncated: true };
  } else if (event.phase === "ended" && event.outputText !== null) {
    if (output.kind === "unobserved") {
      output = { kind: "complete", text: event.outputText };
    } else if (event.outputText.startsWith(output.text)) {
      output = { kind: "complete", text: event.outputText };
    }
  }

  const exitCode =
    event.phase !== "ended"
      ? current.exitCode
      : current.status !== "completed" && current.status !== "failed"
        ? event.exitCode
        : current.exitCode;
  const status =
    event.phase !== "ended"
      ? current.status
      : exitCode === null
        ? (event.reportedStatus ?? "unknown")
        : exitCode === 0
          ? "completed"
          : "failed";
  const success =
    event.phase !== "ended"
      ? current.success
      : status === "completed"
        ? true
        : status === "failed"
          ? false
          : null;
  const changes = event.changes?.length
    ? [
        ...current.changes,
        ...event.changes.filter(
          (change) =>
            !current.changes.some((prior) => JSON.stringify(prior) === JSON.stringify(change)),
        ),
      ]
    : current.changes;
  const streams = (kind === "command" ? event.facts?.streams : undefined) ?? current.streams;
  let sources = current.sources;
  if (kind === "webSearch" && event.phase === "ended") {
    if (event.facts?.sources) sources = boundedSources(event.facts.sources);
    else if (!sources && status === "completed" && output.kind === "complete") {
      const linked = outputSources(output.text);
      if (linked.length) sources = linked;
    }
  }
  return v.parse(ToolActivityBodySchema, {
    input,
    output,
    status,
    exitCode,
    success,
    fileCoverage: "unknown",
    changes,
    ...(streams === undefined ? {} : { streams }),
    ...(sources === undefined ? {} : { sources }),
  });
}

export function evolveToolActivity(
  current: { item: ToolActivityHistoryItem; body: ToolActivityBody } | null,
  event: ToolActivityEvent,
  identity: { id: TimelineItemId; createdPosition: string; parentItemId?: TimelineItemId | null },
): { item: ToolActivityHistoryItem; body: ToolActivityBody; changed: boolean } {
  const source = current?.item.source ?? {
    instanceId: event.instanceId,
    nativeSessionId: event.nativeSessionId,
    epoch: event.epoch,
    eventId: event.eventId,
    sourceId: event.callId,
    callId: event.callId,
  };
  const priorBody =
    current?.body ??
    v.parse(ToolActivityBodySchema, {
      input: { kind: "unobserved" },
      output: { kind: "unobserved" },
      status: "running",
      exitCode: null,
      success: null,
      fileCoverage: "unknown",
      changes: [],
    });
  const captured = nextInput(priorBody.input, event);
  const inputJson = captured.kind === "captured" ? captured.json : null;
  const tool = nextTool(current?.item.tool, event.tool, inputJson);
  const body = updateBody(priorBody, event, tool?.kind ?? null);
  const phase = nextPhase(current?.item.phase ?? null, event.phase);
  const input = inputSummary(inputJson);
  const output = outputSummary(body);
  const facts =
    tool &&
    toolFacts({
      prior: current?.item.facts,
      kind: tool.kind,
      inputJson,
      body,
      ended: phase === "ended",
      reported: event.facts,
    });
  const parentItemId = current ? current.item.parentItemId : identity.parentItemId;
  const changed =
    !current ||
    phase !== current.item.phase ||
    input !== current.item.inputSummary ||
    output !== current.item.outputSummary ||
    tool !== current.item.tool ||
    JSON.stringify(facts) !== JSON.stringify(current.item.facts) ||
    JSON.stringify(body) !== JSON.stringify(current.body);
  if (!changed && current) return { ...current, changed: false };

  const item = {
    kind: "toolActivity" as const,
    id: current?.item.id ?? identity.id,
    threadId: event.threadId,
    source,
    assignment: {
      kind: "attempt" as const,
      attemptId: event.attemptId,
      relationship: event.relationship ?? {
        kind: "root" as const,
        nativeRootTurnId: event.nativeRootTurnId,
      },
    },
    phase,
    inputSummary: input,
    outputSummary: output,
    ...(tool ? { tool } : {}),
    status: body.status,
    exitCode: body.exitCode,
    changedFiles: body.changes.length,
    endedAt: phase === "ended" ? (current?.item.endedAt ?? event.at) : null,
    ...(facts ? { facts } : {}),
    ...(parentItemId === undefined ? {} : { parentItemId }),
    createdAt: current?.item.createdAt ?? event.at,
    createdPosition: current?.item.createdPosition ?? identity.createdPosition,
    version: current ? String(BigInt(current.item.version) + 1n) : "1",
  };
  return { item: v.parse(ToolActivityHistoryItemSchema, item), body, changed: true };
}

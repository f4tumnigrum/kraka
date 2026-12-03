import type { CapabilityDeclaration } from "@kraka/environment";
import {
  CAPABILITY_IDS,
  CapabilityMatrixSchema,
  type CapabilityId,
  type CapabilitySupport,
  type InstancePermission,
} from "@kraka/protocol";
import * as v from "valibot";

export const openCodeMinimumVersion = "2.4.0";
export const openCodeVerifiedVersion = "2.4.4";
export const verifiedVersion = /^2\.4\./;
export const decodedVersion = /^2\.[34]\./;
export type OpenCodeFacts = {
  version: string | null;
  failure: string | null;
  owned: boolean;
  local: boolean;
  persistent: boolean;
  isolated: boolean;
  todo: boolean;
  oauth: boolean;
  limits: boolean;
  authenticated: boolean | null;
  models: boolean;
};
const native = { kind: "native" } as const;
const off = (reason: string): CapabilitySupport => ({ kind: "unsupported", reason });
const basic = new Set<CapabilityId>([
  "startSession",
  "resumeSessionAfterProcessExit",
  "submitTextInput",
  "steerCurrentRound",
  "readHistory",
  "streamResponse",
  "exposeReasoning",
  "reportToolActivity",
  "reportRoundEnd",
  "declareTransport",
  "configureWorkspace",
  "configureEnvironment",
]);
function unavailable(id: CapabilityId, f: OpenCodeFacts): string | null {
  switch (id) {
    case "resumeSessionAfterProcessExit":
      return f.persistent
        ? null
        : "The service names no persistent database, and an in-memory one ends with its process";
    case "resumeSessionAfterHostRestart":
      return !f.owned || f.persistent
        ? null
        : "The environment's own service has no persistent database to reopen";
    case "updatePlan":
      return f.todo
        ? null
        : f.owned
          ? "The todo tool is off by default; set OPENCODE_FLAGS=todo on this instance"
          : "An external service's todo flag cannot be read from here";
    case "isolateAccounts":
      return !f.owned
        ? "An external service keeps its owner's configuration and credentials"
        : f.isolated
          ? null
          : "No configuration root is registered, so this instance shares the default credentials";
    case "startLogin":
      return f.oauth ? null : "The service lists no integration with OAuth sign-in";
    case "listModels":
    case "changeModel":
    case "setModelOptions":
      return f.models ? null : "The service returned no model catalog for this directory";
    case "reportQuota":
      return f.limits
        ? null
        : "No Console workspace is connected, so the service returns no usage limits";
    case "declareTerms":
      return "The published snapshot has no field for licence and account terms";
    case "provideTools":
      return f.local ? null : "A remote service cannot reach this environment's tool endpoint";
    case "configureEnvironment":
      return f.owned ? null : "An external service runs with its owner's launch environment";
    default:
      return null;
  }
}
export function matrixFor(f: OpenCodeFacts) {
  const current = f.version !== null && /^2\./.test(f.version);
  const full = current && decodedVersion.test(f.version ?? "");
  return v.parse(
    CapabilityMatrixSchema,
    Object.fromEntries(
      CAPABILITY_IDS.map((id): [CapabilityId, CapabilitySupport] => {
        if (f.version === null)
          return [id, off("Service not reached: " + (f.failure ?? "probe failed"))];
        if (!current)
          return [id, off(`OpenCode ${f.version} is not a 2.x service this package decodes`)];
        if (!full && !basic.has(id))
          return [id, off(`Not verified on OpenCode ${f.version}; the verified release is 2.4.4`)];
        const reason = unavailable(id, f);
        if (reason) return [id, off(reason)];
        return [
          id,
          id === "selectPermissionMode"
            ? {
                kind: "substitute",
                reason:
                  "Modes become action, resource and effect rules; there is no separate reviewer for an automatic review mode",
              }
            : native,
        ];
      }),
    ),
  );
}
const assumed: OpenCodeFacts = {
  version: "2.3.0",
  failure: null,
  owned: true,
  local: true,
  persistent: true,
  isolated: true,
  todo: true,
  oauth: true,
  limits: true,
  authenticated: null,
  models: true,
};
export function declaration(
  facts: OpenCodeFacts | boolean,
  checkedAt: number,
  ceiling: InstancePermission["ceiling"],
  version = 1,
): CapabilityDeclaration<"opencode"> {
  const f: OpenCodeFacts =
    typeof facts === "boolean"
      ? facts
        ? assumed
        : { ...assumed, version: null, failure: "probe failed" }
      : facts;
  const matrix = matrixFor(f);
  const available = f.version !== null && /^2\./.test(f.version);
  const ready = { state: available ? ("yes" as const) : ("no" as const), verifiedAt: checkedAt },
    unknown = { state: "unknown", verifiedAt: null } as const;
  const layer = (known: boolean | null) =>
    available && known ? { state: "yes" as const, verifiedAt: checkedAt } : unknown;
  const media = (id: CapabilityId) =>
    matrix[id].kind === "native" ? (["text", "image", "file"] as const) : (["text"] as const);
  const steer = (id: CapabilityId) =>
    matrix[id].kind === "unsupported"
      ? ({ support: matrix[id], readReceipt: "no", accepts: [] } as const)
      : ({
          support: matrix[id],
          readReceipt: "yes",
          accepts: media("steerCurrentWithAttachments"),
        } as const);
  const requests = matrix.answerAfterDisconnect.kind === "native" ? "liveOnly" : "notResumable";
  return {
    family: "opencode",
    version,
    checkedAt,
    readiness: {
      configured: ready,
      installed: ready,
      authenticated: layer(f.authenticated),
      model: layer(f.models),
      operation: ready,
    },
    matrix,
    input: { receipt: "proof", deduplicate: "none", query: "sameSession" },
    answer: {
      receipt: matrix.answerApprovalChoices.kind === "native" ? "proof" : "none",
      deduplicate: "none",
      query: "none",
    },
    steering: {
      queueNext: steer("queueNextInput"),
      restartCurrent: {
        support: off("An interrupt and a new attempt are two separate actions"),
        readReceipt: "no",
        accepts: [],
      },
      insertCurrent: steer("steerCurrentRound"),
    },
    requests: {
      question: { afterSessionLoss: requests },
      approval: { afterSessionLoss: requests },
    },
    permission: {
      enforcement: "native",
      changeEffective: matrix.changePermissionDuringRun.kind === "native" ? "nextTool" : "restart",
      modes: !available
        ? []
        : ceiling === "open"
          ? ["ask", "edits", "open"]
          : ceiling === "edits"
            ? ["ask", "edits"]
            : ["ask"],
    },
    textGeneration: off("No verified tool-free short session for text generation"),
    endReasons: ["completed", "failed", "stopped", "superseded", "unknown"],
    childWork: matrix.reportChildWork.kind === "native" ? "nativeTask" : "unsupported",
  };
}

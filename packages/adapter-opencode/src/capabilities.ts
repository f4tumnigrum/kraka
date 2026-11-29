import type { CapabilityDeclaration } from "@kraka/environment";
import {
  CAPABILITY_IDS,
  CapabilityMatrixSchema,
  type CapabilityId,
  type InstancePermission,
} from "@kraka/protocol";
import * as v from "valibot";
export function declaration(
  available: boolean,
  checkedAt: number,
  ceiling: InstancePermission["ceiling"],
  version = 1,
): CapabilityDeclaration<"opencode"> {
  const supported = new Set<CapabilityId>([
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
  const unsupported = {
    kind: "unsupported",
    reason: "No verified OpenCode operation for this configuration",
  } as const;
  const matrix = v.parse(
    CapabilityMatrixSchema,
    Object.fromEntries(
      CAPABILITY_IDS.map((id) => [
        id,
        available && supported.has(id) ? { kind: "native" } : unsupported,
      ]),
    ),
  );
  const ready = { state: available ? ("yes" as const) : ("no" as const), verifiedAt: checkedAt },
    unknown = { state: "unknown", verifiedAt: null } as const;
  const off = { support: unsupported, readReceipt: "no", accepts: [] } as const;
  return {
    family: "opencode",
    version,
    checkedAt,
    readiness: {
      configured: ready,
      installed: ready,
      authenticated: unknown,
      model: unknown,
      operation: ready,
    },
    matrix,
    input: { receipt: "proof", deduplicate: "none", query: "sameSession" },
    answer: { receipt: "none", deduplicate: "none", query: "none" },
    steering: {
      queueNext: off,
      restartCurrent: off,
      insertCurrent: { support: matrix.steerCurrentRound, accepts: ["text"], readReceipt: "yes" },
    },
    requests: {
      question: { afterSessionLoss: "notResumable" },
      approval: { afterSessionLoss: "notResumable" },
    },
    permission: {
      enforcement: "native",
      changeEffective: "restart",
      modes: !available
        ? []
        : ceiling === "open"
          ? ["ask", "edits", "open"]
          : ceiling === "edits"
            ? ["ask", "edits"]
            : ["ask"],
    },
    endReasons: ["completed", "failed", "stopped", "superseded", "unknown"],
    childWork: "unsupported",
  };
}

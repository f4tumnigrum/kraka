// What a host that loads a preview page is asked to do, and what it answers. This file imports
// only the protocol, so both the previews and the operations on them can import it.
import type * as v from "valibot";
import type {
  CommandId,
  PreviewAct,
  PreviewAction,
  PreviewActionResult,
  PreviewAddress,
  PreviewControl,
  PreviewDiagnostic,
  PreviewDialog,
  PreviewElement,
  PreviewReadPart,
  PreviewRefusal,
  PreviewSnapshotIdSchema,
  PreviewWait,
  PreviewWaitResult,
  PrincipalId,
} from "@kraka/protocol";

export type NavigationId = PreviewAct["navigationId"];
export type ControlEpoch = PreviewControl["epoch"];
export type SnapshotId = v.InferOutput<typeof PreviewSnapshotIdSchema>;
export type PreviewRefusalReason = PreviewRefusal["reason"];
export type Refused = { kind: "refused"; reason: PreviewRefusalReason; control?: PreviewControl };
/** What the caller may still do at the moment it is asked. */
export type PreviewGrant = { kind: "granted" } | Refused | { kind: "unauthorized" };
export type PreviewHostEffect =
  | { kind: "dispatched"; result: PreviewActionResult }
  | Refused
  | { kind: "unauthorized" };
/** One write as the loading host receives it. `operationId` names this attempt at the host. */
export type PreviewOperation = {
  actor: PrincipalId;
  commandId: CommandId;
  operationId: string;
  address: PreviewAddress;
  navigationId: NavigationId;
  controlEpoch: ControlEpoch;
  action: PreviewAction;
  /** Rechecks permission, owner, epoch and navigation. The host calls it at its final dispatch point. */
  currentGrant: () => PreviewGrant;
  /** The first input of this action has left for the browser. */
  dispatched: () => void;
};
export type PreviewHostSample = {
  kind: "sampled";
  sampledAt: number;
  dialog: PreviewDialog | null;
  text?: { value: string; truncated: boolean; sampledAt: number };
  controls?: {
    snapshotId: SnapshotId;
    elements: (Omit<PreviewElement, "reference"> & { elementId: string })[];
    truncated: boolean;
    sampledAt: number;
  };
  diagnostics?: PreviewDiagnostic[];
  screenshot?: { bytes: Uint8Array; width: number; height: number; capturedAt: number };
  unavailable: PreviewReadPart[];
};
/** The page operations a loading host may offer. A host without them answers `unsupported`. */
export interface PreviewOperatingHost {
  read(input: {
    address: PreviewAddress;
    navigationId: NavigationId;
    controlEpoch: ControlEpoch;
    parts: readonly PreviewReadPart[];
  }): Promise<PreviewHostSample | { kind: "refused"; reason: "navigationChanged" }>;
  operate(operation: PreviewOperation): Promise<PreviewHostEffect>;
  wait(input: { wait: PreviewWait; timeoutMs: number }): Promise<PreviewWaitResult>;
}
/** Reported by a loading host for a fixture that watches it. Product behaviour never reads these. */
export type PreviewHostEvent =
  | { kind: "barrier"; commandId: string }
  | { kind: "disposition"; commandId: string; outcome: string; dispatches: number }
  | { kind: "dialogOpen"; tabId: string; dialogId: string; message: string }
  | { kind: "waitListenerInstalled"; commandId: string; navigationId: string }
  | {
      kind: "waitSample";
      commandId: string;
      vector: boolean[];
      listening: boolean;
      results: number;
    }
  | { kind: "waitListenerRemoved"; commandId: string; outcome: PreviewWaitResult["outcome"] }
  | { kind: "hostExit"; hostGeneration: string };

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
export type PreviewGrant = { kind: "granted" } | Refused | { kind: "unauthorized" };
export type PreviewHostEffect =
  | { kind: "dispatched"; result: PreviewActionResult }
  | Refused
  | { kind: "unauthorized" };
export type PreviewOperation = {
  actor: PrincipalId;
  commandId: CommandId;
  operationId: string;
  address: PreviewAddress;
  navigationId: NavigationId;
  controlEpoch: ControlEpoch;
  action: PreviewAction;
  currentGrant: () => PreviewGrant;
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

// The commands a session takes, and what invoking one returns.
import type {
  AttemptId,
  ContextOperationObservation,
  DeliveryId,
  NativeItemId,
  NativeRequestId,
  NativeRootTurnId,
  NativeSessionId,
  TodoAnswer,
} from "@kraka/protocol";
import type { ChildIdentity, ForceAction } from "./executor-child";
import type {
  SteeringMode,
  AdapterInput,
  AdapterAttachment,
  AdapterJsonValue,
} from "./adapter-contract";
import type { ServiceCommand } from "./adapter-services";

export type AdapterCommand =
  | {
      kind: "deliverInput";
      capability: "submitTextInput" | "submitImageInput" | "submitFileInput";
      deliveryId: DeliveryId;
      attemptId: AttemptId;
      input: AdapterInput;
      carriers?: readonly AdapterAttachment[];
    }
  | {
      kind: "deliverAnswer";
      capability: "answerApprovalChoices";
      deliveryId: DeliveryId;
      attemptId: AttemptId;
      requestId: NativeRequestId;
      answer: TodoAnswer;
      reply?: import("@kraka/protocol").TodoReplyContent;
    }
  | { kind: "stop"; capability: "stopRound"; deliveryId: DeliveryId; attemptId: AttemptId }
  | {
      /** Ends only the reserved native child. The delivery ID is the saved dispatch ID of the force intent. */
      kind: "forceStop";
      capability: "stopRound";
      deliveryId: DeliveryId;
      attemptId: AttemptId;
      root: NativeRootTurnId;
      process: ChildIdentity;
    }
  | {
      kind: "steer";
      capability: "steerCurrentRound" | "queueNextInput" | "steerCurrentWithAttachments";
      deliveryId: DeliveryId;
      attemptId: AttemptId;
      mode: SteeringMode;
      input: AdapterInput;
      carriers?: readonly AdapterAttachment[];
    }
  | {
      kind: "inspect";
      capability: "readHistory";
      deliveryId: DeliveryId;
      attemptId: AttemptId;
      subject: "input" | "answer" | "steer";
    }
  | ServiceCommand
  | {
      kind: "setPermission";
      capability: "selectPermissionMode" | "changePermissionDuringRun";
      deliveryId: DeliveryId;
      selected: string;
    }
  | {
      kind: "nativeAction";
      capability: "forkAtRound" | "rollbackRounds" | "clearSession" | "readHistory";
      deliveryId: DeliveryId;
      action: "fork" | "rollback" | "clear" | "readHistory";
      target: NativeRootTurnId | null;
      /** The thread a clear settles. An adapter that reports the operation itself needs it. */
      threadId?: import("@kraka/protocol").ThreadId;
      /**
       * A fork of a history without native turn IDs. `entry` is the stored input receipt of the
       * target round and `next` that of the round after it, or null when the target is the last.
       */
      receipts?: { entry: NativeItemId; next: NativeItemId | null };
    }
  | {
      kind: "rewind";
      capability: "rollbackRounds";
      deliveryId: DeliveryId;
      roots: readonly NativeRootTurnId[];
      keep: number;
      inspectOnly: boolean;
      /** The stored input receipt of each root, in the same order. Null where none was recorded. */
      receipts?: readonly (NativeItemId | null)[];
    };

export type InspectionResult =
  | { kind: "found"; nativeId: NativeItemId | NativeRequestId }
  | { kind: "definitelyAbsent" }
  | { kind: "unknown" };
export type InvocationResult =
  | {
      kind: "rewind";
      outcome: "succeeded" | "failed" | "unknown";
      /** Set when the rewind is a new native session that left the original one untouched. */
      nativeSessionId?: NativeSessionId;
    }
  | { kind: "written"; deliveryId: DeliveryId }
  | { kind: "forceStop"; action: ForceAction }
  | { kind: "inspection"; result: InspectionResult }
  | { kind: "history"; rows: readonly AdapterJsonValue[]; next: string | null }
  | { kind: "nativeBinding"; nativeSessionId: NativeSessionId }
  | { kind: "contextOperation"; result: ContextOperationObservation }
  | { kind: "service"; result: AdapterJsonValue };

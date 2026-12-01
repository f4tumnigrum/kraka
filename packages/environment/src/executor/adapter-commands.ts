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
} from "./adapter-types";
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
      threadId?: import("@kraka/protocol").ThreadId;
      receipts?: { entry: NativeItemId; next: NativeItemId | null };
    }
  | {
      kind: "rewind";
      capability: "rollbackRounds";
      deliveryId: DeliveryId;
      roots: readonly NativeRootTurnId[];
      keep: number;
      inspectOnly: boolean;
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
      nativeSessionId?: NativeSessionId;
    }
  | { kind: "written"; deliveryId: DeliveryId }
  | { kind: "forceStop"; action: ForceAction }
  | { kind: "inspection"; result: InspectionResult }
  | { kind: "history"; rows: readonly AdapterJsonValue[]; next: string | null }
  | { kind: "nativeBinding"; nativeSessionId: NativeSessionId }
  | { kind: "contextOperation"; result: ContextOperationObservation }
  | { kind: "service"; result: AdapterJsonValue };

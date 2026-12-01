// The events an adapter reports from a session, and how a round can end.
import type {
  AdapterFamily,
  AttemptId,
  ContextOperationObservation,
  DeliveryId,
  ExecutorSessionObservationPayload,
  MessageId,
  NativeItemId,
  NativeObservationRelationship,
  NativeRequestId,
  NativeRootTurnId,
  NativeSessionId,
  RoundEndTimeEvidence,
  TodoRequestBody,
  ToolActivityFileChange,
} from "@kraka/protocol";
import type {
  AdapterInstance,
  SessionRecovery,
  PermissionEffectiveAt,
  AdapterJsonValue,
} from "./adapter-contract";

export type AdapterFailure =
  | { kind: "unexpectedExit"; code: number | null; signal: string | null }
  | { kind: "protocolError"; message: string }
  | { kind: "authentication"; message: string }
  | { kind: "usageLimit"; resetAt: number | null }
  | { kind: "transportError"; message: string }
  | { kind: "operationRejected"; message: string }
  | { kind: "unknown"; message: string };
export type ApprovalAuthority = {
  permission: import("@kraka/protocol").PermissionItem;
  choices: readonly Extract<import("@kraka/protocol").TodoReplyContent, { kind: "approval" }>[];
};
export type RequestBody = TodoRequestBody;
export type Recovery = SessionRecovery;
export type RoundEnd =
  | { reason: "failed"; failure: AdapterFailure; nativeReason: string | null }
  | {
      reason: "completed" | "stopped" | "superseded" | "unknown";
      nativeReason: string | null;
    };
export type NativeReceipt =
  | { kind: "input" | "steer"; sessionId: NativeSessionId; itemId: NativeItemId }
  | { kind: "answer"; sessionId: NativeSessionId; requestId: NativeRequestId };
export type AdapterEventPayload =
  | { kind: "deliveryWritten"; deliveryId: DeliveryId; attemptId: AttemptId; at: number }
  | {
      kind: "deliveryReceived";
      deliveryId: DeliveryId;
      attemptId: AttemptId;
      receipt: NativeReceipt;
    }
  | {
      kind: "roundStarted";
      attemptId: AttemptId;
      nativeRootTurnId: NativeRootTurnId;
      at: number | null;
    }
  | {
      kind: "contentDelta";
      attemptId: AttemptId;
      itemId: NativeItemId;
      role: "assistant" | "reasoning";
      text: string;
      finalText: string | null;
    }
  | {
      kind: "toolActivity";
      attemptId: AttemptId;
      callId: NativeItemId;
      relationship?: NativeObservationRelationship;
      observation?: { eventId: string; sourceId: string };
      changes?: readonly ToolActivityFileChange[];
      phase: "started" | "progress" | "ended";
      input: AdapterJsonValue | null;
      output: AdapterJsonValue | null;
    }
  | {
      kind: "planChanged";
      attemptId: AttemptId;
      items: readonly { id: string; text: string; state: "pending" | "active" | "complete" }[];
    }
  | {
      kind: "requestOpened";
      attemptId: AttemptId;
      requestId: NativeRequestId;
      recovery: Recovery;
      body: RequestBody;
      approval?: ApprovalAuthority;
      nativeNode?: NativeItemId;
      fallback?: Extract<
        Extract<
          import("@kraka/protocol").TodoRoute,
          { kind: "live"; subject: "question" }
        >["fallback"],
        { kind: "asMessage" }
      >;
    }
  | { kind: "requestClosed"; attemptId: AttemptId; requestId: NativeRequestId }
  | { kind: "steerRead"; attemptId: AttemptId; messageId: MessageId }
  | {
      kind: "childChanged";
      attemptId: AttemptId;
      childId: NativeRootTurnId;
      parentId: NativeRootTurnId;
      origin: "nativeTask" | "workflow";
      state: "started" | "active" | "completed" | "failed" | "stopped";
      /** One run of the native task. Null when the executor did not name it. */
      run?: string | null;
      /** A coordinator, or a member whose native record names its coordinator and that run. */
      workflow?:
        | { role: "coordinator"; name: string | null }
        | { role: "member"; coordinatorRun: string };
    }
  | {
      kind: "fileChanged";
      itemId?: import("@kraka/protocol").NativeItemId;
      attemptId: AttemptId;
      path: string;
      change: "created" | "modified" | "deleted" | "moved";
      destination: string | null;
      patch: string | null;
    }
  | {
      kind: "quotaUpdated";
      attemptId: AttemptId;
      account: string;
      windows: import("@kraka/protocol").QuotaWindow[];
    }
  | {
      kind: "usageUpdated";
      sourceId?: string;
      /** The model the measured message itself reports, when it differs from the selection. */
      model?: string;
      attemptId: AttemptId;
      scope: "step" | "round" | "session";
      counters: Readonly<Record<string, number | null>>;
      cost: number | null;
      currency: string | null;
      priceSource: "reported" | "estimated" | "unknown";
    }
  | {
      kind: "nativeActionCompleted";
      deliveryId: DeliveryId;
      action: "rollback" | "fork" | "readHistory";
      result: "completed" | "failed";
      nativeRootTurnId: NativeRootTurnId | null;
    }
  | {
      kind: "nativeActionCompleted";
      deliveryId: DeliveryId;
      action: "clear";
      result: "completed" | "failed";
      nativeSessionId: NativeSessionId | null;
    }
  | {
      kind: "permissionApplied";
      attemptId: AttemptId;
      effectiveAt: PermissionEffectiveAt;
      toolId: NativeItemId | null;
      mode: string;
      enforcement: "native" | "adapter" | "unknown";
    }
  | {
      kind: "roundEnded";
      attemptId: AttemptId;
      nativeRootTurnId: NativeRootTurnId;
      endedAt: number;
      endTimeEvidence: RoundEndTimeEvidence;
      outcome: RoundEnd;
    }
  | {
      kind: "sessionObservationLinked";
      attemptId: AttemptId;
      observation: { eventId: string; sourceId: string };
      relationship: NativeObservationRelationship;
    }
  | ({ kind: "sessionObservation"; sourceId: string } & ExecutorSessionObservationPayload)
  | { kind: "contextOperation"; result: ContextOperationObservation }
  | { kind: "sessionLost"; failure: AdapterFailure; observedAt?: number };
export type AdapterEventEnvelope<F extends AdapterFamily = AdapterFamily> = AdapterInstance<F> & {
  sessionId: NativeSessionId;
  epoch: number;
  eventId: string;
  payload: AdapterEventPayload;
};
export type AdapterNormalizerState<F extends AdapterFamily = AdapterFamily> = {
  family: F;
  epoch: number;
  pendingDeliveries: ReadonlyMap<
    string,
    { deliveryId: DeliveryId; attemptId: AttemptId; subject: "input" | "answer" | "steer" }
  >;
  partialContent: ReadonlyMap<string, { role: "assistant" | "reasoning"; text: string }>;
};
export type NormalizedEvents<F extends AdapterFamily = AdapterFamily> = {
  events: readonly AdapterEventPayload[];
  state: AdapterNormalizerState<F>;
};

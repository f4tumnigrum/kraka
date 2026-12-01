import * as v from "valibot";
import type { ChildIdentity, ForceAction } from "./process-owner";
import type {
  LoginFlow,
  LoginResult,
  ModelCatalog,
  AuthenticationResult,
} from "./executor-records";
import type {
  AttemptId,
  DeliveryId,
  ExecutorInstanceId,
  HandoffContext,
  InstancePermission,
  Message,
  MessageId,
  NativeItemId,
  NativeRequestId,
  NativeRootTurnId,
  NativeSessionId,
  ObjectVersion,
  ProjectId,
  RoundEndTimeEvidence,
  ExecutorSessionObservationPayload,
  NativeObservationRelationship,
  ToolActivityFileChange,
  ContextOperationObservation,
  TodoAnswer,
  TodoRequestBody,
  WritingTask,
} from "@kraka/protocol";

import {
  CapabilityMatrixSchema,
  type AdapterFamily,
  type CapabilityId,
  type CapabilitySupport,
  type CapabilityMatrix,
} from "@kraka/protocol";
export {
  ADAPTER_FAMILIES,
  CAPABILITY_IDS,
  CAPABILITY_LABELS,
  AdapterFamilySchema,
  CapabilityIdSchema,
  CapabilitySupportSchema,
  CapabilityMatrixSchema,
  CAPABILITY_GROUPS,
  type AdapterFamily,
  type CapabilityId,
  type CapabilitySupport,
  type CapabilityMatrix,
  type CapabilityGroup,
} from "@kraka/protocol";

export function parseCapabilityMatrix(value: unknown): AdapterCallResult<CapabilityMatrix> {
  const parsed = v.safeParse(CapabilityMatrixSchema, value);
  return parsed.success
    ? { kind: "ok", value: parsed.output }
    : { kind: "rejected", reason: "invalidCapabilitySnapshot", message: null };
}

export type AdapterRejectedReason =
  | "unsupported"
  | "notFound"
  | "alreadyClosed"
  | "idConflict"
  | "wrongFamily"
  | "invalidCapabilitySnapshot"
  | "notAuthenticated"
  | "usageLimited"
  | "requestExpired"
  | "unsafeToRetry"
  | "invalidState"
  | "operationRejected";

/** Expected operational failures are values. An adapter implementation bug throws as a program error. */
export type AdapterCallResult<T> =
  | { kind: "ok"; value: T }
  | {
      kind: "rejected";
      reason: AdapterRejectedReason;
      message: string | null;
      resetAt?: number | null;
    };

export type AdapterInstance<F extends AdapterFamily = AdapterFamily> = {
  family: F;
  instanceId: ExecutorInstanceId;
};
export type AdapterSessionBinding<F extends AdapterFamily = AdapterFamily> = {
  family: F;
  instanceId: ExecutorInstanceId;
  nativeSessionId: NativeSessionId | null;
  epoch: number;
};
export type ReadinessLayer = "configured" | "installed" | "authenticated" | "model" | "operation";
export type Readiness = { state: "yes" | "no" | "unknown"; verifiedAt: number | null };
export type ReceiptGuarantee = "proof" | "none" | "unknown";
export type RetryScope = "sameSession" | "acrossRestart" | "none" | "unknown";
export type DeliveryGuarantee = {
  receipt: ReceiptGuarantee;
  deduplicate: RetryScope;
  query: RetryScope;
};
export type SteeringMode = "queueNext" | "insertCurrent" | "restartCurrent";
export type PayloadKind = "text" | "image" | "file";
export type SessionRecovery = "liveOnly" | "afterSessionLoss" | "messageFallback" | "notResumable";
export type PermissionEffectiveAt = "now" | "nextTool" | "nextTurn" | "restart" | "unknown";

export type CapabilityDeclaration<F extends AdapterFamily = AdapterFamily> = {
  family: F;
  version: number;
  checkedAt: number;
  readiness: Readonly<Record<ReadinessLayer, Readiness>>;
  matrix: CapabilityMatrix;
  input: DeliveryGuarantee;
  answer: DeliveryGuarantee;
  steering: Readonly<
    Record<
      SteeringMode,
      {
        support: CapabilitySupport;
        readReceipt: "yes" | "no" | "unknown";
        accepts: readonly PayloadKind[];
      }
    >
  >;
  requests: Readonly<Record<"approval" | "question", { afterSessionLoss: SessionRecovery }>>;
  permission: {
    modes: readonly string[];
    enforcement: "native" | "adapter" | "unknown";
    changeEffective: PermissionEffectiveAt;
  };
  textGeneration?: CapabilitySupport;
  endReasons: readonly RoundEnd["reason"][];
  childWork: "unsupported" | "nativeTask" | "workflow" | "nativeTaskAndWorkflow";
};

export type AdapterCapability = CapabilityId | "generateText";
export type ActionPermit<F extends AdapterFamily, C extends AdapterCapability> = {
  instanceId: ExecutorInstanceId;
  family: F;
  capabilityVersion: number;
  stillAllowed?: () => boolean;
  capability: C;
  support: Exclude<CapabilitySupport, { kind: "unsupported" }>;
};
export type SessionSetup = {
  threadTitle?: string;
  workingDirectory: string;
  additionalDirectories: readonly string[];
  environment: Readonly<Record<string, string>>;
  model: { id: string; options: Readonly<Record<string, string | number | boolean>> };
  permission: InstancePermission;
  /** Set when the session is opened only to replace its binding with a fresh native session. */
  purpose?: "clear";
};
export type OpenSessionInput<F extends AdapterFamily> = {
  instance: AdapterInstance<F>;
  resume: NativeSessionId | null;
  attemptId: AttemptId;
  setup: SessionSetup;
};
/** Text has already been expanded. References identify its sources and must not be expanded a second time. */
export type AdapterInput = Pick<Message, "id" | "text" | "attachments" | "references">;
/** One claimed attachment as frozen for a delivery: where its bytes are on this machine and what they were. */
export type AdapterAttachment = {
  reference: Message["attachments"][number];
  path: string;
  mediaType: string;
  byteLength: number;
  /** The digest recorded at upload. An adapter sends nothing whose bytes no longer match it. */
  digest: string;
};
export type AdapterJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly AdapterJsonValue[]
  | { readonly [key: string]: AdapterJsonValue };
type Service<C extends AdapterCapability, R extends { kind: string }> = {
  kind: "service";
  capability: C;
  deliveryId: DeliveryId;
  request: R;
};
export type LoginObserver = {
  signal: AbortSignal;
  authorize: (action?: "cancel") => boolean;
  completed: (nativeLoginId: string, success: boolean) => void;
  disconnected: () => void;
  track: (closed: Promise<void>) => void;
};
/** Lists a project's native sessions, or pages one session's visible messages. No coding attempt or new native session is involved. */
export type NativeDiscoveryRequest = {
  kind: "discover";
  instance: AdapterInstance;
  credentialVersion: ObjectVersion | null;
  projectId: ProjectId;
  canonicalDirectory: string;
  /** Opaque to the caller and scoped to this instance, directory and session. */
  cursor: string | null;
  /** Null lists sessions. A native ID pages that session's visible messages. */
  session: NativeSessionId | null;
};
export type NativeDiscoveredSession = {
  nativeSessionId: NativeSessionId;
  /** The working directory the native record names. */
  directory: string;
  /** The physical file or account-scoped store the record was read from. */
  historySource: string;
  title: string | null;
  createdAt: number | null;
  updatedAt: number | null;
};
export type NativeDiscoveredMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: number | null;
};
type DiscoveryCounts = {
  /** The opaque account identity the native records were read under. */
  account: string;
  /** Records that could not be decoded. Their identity is never invented. */
  skipped: number;
  scannedBytes: number;
  next: string | null;
};
/** Distinct from the session-scoped history rows returned by a native action. */
export type NativeDiscoveryPage =
  | ({ kind: "sessions"; sessions: readonly NativeDiscoveredSession[] } & DiscoveryCounts)
  | ({
      kind: "messages";
      session: NativeDiscoveredSession;
      messages: readonly NativeDiscoveredMessage[];
    } & DiscoveryCounts);
type ServiceCommand =
  | Service<"readHistory", NativeDiscoveryRequest>
  | Service<
      "startLogin",
      | { kind: "login"; flow: LoginFlow; observer: LoginObserver }
      | { kind: "cancelLogin"; flow: LoginFlow; nativeLoginId: string }
    >
  | Service<"checkAuthentication", { kind: "checkAuthentication"; authorize?: () => boolean }>
  | Service<
      "listModels",
      {
        kind: "listModels";
        verifiedAccount?: {
          expectedAccount: string;
          authorize: () => boolean;
          authenticationPermit: ActionPermit<AdapterFamily, "checkAuthentication">;
        };
      }
    >
  | Service<
      "generateText",
      {
        kind: "generateText";
        prompt: string;
        /** The purpose the text is for. The adapter must not fall back to a session's model. */
        task: WritingTask;
        model: SessionSetup["model"];
      }
    >
  | Service<"changeModel", { kind: "changeModel"; model: SessionSetup["model"] }>
  | Service<
      "setModelOptions",
      { kind: "setModelOptions"; options: SessionSetup["model"]["options"] }
    >
  | Service<"reportTokenUsage", { kind: "usage"; scope: "round" | "session" }>
  | Service<"reportQuota", { kind: "quota"; signal?: AbortSignal }>
  | Service<"reportCost", { kind: "cost"; scope: "round" | "session" }>
  | Service<
      "compactContext",
      {
        kind: "compact";
        instructions: string | null;
        threadId?: import("@kraka/protocol").ThreadId;
      }
    >
  | Service<
      "startSession",
      {
        kind: "handoff";
        entries?: readonly import("@kraka/protocol").HandoffEntry[];
      } & HandoffContext
    >
  | Service<
      "provideTools",
      { kind: "provideTools"; tools: readonly { name: string; configuration: AdapterJsonValue }[] }
    >
  | Service<
      "stopRound",
      {
        kind: "stopChild";
        childId: NativeRootTurnId;
        /** The run the caller selected. A different live run of the same task is refused. */
        run?: string;
      }
    >;
export type ServiceRequest = ServiceCommand["request"];
export type InstanceServiceCommand = Extract<
  ServiceCommand,
  {
    capability:
      | "reportQuota"
      | "generateText"
      | "startLogin"
      | "checkAuthentication"
      | "listModels"
      | "readHistory";
  }
>;
type InstanceResults = {
  readHistory: NativeDiscoveryPage;
  reportQuota: {
    account: string;
    mode: "full" | "partial";
    windows: import("@kraka/protocol").QuotaWindow[];
  };
  startLogin: LoginResult;
  checkAuthentication: AuthenticationResult;
  listModels: ModelCatalog;
  generateText: { text: string };
};
export type InstanceServiceResult<C extends InstanceServiceCommand> = {
  kind: "service";
  result: InstanceResults[C["capability"]];
};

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
export type CloseReason = "finished" | "restart" | "shutdown";
export type CapabilityCommand<C extends AdapterCapability = AdapterCapability> = Extract<
  AdapterCommand,
  { capability: C }
>;
export type AdapterSession<F extends AdapterFamily, Handle extends object> = {
  family: F;
  instanceId: ExecutorInstanceId;
  nativeSessionId: NativeSessionId | null;
  epoch: number;
  handle: Handle;
};

export type SessionInvocationResult<C extends AdapterCommand> = C extends InstanceServiceCommand
  ? InstanceServiceResult<C>
  : C extends { capability: "compactContext" }
    ? {
        kind: "contextOperation";
        result: Extract<ContextOperationObservation, { action: "compact" }>;
      }
    : C extends { action: "clear" }
      ? {
          kind: "contextOperation";
          result: Extract<ContextOperationObservation, { action: "clear" }>;
        }
      : InvocationResult;

/** The control plane owns stable delivery IDs, attempts, todos and capability versions. */
export interface ProviderAdapter<F extends AdapterFamily, Handle extends object> {
  capabilities(instance: AdapterInstance<F>): Promise<AdapterCallResult<CapabilityDeclaration<F>>>;
  open(input: OpenSessionInput<F>): Promise<AdapterCallResult<AdapterSession<F, Handle>>>;
  /** Instance services can run before any coding session exists. */
  invoke<C extends InstanceServiceCommand>(
    instance: AdapterInstance<F>,
    permit: ActionPermit<F, NoInfer<C["capability"]>>,
    command: C,
  ): Promise<AdapterCallResult<InstanceServiceResult<C>>>;
  invoke<C extends AdapterCommand>(
    session: AdapterSession<F, Handle>,
    permit: ActionPermit<F, NoInfer<C["capability"]>>,
    command: C,
  ): Promise<AdapterCallResult<SessionInvocationResult<C>>>;
  events(
    session: AdapterSession<F, Handle>,
    after: string | null,
  ): AsyncIterable<AdapterEventEnvelope<F>>;
  close(session: AdapterSession<F, Handle>, reason: CloseReason): Promise<AdapterCallResult<void>>;
}

/** Native IDs can repeat across instances or new connections to the same recording. */
export function matchesAdapterEvent(
  binding: AdapterSessionBinding,
  event: AdapterEventEnvelope,
): boolean {
  return (
    binding.instanceId === event.instanceId &&
    binding.family === event.family &&
    binding.epoch === event.epoch &&
    binding.nativeSessionId === event.sessionId
  );
}

export function validateSessionFamily(
  expected: AdapterFamily,
  session: AdapterSessionBinding,
): AdapterCallResult<void> {
  return session.family === expected
    ? { kind: "ok", value: undefined }
    : { kind: "rejected", reason: "wrongFamily", message: null };
}

import * as v from "valibot";
import {
  CapabilityMatrixSchema,
  type AdapterFamily,
  type AttemptId,
  type CapabilityId,
  type CapabilityMatrix,
  type CapabilitySupport,
  type ContextOperationObservation,
  type ExecutorInstanceId,
  type InstancePermission,
  type Message,
  type NativeSessionId,
} from "@kraka/protocol";
import type { InstanceServiceCommand, InstanceServiceResult } from "./adapter-services";
import type { AdapterCommand, InvocationResult } from "./adapter-commands";
import type { RoundEnd, AdapterEventEnvelope } from "./adapter-events";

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
export type CloseReason = "finished" | "restart" | "shutdown";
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

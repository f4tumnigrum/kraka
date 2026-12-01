import type {
  AttemptId,
  AppNoteRead,
  AttachmentReference,
  DeliveryId,
  HandoffContext,
  DelegatedChildRecord,
  ChildResultTransfer,
  MessageId,
  ExecutorInstanceSnapshot,
  MessageReference,
  ObjectVersion,
  ThreadId,
} from "@kraka/protocol";
import type { AdapterSessionBinding, CapabilityDeclaration } from "./adapter-contract";
import type {
  AdapterInstance,
  AdapterInput,
  CredentialBinding,
  SessionSetup,
} from "./adapter-types";

export type ExecutorRegistration = AdapterInstance & {
  version: ObjectVersion;
  displayName: string;
  enabled: boolean;
  driver: {
    executable: string | null;
    args?: readonly string[] | undefined;
    endpoint: string | null;
    configurationRoot: string | null;
    historyRoot: string | null;
    variables: Readonly<
      Record<
        string,
        { kind: "literal"; value: string } | { kind: "secret"; binding: CredentialBinding }
      >
    >;
  };
  credential: CredentialBinding | null;
  model: SessionSetup["model"] | null;
  permission: SessionSetup["permission"];
};
export type InstanceProbe = AdapterInstance & {
  configurationVersion: ObjectVersion;
  credential: CredentialBinding | null;
  workingDirectory: string | null;
  model: SessionSetup["model"] | null;
  binaryVersion: string | null;
  declaration: CapabilityDeclaration;
};
/** Store the probe and publish its snapshot only while the configuration and credential binding still match. */
export interface ExecutorRegistry {
  read(instanceId: AdapterInstance["instanceId"]): Promise<ExecutorRegistration | null>;
  save(registration: ExecutorRegistration, expectedVersion: ObjectVersion | null): Promise<boolean>;
  readProbe(instanceId: AdapterInstance["instanceId"]): Promise<InstanceProbe | null>;
  snapshot(instanceId: AdapterInstance["instanceId"]): Promise<ExecutorInstanceSnapshot | null>;
  /** Derive the published view from this declaration and the matching registration, or discard a stale probe. */
  publish(probe: InstanceProbe): Promise<ExecutorInstanceSnapshot | null>;
}

/** One current binding per thread. Preserve the previous binding in history in the same conditional write. */
export type ThreadSessionBinding = AdapterSessionBinding & {
  threadId: ThreadId;
  attemptId: AttemptId;
};
export interface ThreadBindingStore {
  current(threadId: ThreadId): Promise<ThreadSessionBinding | null>;
  history(threadId: ThreadId): Promise<readonly ThreadSessionBinding[]>;
  /** Match the full current identity, keep the thread, and advance its epoch when replacing a binding. */
  replace(expected: ThreadSessionBinding | null, next: ThreadSessionBinding): Promise<boolean>;
}

type FrozenSource =
  | { kind: "reference"; reference: MessageReference }
  | { kind: "attachment"; attachment: AttachmentReference };
type DeliveredPart = FrozenSource & {
  carrier:
    | { kind: "inlineText"; text: string }
    | { kind: "bytes"; digest: string; byteLength: number }
    | { kind: "executorPath"; path: string; digest: string | null }
    | { kind: "marker"; text: string }
    | { kind: "omitted"; reason: string };
};
/** Retain immutable content by digest for byte carriers. A path records what was sent, never proof of a read. */
export type FrozenDelivery = {
  deliveryId: DeliveryId;
  attemptId: AttemptId;
  target: AdapterSessionBinding;
  messageVersion: ObjectVersion;
  input: AdapterInput;
  parts: readonly DeliveredPart[];
  appNotes?: AppNoteRead;
  handoff?: HandoffContext;
  handoffEntries?: readonly import("@kraka/protocol").HandoffEntry[];
};
export interface DeliveryStore {
  read(deliveryId: DeliveryId): Promise<FrozenDelivery | null>;
  /** Compare the entire frozen record on retry. A conflict must leave the original intact. */
  record(delivery: FrozenDelivery): Promise<"stored" | "unchanged" | "conflict">;
}

/** Child completion and its pending parent return are committed as one durable result. */
export interface ChildResultTransferStore {
  read(taskId: DelegatedChildRecord["taskId"]): Promise<DelegatedChildRecord | null>;
  readTransfer(transferId: ChildResultTransfer["id"]): Promise<ChildResultTransfer | null>;
  settle(
    record: DelegatedChildRecord,
    transfer: ChildResultTransfer,
  ): Promise<"stored" | "unchanged" | "conflict">;
  markReturned(
    transferId: ChildResultTransfer["id"],
    parentMessageId: MessageId,
    returnedAt: number,
    expectedVersion: ChildResultTransfer["version"],
  ): Promise<"returned" | "unchanged" | "conflict">;
}

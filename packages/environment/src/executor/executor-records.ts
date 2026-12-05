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
  hiddenModels?: readonly string[] | undefined;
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
export interface ExecutorRegistry {
  read(instanceId: AdapterInstance["instanceId"]): Promise<ExecutorRegistration | null>;
  save(registration: ExecutorRegistration, expectedVersion: ObjectVersion | null): Promise<boolean>;
  readProbe(instanceId: AdapterInstance["instanceId"]): Promise<InstanceProbe | null>;
  snapshot(instanceId: AdapterInstance["instanceId"]): Promise<ExecutorInstanceSnapshot | null>;
  publish(probe: InstanceProbe): Promise<ExecutorInstanceSnapshot | null>;
}

export type ThreadSessionBinding = AdapterSessionBinding & {
  threadId: ThreadId;
  attemptId: AttemptId;
};
export interface ThreadBindingStore {
  current(threadId: ThreadId): Promise<ThreadSessionBinding | null>;
  history(threadId: ThreadId): Promise<readonly ThreadSessionBinding[]>;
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
  record(delivery: FrozenDelivery): Promise<"stored" | "unchanged" | "conflict">;
}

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

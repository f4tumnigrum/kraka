import type {
  AttemptId,
  DeliveryId,
  ExecutorInstanceId,
  MessageId,
  NativeItemId,
  NativeSessionId,
  NativeObservationRelationship,
} from "@kraka/protocol";

export type OpenCodeBinding = {
  instanceId: ExecutorInstanceId;
  nativeSessionId: NativeSessionId;
  epoch: number;
  directory: string;
};
export type FrozenPrompt = {
  itemId: NativeItemId;
  deliveryId: DeliveryId;
  attemptId: AttemptId;
  messageId: MessageId;
  subject: "input" | "steer";
  text: string;
};
export type OpenCodeReceipt = {
  id: string;
  sessionID: string;
  type: string;
  delivery: string;
  payload: {
    text: string;
    files?: readonly unknown[] | undefined;
    skills?: readonly unknown[] | undefined;
    agents?: readonly unknown[] | undefined;
  };
};
export type OpenCodeEvent = {
  id: string;
  type: string;
  created?: number | undefined;
  durable?: { aggregateID: string } | undefined;
  location?: { directory: string } | undefined;
  data: {
    sessionID: string;
    inboxID?: string | undefined;
    assistantMessageID?: NativeItemId | undefined;
    ordinal?: number | undefined;
    input?: import("@kraka/environment").AdapterJsonValue | undefined;
    output?: import("@kraka/environment").AdapterJsonValue | undefined;
    delta?: string | undefined;
    text?: string | undefined;
    reason?: string | undefined;
    id?: NativeItemId | undefined;
  };
};
export type OpenCodeHistoryLink = {
  source: {
    instanceId: ExecutorInstanceId;
    nativeSessionId: NativeSessionId;
    epoch: number;
    eventId: string;
    sourceId: string;
  };
  userItemId: NativeItemId;
  relationship: NativeObservationRelationship;
};
export type OpenCodeNativeFrame = {
  lease: string;
  binding: OpenCodeBinding;
  observedAt: number;
  contentItemId?: NativeItemId | undefined;
  source:
    | { kind: "http"; frozenItemId: NativeItemId; receipt: OpenCodeReceipt }
    | { kind: "event"; event: OpenCodeEvent };
  historyLinks: readonly OpenCodeHistoryLink[];
};
export type OpenCodeState = {
  lease: string;
  binding: OpenCodeBinding;
  prompts: ReadonlyMap<string, FrozenPrompt>;
  sources: ReadonlyMap<string, OpenCodeNativeFrame["source"]>;
};

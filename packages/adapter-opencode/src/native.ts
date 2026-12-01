import type {
  AttemptId,
  DeliveryId,
  ExecutorInstanceId,
  MessageId,
  NativeItemId,
  NativeSessionId,
  NativeObservationRelationship,
  ThreadId,
} from "@kraka/protocol";

export type OpenCodeBinding = {
  instanceId: ExecutorInstanceId;
  nativeSessionId: NativeSessionId;
  epoch: number;
  directory: string;
};
export type PromptFile = { uri: string; mime?: string | undefined };
export type FrozenPrompt = {
  itemId: NativeItemId;
  deliveryId: DeliveryId;
  attemptId: AttemptId;
  messageId: MessageId;
  subject: "input" | "steer";
  text: string;
  delivery?: "steer" | "queue" | undefined;
  files?: readonly PromptFile[] | undefined;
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
type Json = import("@kraka/environment").AdapterJsonValue;
export type OpenCodeTokens = {
  input?: number | undefined;
  output?: number | undefined;
  reasoning?: number | undefined;
  cache?: { read?: number | undefined; write?: number | undefined } | undefined;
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
    inputID?: string | undefined;
    requestID?: string | undefined;
    assistantMessageID?: NativeItemId | undefined;
    ordinal?: number | undefined;
    input?: Json | undefined;
    output?: Json | undefined;
    content?: Json | undefined;
    metadata?: { readonly [key: string]: Json } | undefined;
    delta?: string | undefined;
    text?: string | undefined;
    reason?: string | undefined;
    reply?: string | undefined;
    name?: string | undefined;
    id?: NativeItemId | undefined;
    action?: string | undefined;
    resources?: readonly string[] | undefined;
    save?: readonly string[] | undefined;
    source?:
      | { type: string; messageID?: NativeItemId | undefined; id?: string | undefined }
      | undefined;
    questions?:
      | readonly { key: string; text: string; options?: readonly string[] | undefined }[]
      | undefined;
    error?:
      | { type: string; message?: string | undefined; retryAfterMs?: number | undefined }
      | undefined;
    tokens?: OpenCodeTokens | undefined;
    cost?: number | undefined;
    files?: readonly string[] | undefined;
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
  root?: string | undefined;
  requests?: ReadonlyMap<string, AttemptId> | undefined;
};
export type PendingCompaction = {
  inputId: string;
  deliveryId: DeliveryId;
  threadId: ThreadId;
  started: boolean;
};
export type OpenCodeState = {
  lease: string;
  binding: OpenCodeBinding;
  prompts: ReadonlyMap<string, FrozenPrompt>;
  sources: ReadonlyMap<string, OpenCodeNativeFrame["source"]>;
};
export type OpenCodeHistoryRow = {
  id: NativeItemId;
  type: string;
  parentID?: NativeItemId | undefined;
  sourceEventID?: string | undefined;
  sourceID?: string | undefined;
  executionID?: string | undefined;
  version?: number | undefined;
  text?: string | undefined;
  summary?: string | undefined;
  firstKeptID?: string | undefined;
  reason?: string | undefined;
  outcome?: string | undefined;
  parts?:
    | readonly { type: string; ordinal: number; text: string; final?: boolean | undefined }[]
    | undefined;
  time?: { created?: number | undefined; completed?: number | undefined } | undefined;
};
export type RecoveryLease = {
  identity: string;
  database: string | null;
  generation: number;
};
export type InstalledCursor = {
  finals: ReadonlyMap<string, string>;
  partials: ReadonlyMap<string, string>;
  events: ReadonlySet<string>;
};
export type HistoryPage = { rows: readonly unknown[]; next: string | null };
export type RecoveredItem = {
  key: string;
  assistantMessageId: NativeItemId;
  parentId: NativeItemId | null;
  ordinal: number;
  role: "assistant" | "reasoning";
  text: string;
  publish: boolean;
};
export type RecoveryGap = {
  kind: "delta" | "page" | "overflow";
  subject: string;
  reason: string;
};
export type RecoveredHistory = {
  lease: RecoveryLease;
  binding: OpenCodeBinding;
  rows: readonly OpenCodeHistoryRow[];
  items: readonly RecoveredItem[];
  events: readonly OpenCodeEvent[];
  gaps: readonly RecoveryGap[];
  complete: boolean;
};

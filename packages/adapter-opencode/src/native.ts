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
  /** Absent for the steer delivery every text prompt uses. */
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
  /** The verified native execution of this attempt, when one is known. */
  root?: string | undefined;
  /** Requests this binding opened, by native ID, with the attempt each belongs to. */
  requests?: ReadonlyMap<string, AttemptId> | undefined;
};
/** One manual compaction this handle requested. The input ID is its only native identity. */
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
/** A persisted message as the service projects it. Only these records may supply a relationship. */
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
/** The scoped recovery read of one stream generation. */
export type RecoveryLease = {
  /** Service URL, process and temporary root of the lease the handle borrowed. */
  identity: string;
  /** The database and project the session was verified in. Null when the service names none. */
  database: string | null;
  generation: number;
};
export type InstalledCursor = {
  /** Final bodies already published, by content item. */
  finals: ReadonlyMap<string, string>;
  /** Deltas received so far for a body that has no final yet. */
  partials: ReadonlyMap<string, string>;
  /** Native event IDs already applied by this binding. */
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
  /** False when an installed body already equals this one. */
  publish: boolean;
};
export type RecoveryGap = {
  kind: "delta" | "page" | "overflow";
  /** The content item or page position the missing evidence belonged to. */
  subject: string;
  reason: string;
};
export type RecoveredHistory = {
  lease: RecoveryLease;
  binding: OpenCodeBinding;
  rows: readonly OpenCodeHistoryRow[];
  items: readonly RecoveredItem[];
  /** Buffered events that history did not already settle, in arrival order, each once. */
  events: readonly OpenCodeEvent[];
  gaps: readonly RecoveryGap[];
  complete: boolean;
};

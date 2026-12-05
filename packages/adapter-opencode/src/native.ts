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
      | readonly {
          key: string;
          text: string;
          header?: string | undefined;
          custom: boolean;
          options?:
            | readonly { value: string; label: string; description: string | null }[]
            | undefined;
        }[]
      | undefined;
    error?:
      | {
          type: string;
          message?: string | undefined;
          status?: number | undefined;
          retryAfterMs?: number | undefined;
        }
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
  toolName?: string | undefined;
  toolInput?: Json | undefined;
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
  error?:
    | { type: string; message?: string | undefined; retryAfterMs?: number | undefined }
    | undefined;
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
export type OpenCodeKindStatus =
  | { status: "handled"; use: string }
  | { status: "partial"; use: string; dropped: string }
  | { status: "observed"; reason: string }
  | { status: "ignored"; reason: string };

const global = {
  status: "ignored",
  reason: "Carries no session ID, so no session stream reads it",
} as const;
const lifecycle = {
  status: "ignored",
  reason: "Session bookkeeping the thread does not show",
} as const;

export const openCodeEventInventory: Readonly<Record<string, OpenCodeKindStatus>> = {
  "server.connected": { status: "handled", use: "Stream greeting; a later one starts recovery" },
  "session.execution.started": {
    status: "handled",
    use: "Begins the round of the first input it delivers",
  },
  "session.execution.succeeded": { status: "handled", use: "Ends the round as completed" },
  "session.execution.failed": {
    status: "handled",
    use: "Ends the round with a failure classified from its error type and retry time",
  },
  "session.execution.interrupted": {
    status: "handled",
    use: "Ends the round as stopped or superseded by its reason",
  },
  "session.inbox.delivered": {
    status: "handled",
    use: "Confirms input and steering reached the model, and names the round's input",
  },
  "session.inbox.enqueued": {
    status: "ignored",
    reason: "The receipt comes from the prompt reply with the same message ID",
  },
  "session.inbox.cancelled": {
    status: "observed",
    reason: "No contract event for a withdrawn queued input",
  },
  "session.inbox.delivery.changed": {
    status: "observed",
    reason: "No contract event for moving queued input between steer and queue",
  },
  "session.step.started": {
    status: "partial",
    use: "Links the assistant message to the running round",
    dropped: "Agent name, model and snapshot",
  },
  "session.step.first-token": { status: "ignored", reason: "Timing only" },
  "session.step.streamed": { status: "ignored", reason: "Timing only" },
  "session.step.ended": {
    status: "partial",
    use: "Step usage, cost and context fill",
    dropped: "Finish reason and snapshot; the round outcome comes from the execution events",
  },
  "session.step.failed": {
    status: "observed",
    reason: "The failure that ends the round arrives again on session.execution.failed",
  },
  "session.text.started": { status: "ignored", reason: "A text item opens on its first delta" },
  "session.text.delta": { status: "handled", use: "Assistant text deltas" },
  "session.text.ended": { status: "handled", use: "Final assistant text" },
  "session.reasoning.started": {
    status: "ignored",
    reason: "A reasoning item opens on its first delta",
  },
  "session.reasoning.delta": { status: "handled", use: "Reasoning deltas" },
  "session.reasoning.ended": { status: "handled", use: "Final reasoning text" },
  "session.tool.input.started": {
    status: "partial",
    use: "Tool name for the call",
    dropped: "Nothing is emitted until the arguments are complete",
  },
  "session.tool.input.delta": {
    status: "ignored",
    reason: "Argument streaming; the full input arrives on session.tool.called",
  },
  "session.tool.input.ended": {
    status: "ignored",
    reason: "Argument text; the parsed input arrives on session.tool.called",
  },
  "session.tool.called": { status: "handled", use: "Tool activity started with its input" },
  "session.tool.progress": {
    status: "partial",
    use: "Tool activity progress",
    dropped: "Progress metadata such as the background shell ID",
  },
  "session.tool.success": {
    status: "handled",
    use: "Tool activity ended with output, exit code, truncation, saved output path, file changes, plan and child session",
  },
  "session.tool.failed": { status: "handled", use: "Tool activity ended as failed with its error" },
  "session.retry.scheduled": {
    status: "observed",
    reason: "No contract event for a provider retry and its scheduled time",
  },
  "session.usage.updated": {
    status: "ignored",
    reason: "Session totals; step usage comes from session.step.ended and totals from the session",
  },
  "session.status": { status: "ignored", reason: "Repeats the execution and retry events" },
  "session.idle": { status: "ignored", reason: "Repeats the execution end events" },
  "session.compaction.started": {
    status: "handled",
    use: "Marks a requested compaction as running",
  },
  "session.compaction.delta": {
    status: "ignored",
    reason: "Summary streaming; the full summary arrives on session.compaction.ended",
  },
  "session.compaction.ended": {
    status: "handled",
    use: "Completes a requested compaction with its summary",
  },
  "session.compaction.failed": {
    status: "observed",
    reason: "A requested compaction is settled as unknown when the stream reports its end",
  },
  "session.revert.staged": {
    status: "observed",
    reason: "Rewind reads the staged revert from its own reply",
  },
  "session.revert.cleared": { status: "observed", reason: "Rewind confirms from history" },
  "session.revert.committed": { status: "observed", reason: "Rewind confirms from history" },
  "session.forked": { status: "observed", reason: "Fork reads the new session from its own reply" },
  "session.shell.started": {
    status: "observed",
    reason: "User shell commands are not sent by this adapter",
  },
  "session.shell.ended": {
    status: "observed",
    reason: "User shell commands are not sent by this adapter",
  },
  "session.synthetic": {
    status: "observed",
    reason: "No contract item for a synthetic model message",
  },
  "session.skill.activated": {
    status: "observed",
    reason: "No contract event for skill activation",
  },
  "session.model.selected": {
    status: "observed",
    reason: "Model changes are confirmed by reading the session",
  },
  "session.agent.selected": {
    status: "observed",
    reason: "Agents are not selected by this adapter",
  },
  "session.permissions": {
    status: "observed",
    reason: "Permission changes are confirmed by the PATCH reply",
  },
  "session.instructions.updated": lifecycle,
  "session.renamed": lifecycle,
  "session.metadata.updated": lifecycle,
  "session.created": lifecycle,
  "session.deleted": lifecycle,
  "session.archived": lifecycle,
  "session.unarchived": lifecycle,
  "session.moved": lifecycle,
  "session.viewed": lifecycle,
  "permission.asked": { status: "handled", use: "Opens an approval request" },
  "permission.replied": { status: "handled", use: "Closes the approval request" },
  "form.created": {
    status: "partial",
    use: "Opens a question request from string fields with options",
    dropped: "Forms with number, boolean, multiselect or external fields are not offered",
  },
  "form.replied": { status: "handled", use: "Closes the question request" },
  "form.cancelled": { status: "handled", use: "Closes the question request" },
  "agent.updated": global,
  "artifact.updated": global,
  "command.updated": global,
  "config.updated": global,
  "credential.switched": global,
  "credential.updated": global,
  "experimental.job.updated": global,
  "experimental.mcp.event": global,
  "experimental.push.updated": global,
  "experimental.space.deleted": global,
  "experimental.space.resync": global,
  "experimental.space.updated": global,
  "filesystem.changed": global,
  "installation.update-available": global,
  "installation.updated": global,
  "integration.updated": global,
  "location.shutdown": global,
  "mcp.resources.changed": global,
  "mcp.status.changed": global,
  "model.updated": global,
  "models-dev.refreshed": global,
  "persistent-pty.added": global,
  "persistent-pty.removed": global,
  "persistent-pty.updated": global,
  "plugin.updated": global,
  "project.updated": global,
  "provider.updated": global,
  "pty.created": global,
  "pty.deleted": global,
  "pty.exited": global,
  "pty.updated": global,
  "reference.updated": global,
  "shell.created": global,
  "shell.deleted": global,
  "shell.exited": global,
  "skill.updated": global,
  "tui.command.execute": global,
  "tui.prompt.append": global,
  "tui.session.select": global,
  "tui.toast.show": global,
  "vcs.branch.updated": global,
  "websearch.updated": global,
  "worktree.resolved": global,
  "worktree.updated": global,
};
export const openCodeEventPrefixes: Readonly<Record<string, OpenCodeKindStatus>> = {
  "rpc.": global,
};

const usageLimit = "Ends the round as a usage limit, with a reset time when OpenCode gives one";
export const openCodeErrorTypes: Readonly<Record<string, OpenCodeKindStatus>> = {
  "provider.auth": { status: "handled", use: "Authentication failure" },
  "provider.quota": { status: "handled", use: usageLimit },
  "provider.free-limit": { status: "handled", use: usageLimit },
  "provider.go-limit": { status: "handled", use: usageLimit },
  "provider.budget-limit": { status: "handled", use: usageLimit },
  "provider.model-budget-limit": { status: "handled", use: usageLimit },
  "provider.chatgpt-limit": { status: "handled", use: usageLimit },
  "provider.chatgpt-workspace-limit": { status: "handled", use: usageLimit },
  "provider.rate-limit": {
    status: "partial",
    use: "A usage limit with its retry time when OpenCode gives one",
    dropped: "Without a retry time it is a rejected operation; the contract has no rate-limit kind",
  },
  "provider.transport": { status: "handled", use: "Transport failure" },
  "provider.timeout": { status: "handled", use: "Transport failure" },
  "provider.invalid-output": { status: "handled", use: "Protocol failure" },
  "provider.content-filter": { status: "handled", use: "Rejected operation" },
  "provider.invalid-request": { status: "handled", use: "Rejected operation" },
  "provider.unsupported-operation": { status: "handled", use: "Rejected operation" },
  "provider.no-route": { status: "handled", use: "Rejected operation" },
  "permission.rejected": { status: "handled", use: "Rejected operation" },
  "provider.internal": { status: "handled", use: "Unknown failure with OpenCode's message" },
  "provider.unknown": { status: "handled", use: "Unknown failure with OpenCode's message" },
  "tool.execution": { status: "handled", use: "Unknown failure with OpenCode's message" },
};

export function openCodeEventStatus(type: string): OpenCodeKindStatus | null {
  const known = openCodeEventInventory[type];
  if (known) return known;
  const prefix = Object.keys(openCodeEventPrefixes).find((p) => type.startsWith(p));
  return prefix ? (openCodeEventPrefixes[prefix] ?? null) : null;
}

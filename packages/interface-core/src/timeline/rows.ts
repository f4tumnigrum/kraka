import type { ExecutorChoice, ModelChoice } from "../composer";
import type { Assurance, DeviceTier } from "../environment";

export interface EntryAddr {
  readonly log_id: string;
  readonly seq: number;
}

export interface ContentRef {
  readonly via: EntryAddr;
  readonly pointer: string;
  readonly blob?: string;
  readonly bytes?: number;
  readonly media?: string;
}

export interface TextView {
  readonly text: string;
  readonly bytes: number;
  readonly parts?: number;
  readonly full?: ContentRef;
}

export interface BlockCover {
  readonly block_id: string;
  readonly upto: number;
  readonly last: boolean;
}

export type Origin = "user" | "kernel" | "observed" | "control";
export type NoticeLevel = "info" | "warn" | "error";
export type Initiator = "user" | "system" | "executor" | "agent";
export type ToolStatus = "ok" | "error" | "denied" | "interrupted" | "timeout" | "cancelled";
export type TurnState = "queued" | "running" | "stopping" | "ended";
export type TurnOutcome = "completed" | "interrupted" | "failed" | "withdrawn";
export type TurnMode = "normal" | "plan";
export type WaitState = "pending" | "ended";
export type WaitEnd = "resolved" | "voided" | "expired" | "cancelled";
export type Decision = "allow" | "deny";
export type ContentItemState = "streaming" | "done" | "partial" | "malformed" | "incomplete";
export type ToolItemState =
  | "composing"
  | "incomplete"
  | "partial"
  | "malformed"
  | "called"
  | "awaiting_approval"
  | "running"
  | "ended";
export type AuthorizationBasis = "sandbox" | "policy" | "grant" | "approval" | "executor_self";

export const turnSubstates = [
  "waiting_model",
  "streaming",
  "running_tool",
  "waiting_approval",
  "waiting_question",
  "waiting_checkpoint",
  "compacting",
  "idle_agent",
] as const;
export type TurnSubstate = (typeof turnSubstates)[number];

export const interruptReasons = [
  "user",
  "daemon_restart",
  "upgrade",
  "sleep",
  "executor_exit",
  "handoff",
  "limit",
  "shutdown",
  "parent",
] as const;
export type InterruptReason = (typeof interruptReasons)[number];

export interface Fallback {
  readonly label: string;
  readonly text: string;
  readonly level: NoticeLevel;
}

export interface Anomaly {
  readonly seq: number;
  readonly rule: string;
  readonly post: boolean;
}

export interface ErrorObject {
  readonly code?: string | number;
  readonly name: string;
  readonly message?: unknown;
  readonly data?: Readonly<Record<string, unknown>>;
  readonly retryable?: boolean;
}

export interface TurnCauseRef {
  readonly kind: string;
  readonly ref_seq?: number;
  readonly entry?: EntryAddr;
}

export interface Usage {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cache_read_tokens?: number;
  readonly cache_write_tokens?: number;
  readonly reasoning_tokens?: number;
  readonly cost_microusd?: number;
  readonly tool_calls?: number;
  readonly basis?: "exact" | "reported" | "estimated";
}

export interface Availability {
  readonly ok: boolean;
  readonly why?: string;
}

export interface ItemBase {
  readonly turn_seq?: number;
  readonly src: EntryAddr;
  readonly origin: Origin;
  readonly binding_seq?: number;
  readonly ts_ms: number;
  readonly scope?: { readonly subagent?: string };
  readonly inherited?: boolean;
  readonly late?: boolean;
  readonly redacted?: boolean;
  readonly unreadable?: boolean;
  readonly anomalies?: readonly Anomaly[];
  readonly anomalies_more?: boolean;
  readonly fallback: Fallback;
}

export interface ItemAttempt {
  readonly step_seq: number;
  readonly attempt_seq: number;
  readonly index: number;
}

export interface ContentState {
  readonly state: ContentItemState;
  readonly attempt?: ItemAttempt;
  readonly superseded?: boolean;
  readonly native_id?: string;
}

export type InputViewKind = "text" | "file_ref" | "image" | "attachment" | "command";

export interface InputView {
  readonly type: InputViewKind;
  readonly text?: TextView;
  readonly path?: string;
  readonly name?: string;
  readonly args?: string;
  readonly ref?: ContentRef;
}

export interface UserInputItem extends ItemBase {
  readonly kind: "user_input";
  readonly initiator: Initiator;
  readonly cause?: TurnCauseRef;
  readonly parts: readonly InputView[];
}

export interface Citation {
  readonly url: string;
  readonly title?: string;
  readonly cited_text?: string;
}

export interface AssistantTextItem extends ItemBase, ContentState {
  readonly kind: "assistant_text";
  readonly text: TextView;
  readonly refusal?: boolean;
  readonly citations?: readonly Citation[];
  readonly citations_more?: boolean;
}

export type ReasoningForm = "full" | "summary" | "none" | "unknown";

export interface ReasoningItem extends ItemBase, ContentState {
  readonly kind: "reasoning";
  readonly text: TextView;
  readonly form: ReasoningForm;
  readonly opaque_bytes?: number;
}

export interface Display {
  readonly kind: string;
  readonly title?: string;
  readonly command?: string;
  readonly cwd?: string;
  readonly paths?: readonly string[];
}

export interface ToolStart {
  readonly seq: number;
  readonly ts_ms: number;
  readonly authz: { readonly by: AuthorizationBasis; readonly ref?: EntryAddr };
  readonly exec?: {
    readonly assurance: Assurance;
    readonly cwd?: string;
    readonly unit_id?: string;
  };
  readonly deadline_ms?: number;
}

export interface FileEffect {
  readonly path: string;
  readonly change?: string;
}

export interface ResultPart {
  readonly kind: "text" | "image" | "blob";
  readonly text?: TextView;
  readonly reference?: ContentRef;
}

export interface ToolResultView {
  readonly seq: number;
  readonly ts_ms: number;
  readonly by: Origin;
  readonly status: ToolStatus;
  readonly content?: readonly ResultPart[];
  readonly output?: {
    readonly reference: ContentRef;
    readonly truncated: boolean;
    readonly total_bytes?: number;
  };
  readonly exit_code?: number;
  readonly signal?: string;
  readonly duration_ms?: number;
  readonly files?: readonly FileEffect[];
  readonly files_count?: number;
  readonly files_more?: boolean;
  readonly error?: ErrorObject;
  readonly interrupted_by?: InterruptReason;
}

export interface NestedCounts {
  readonly total: number;
  readonly awaiting_approval: number;
  readonly running: number;
  readonly ended: number;
}

export interface ToolItem extends ItemBase {
  readonly kind: "tool";
  readonly state: ToolItemState;
  readonly call_seq?: number;
  readonly call_id?: string;
  readonly name?: string;
  readonly attempt?: ItemAttempt;
  readonly superseded?: boolean;
  readonly input?: Readonly<Record<string, unknown>>;
  readonly input_head?: Readonly<Record<string, unknown>>;
  readonly input_cut?: readonly string[];
  readonly input_ref?: ContentRef;
  readonly input_text?: TextView;
  readonly input_invalid?: boolean;
  readonly classes?: readonly string[];
  readonly display?: Display;
  readonly background?: boolean;
  readonly waits?: {
    readonly approvals?: readonly number[];
    readonly questions?: readonly number[];
  };
  readonly started?: ToolStart;
  readonly unapproved?: boolean;
  readonly assurance?: { readonly level: Assurance; readonly basis: "exec" | "derived" };
  readonly live?: { readonly block_id: string };
  readonly result?: ToolResultView;
  readonly job_seq?: number;
  readonly spawn_seq?: number;
  readonly parent_seq?: number;
  readonly ordinal?: number;
  readonly stands_for?: string;
  readonly resume_of?: number;
  readonly target_conv_id?: string;
  readonly nested?: NestedCounts;
}

export interface HostedToolItem extends ItemBase, ContentState {
  readonly kind: "hosted_tool";
  readonly part: "call" | "result";
  readonly call_id: string;
  readonly name?: string;
  readonly arguments?: TextView;
  readonly status?: "ok" | "error";
  readonly text?: TextView;
  readonly sources?: readonly { readonly url: string; readonly title?: string }[];
}

export interface OpaqueItem extends ItemBase, ContentState {
  readonly kind: "opaque";
  readonly native_kind?: string;
  readonly opaque_bytes?: number;
}

export type InterjectState = "admitted" | "delivered" | "seen" | "void" | "converted";

export interface InterjectionItem extends ItemBase {
  readonly kind: "interjection";
  readonly interject_seq: number;
  readonly target_turn_seq: number;
  readonly parts: readonly InputView[];
  readonly state: InterjectState;
  readonly new_turn_seq?: number;
  readonly void_reason?: string;
  readonly device_tier?: DeviceTier;
}

export interface NoticeItem extends ItemBase {
  readonly kind: "notice";
  readonly level: NoticeLevel;
  readonly code?: string;
  readonly data?: Readonly<Record<string, unknown>>;
  readonly text?: TextView;
  readonly state?: ContentItemState;
}

export interface CompactionItem extends ItemBase {
  readonly kind: "compaction";
  readonly trigger?: string;
  readonly through_seq: number;
  readonly summary?: TextView;
  readonly tokens_before?: number;
  readonly tokens_after?: number;
}

export type HandoffState = "committed" | "delivered" | "failed" | "cancelled";

export interface HandoffItem extends ItemBase {
  readonly kind: "handoff";
  readonly handoff_seq: number;
  readonly to: ExecutorChoice;
  readonly tier: "small" | "medium" | "large";
  readonly mode: "full" | "delta";
  readonly package?: TextView;
  readonly state: HandoffState;
  readonly error?: ErrorObject;
}

export interface ParkedCall {
  readonly call_seq: number;
  readonly item: string;
  readonly started: boolean;
}

export interface ParkingItem extends ItemBase {
  readonly kind: "parking";
  readonly outcome: "interrupted" | "failed";
  readonly reason?: InterruptReason;
  readonly error?: ErrorObject;
  readonly stop_evidence: "confirmed" | "process_gone" | "killed" | "unconfirmed_timeout";
  readonly calls?: readonly ParkedCall[];
  readonly queue_held?: boolean;
}

export interface RewindItem extends ItemBase {
  readonly kind: "rewind";
  readonly to_turn_seq: number;
  readonly cut_seq: number;
  readonly turns: number;
}

export interface ContextNoteItem extends ItemBase {
  readonly kind: "context_note";
  readonly label: string;
  readonly role?: string;
  readonly bytes?: number;
  readonly content?: TextView;
}

export interface HookItem extends ItemBase {
  readonly kind: "hook";
  readonly event: string;
  readonly hook_id: string;
  readonly call_seq?: number;
  readonly exit_code?: number;
  readonly timed_out?: boolean;
  readonly duration_ms: number;
  readonly effect: string;
}

export interface PlanEntry {
  readonly text: string;
  readonly status: string;
}

export interface PlanItem extends ItemBase, ContentState {
  readonly kind: "plan";
  readonly text?: TextView;
  readonly entries: readonly PlanEntry[];
  readonly entries_more?: boolean;
}

export interface EventItem extends ItemBase {
  readonly kind: "event";
  readonly event: string;
  readonly data: Readonly<Record<string, unknown>>;
}

export interface ContinuationItem {
  readonly kind: "cont";
  readonly of: string;
  readonly n: number;
  readonly text: string;
}

export interface UnknownItem extends ItemBase {
  readonly kind: "unknown";
  readonly written: string;
}

export type ItemData =
  | UserInputItem
  | AssistantTextItem
  | ReasoningItem
  | ToolItem
  | HostedToolItem
  | OpaqueItem
  | InterjectionItem
  | NoticeItem
  | CompactionItem
  | HandoffItem
  | ParkingItem
  | RewindItem
  | ContextNoteItem
  | HookItem
  | PlanItem
  | EventItem
  | ContinuationItem
  | UnknownItem;

export type ItemKind = ItemData["kind"];

export const itemKinds: readonly ItemKind[] = [
  "user_input",
  "assistant_text",
  "reasoning",
  "tool",
  "hosted_tool",
  "opaque",
  "interjection",
  "notice",
  "compaction",
  "handoff",
  "parking",
  "rewind",
  "context_note",
  "hook",
  "plan",
  "event",
  "cont",
  "unknown",
];

export interface TurnData {
  readonly turn_seq: number;
  readonly state: TurnState;
  readonly terminal?: boolean;
  readonly initiator: Initiator;
  readonly cause?: TurnCauseRef;
  readonly mode: TurnMode;
  readonly effort?: string;
  readonly model?: ModelChoice;
  readonly native_model?: string;
  readonly device_tier?: DeviceTier;
  readonly admitted_ts_ms: number;
  readonly started_ts_ms?: number;
  readonly substate?: TurnSubstate;
  readonly waiting_on?: {
    readonly approval_seq?: number;
    readonly question_seq?: number;
    readonly call_seq?: number;
    readonly checkpoint_of?: number;
  };
  readonly step?: {
    readonly step_seq: number;
    readonly index: number;
    readonly purpose: string;
    readonly attempt_seq?: number;
  };
  readonly interrupt?: { readonly seq: number; readonly reason: string; readonly ts_ms: number };
  readonly outcome?: TurnOutcome;
  readonly reason?: InterruptReason;
  readonly error?: ErrorObject;
  readonly ended_ts_ms?: number;
  readonly usage?: Usage;
  readonly can_rollback?: Availability;
  readonly can_diff?: Availability;
  readonly rewound_by?: number;
  readonly continued_by?: number;
  readonly inherited?: boolean;
}

export interface ApprovalData {
  readonly approval_seq: number;
  readonly turn_seq: number;
  readonly origin: Origin;
  readonly requested_ts_ms: number;
  readonly call_seq?: number;
  readonly item?: string;
  readonly parent_seq?: number;
  readonly summary: {
    readonly title: string;
    readonly command?: string;
    readonly cwd?: string;
    readonly paths?: readonly string[];
    readonly hosts?: readonly string[];
    readonly reason?: string;
  };
  readonly max_scope?: string;
  readonly risk: "normal" | "high";
  readonly assurance: Assurance;
  readonly in_bounds?: boolean;
  readonly deny_ends_turn?: boolean;
  readonly state: WaitState;
  readonly resolved?: {
    readonly seq: number;
    readonly ts_ms: number;
    readonly end: WaitEnd;
    readonly decision?: Decision;
    readonly scope?: string;
    readonly note?: string;
    readonly void_reason?: string;
  };
  readonly inherited?: boolean;
  readonly late?: boolean;
  readonly redacted?: boolean;
}

export interface QuestionOption {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
}

export interface QuestionItem {
  readonly id: string;
  readonly header?: string;
  readonly text: string;
  readonly options?: readonly QuestionOption[];
  readonly multi?: boolean;
  readonly free_text?: boolean;
}

export interface QuestionAnswer {
  readonly selected?: readonly string[];
  readonly text?: string;
}

export interface QuestionData {
  readonly question_seq: number;
  readonly turn_seq: number;
  readonly origin: Origin;
  readonly asked_ts_ms: number;
  readonly call_seq?: number;
  readonly item?: string;
  readonly questions: readonly QuestionItem[];
  readonly questions_cut?: boolean;
  readonly state: WaitState;
  readonly answered?: {
    readonly seq: number;
    readonly ts_ms: number;
    readonly end: WaitEnd;
    readonly answers?: Readonly<Record<string, QuestionAnswer>>;
    readonly void_reason?: string;
  };
  readonly inherited?: boolean;
  readonly late?: boolean;
  readonly redacted?: boolean;
}

export interface SubagentData {
  readonly ask_seq: number;
  readonly spawn_seq: number;
  readonly turn_seq?: number;
  readonly call_seq?: number;
  readonly item?: string;
  readonly child_conv_id: string;
  readonly name: string;
  readonly to: { readonly executor: string; readonly model?: string; readonly acp_agent?: string };
  readonly state: "open" | "replied";
  readonly asked_ts_ms: number;
  readonly preview: TextView;
  readonly reply?: {
    readonly seq: number;
    readonly ts_ms: number;
    readonly status: "completed" | "failed" | "interrupted" | "not_started";
    readonly text?: TextView;
  };
  readonly redacted?: boolean;
}

interface Shell<Type extends string, Data> {
  readonly type: Type;
  readonly key: string;
  readonly rev: number;
  readonly ord?: number;
  readonly pin?: boolean;
  readonly blocks?: readonly BlockCover[];
  readonly data: Data;
}

export type ItemRow = Shell<"item", ItemData>;
export type TurnRow = Shell<"turn", TurnData>;
export type ApprovalRow = Shell<"approval", ApprovalData>;
export type QuestionRow = Shell<"question", QuestionData>;
export type SubagentRow = Shell<"subagent", SubagentData>;

export type TimelineRow = ItemRow | TurnRow | ApprovalRow | QuestionRow | SubagentRow;
export type TimelineRowType = TimelineRow["type"];

export interface WireRow {
  readonly type: string;
  readonly key: string;
  readonly rev: number;
  readonly deleted?: boolean;
  readonly ord?: number;
  readonly pin?: boolean;
  readonly blocks?: readonly BlockCover[];
  readonly data?: unknown;
}

const drawn: readonly string[] = ["item", "turn", "approval", "question", "subagent"];

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function timelineRow(row: WireRow): TimelineRow | null {
  if (row.deleted === true || !drawn.includes(row.type) || !isRecord(row.data)) {
    return null;
  }
  if (row.type === "item") {
    const kind = row.data["kind"];
    if (typeof kind !== "string") {
      return null;
    }
    if (!itemKinds.includes(kind as ItemKind) || kind === "unknown") {
      const data = {
        ...(row.data as unknown as ItemBase),
        kind: "unknown",
        written: kind,
      } satisfies UnknownItem;
      return { ...row, type: "item", data };
    }
  }
  return row as TimelineRow;
}

export type FrameKind =
  | "text_delta"
  | "reasoning_delta"
  | "tool_input_delta"
  | "output_delta"
  | "progress";

export interface Progress {
  readonly code: string;
  readonly [field: string]: unknown;
}

export interface Frame {
  readonly turn_seq: number;
  readonly block_id: string;
  readonly kind: string;
  readonly offset: number;
  readonly end: number;
  readonly data?: { readonly text: string } | { readonly b64: string } | Progress;
  readonly abandon?: boolean;
}

export type TimelineEvent =
  | { readonly kind: "reset"; readonly rows: readonly WireRow[]; readonly older: boolean }
  | { readonly kind: "rows"; readonly rows: readonly WireRow[] }
  | { readonly kind: "page"; readonly rows: readonly WireRow[]; readonly older: boolean }
  | { readonly kind: "frame"; readonly frame: Frame }
  | { readonly kind: "live"; readonly blocks: readonly string[] };

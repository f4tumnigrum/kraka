import type { PermissionMode, ThreadFacts } from "../work/work";

export const toolKinds = [
  "edit",
  "command",
  "read",
  "search",
  "fetch",
  "webSearch",
  "agent",
  "plan",
  "other",
] as const;

export type ToolKind = (typeof toolKinds)[number];

export interface ThreadAttachment {
  readonly id: string;
  readonly kind: "text" | "image" | "file";
  readonly name: string | null;
  readonly bytes: number | null;
  readonly url: string | null;
}

export interface ThreadMention {
  readonly kind: "file" | "thread";
  readonly label: string;
  readonly target: string;
  readonly available: boolean;
}

export interface ThreadMessage {
  readonly id: string;
  readonly roundId: string | null;
  readonly author: "person" | "executor";
  readonly text: string;
  readonly at: number | null;
  readonly order: number;
  readonly streaming: boolean;
  readonly attachments: readonly ThreadAttachment[];
  readonly mentions: readonly ThreadMention[];
  readonly child: string | null;
}

export type RoundState =
  | "queued"
  | "held"
  | "sending"
  | "working"
  | "stopping"
  | "finished"
  | "failed"
  | "stopped"
  | "interrupted"
  | "lost"
  | "superseded"
  | "undelivered"
  | "uncertain";

export interface RoundSteer {
  readonly messageId: string;
  readonly read: boolean;
}

export interface RoundChanges {
  readonly captureId: string;
  readonly files: number | null;
  readonly added: number | null;
  readonly removed: number | null;
}

export interface RoundUsage {
  readonly model: string | null;
  readonly tokens: number | null;
}

export interface ThreadRound {
  readonly id: string;
  readonly attemptId: string;
  readonly messageId: string;
  readonly order: number;
  readonly place: number;
  readonly state: RoundState;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly failure: string | null;
  readonly limit: { readonly resetAt: number | null } | null;
  readonly unresponsive: boolean;
  readonly rolledBack: boolean;
  readonly fresh: boolean;
  readonly steers: readonly RoundSteer[];
  readonly changes: RoundChanges | null;
  readonly usage: RoundUsage | null;
}

export type ToolStatus = "running" | "completed" | "failed" | "unknown";

export type ToolFacts =
  | {
      readonly kind: "command";
      readonly cwd: string | null;
      readonly background: boolean;
      readonly durationMs: number | null;
    }
  | { readonly kind: "edit"; readonly added: number | null; readonly removed: number | null }
  | {
      readonly kind: "read";
      readonly path: string | null;
      readonly first: number | null;
      readonly count: number | null;
    }
  | {
      readonly kind: "search";
      readonly pattern: string | null;
      readonly scope: string | null;
      readonly matches: number | null;
    }
  | { readonly kind: "webSearch"; readonly query: string | null; readonly sources: number | null }
  | { readonly kind: "fetch"; readonly url: string | null; readonly status: number | null }
  | { readonly kind: "agent"; readonly threadId: string | null; readonly taskId: string | null };

export interface WebSource {
  readonly url: string;
  readonly title: string | null;
  readonly host: string;
}

export interface ThreadTool {
  readonly type: "tool";
  readonly id: string;
  readonly roundId: string | null;
  readonly order: number;
  readonly at: number;
  readonly endedAt: number | null;
  readonly name: string | null;
  readonly kind: ToolKind;
  readonly subject: string | null;
  readonly input: string | null;
  readonly output: string | null;
  readonly status: ToolStatus;
  readonly exitCode: number | null;
  readonly files: number;
  readonly facts: ToolFacts | null;
  readonly parentId: string | null;
}

export interface ThreadThought {
  readonly type: "thought";
  readonly id: string;
  readonly roundId: string | null;
  readonly order: number;
  readonly at: number;
  readonly text: string;
  readonly streaming: boolean;
  readonly truncated: boolean;
}

export type PlanStepState = "pending" | "active" | "complete";

export interface PlanStep {
  readonly id: string;
  readonly text: string;
  readonly state: PlanStepState;
}

export interface ThreadPlan {
  readonly type: "plan";
  readonly id: string;
  readonly roundId: string | null;
  readonly order: number;
  readonly at: number;
  readonly steps: readonly PlanStep[];
}

export interface ThreadNote {
  readonly type: "note";
  readonly id: string;
  readonly roundId: string | null;
  readonly order: number;
  readonly at: number;
  readonly text: string;
}

export type ThreadItem = ThreadTool | ThreadThought | ThreadPlan | ThreadNote;

export type ApprovalScope = "once" | "session" | "project" | "persistent";

export interface ApprovalChoice {
  readonly key: string;
  readonly scope: ApprovalScope | "unknown";
}

export interface ApprovalBody {
  readonly kind: "approval";
  readonly tool: "command" | "file" | "other";
  readonly title: string | null;
  readonly command: string | null;
  readonly cwd: string | null;
  readonly paths: readonly string[];
  readonly reason: string | null;
  readonly plan: string | null;
  readonly choices: readonly ApprovalChoice[];
}

export interface QuestionOption {
  readonly label: string;
  readonly description: string | null;
}

export interface Question {
  readonly key: string;
  readonly header: string | null;
  readonly text: string;
  readonly multiple: boolean;
  readonly options: readonly QuestionOption[];
}

export interface QuestionBody {
  readonly kind: "question";
  readonly questions: readonly Question[];
}

export interface SecretBody {
  readonly kind: "secret";
  readonly slot: string;
  readonly purpose: string | null;
}

export type RequestBody = ApprovalBody | QuestionBody | SecretBody;

export type RequestReply =
  | {
      readonly kind: "approval";
      readonly decision: "allow" | "deny";
      readonly scope: ApprovalScope;
    }
  | {
      readonly kind: "question";
      readonly answers: readonly { readonly key: string; readonly answer: string }[];
    }
  | { readonly kind: "secret" };

export interface ThreadRequest {
  readonly id: string;
  readonly threadId: string | null;
  readonly from: string | null;
  readonly via: string | null;
  readonly roundId: string;
  readonly order: number;
  readonly body: RequestBody;
  readonly state: "open" | "answered" | "expired";
  readonly reply: RequestReply | null;
}

export type ChildState = "queued" | "working" | "waiting" | "completed" | "failed" | "cancelled";

export interface ThreadChild {
  readonly id: string;
  readonly threadId: string;
  readonly roundId: string | null;
  readonly order: number;
  readonly title: string;
  readonly state: ChildState;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly result: string | null;
  readonly brief: string | null;
  readonly activity: ChildActivity;
  readonly executor: { readonly instanceId: string; readonly model: string | null } | null;
  readonly mode: PermissionMode | null;
  readonly isolated: boolean;
}

export type ChildActivity = "idle" | "working" | "waiting";

export interface ThreadOrigin {
  readonly parentId: string;
  readonly taskId: string | null;
  readonly roundId: string | null;
  readonly mode: PermissionMode | null;
}

export type ThreadMarkKind =
  | "compacting"
  | "compacted"
  | "compactFailed"
  | "cleared"
  | "switched"
  | "forked";

export interface ThreadMark {
  readonly id: string;
  readonly order: number;
  readonly kind: ThreadMarkKind;
  readonly detail: string | null;
}

export interface ContextUse {
  readonly usedTokens: number | null;
  readonly windowTokens: number | null;
  readonly estimated: boolean;
  readonly autoCompactAt: number | null;
}

export interface PendingSend {
  readonly id: string;
  readonly text: string;
  readonly attachments: number;
  readonly state: "queued" | "sending" | "accepted";
}

export interface ReturnedSend {
  readonly id: string;
  readonly text: string;
  readonly attachments: number;
}

export interface ThreadSnapshot {
  readonly ready: boolean;
  readonly older: boolean;
  readonly facts: ThreadFacts | null;
  readonly messages: readonly ThreadMessage[];
  readonly rounds: readonly ThreadRound[];
  readonly items: readonly ThreadItem[];
  readonly requests: readonly ThreadRequest[];
  readonly children: readonly ThreadChild[];
  readonly origin: ThreadOrigin | null;
  readonly marks: readonly ThreadMark[];
  readonly review: string | null;
  readonly context: ContextUse | null;
  readonly pending: readonly PendingSend[];
  readonly returned: readonly ReturnedSend[];
  readonly problem: string | null;
}

export const emptyThread: ThreadSnapshot = {
  ready: false,
  older: false,
  facts: null,
  messages: [],
  rounds: [],
  items: [],
  requests: [],
  children: [],
  origin: null,
  marks: [],
  review: null,
  context: null,
  pending: [],
  returned: [],
  problem: null,
};

export interface DiffFile {
  readonly path: string;
  readonly previousPath: string | null;
  readonly change: "added" | "modified" | "removed" | "renamed";
  readonly added: number;
  readonly removed: number;
  readonly patch: string;
}

export interface ToolDetail {
  readonly input: string | null;
  readonly output: string | null;
  readonly truncated: boolean;
  readonly exitCode: number | null;
  readonly changes: readonly DiffFile[];
  readonly streams: { readonly stdout: string; readonly stderr: string } | null;
  readonly sources: readonly WebSource[] | null;
}

const fileHead = /^diff --git a\/(.+?) b\/(.+)$/;

export function splitPatch(patch: string): ReadonlyMap<string, string> {
  const parts = new Map<string, string>();
  let path: string | null = null;
  let lines: string[] = [];
  const close = (): void => {
    if (path !== null) {
      parts.set(path, lines.join("\n"));
    }
  };
  for (const line of patch.split("\n")) {
    const head = fileHead.exec(line);
    if (head !== null) {
      close();
      path = head[2] ?? null;
      lines = [];
      continue;
    }
    lines.push(line);
  }
  close();
  return parts;
}

export function countPatch(patch: string): { readonly added: number; readonly removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of patch.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) {
      added += 1;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      removed += 1;
    }
  }
  return { added, removed };
}

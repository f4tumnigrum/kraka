import type { AttemptId, PermissionMode, RoundId, ThreadId } from "@kraka/protocol";

export type ModeEndpoint = {
  readonly roundId: RoundId;
  readonly attemptId: AttemptId;
  readonly effectiveAt: "now" | "nextTool";
  change(mode: PermissionMode): Promise<void>;
};

export type ActiveModes = Map<ThreadId, ModeEndpoint>;

export type ThreadModes = {
  readonly live: ActiveModes;
  changed(threadId: ThreadId): void;
};

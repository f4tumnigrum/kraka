import type {
  EnvironmentId,
  ThreadId,
  RoundId,
  ObjectVersion,
  InputContent,
} from "@kraka/protocol";
export type QueueEditDraft = {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  roundId: RoundId;
  baseVersion: ObjectVersion;
  content: InputContent;
} & ({ kind: "editing" } | { kind: "conflict"; currentVersion: ObjectVersion | null });

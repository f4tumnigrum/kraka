import * as v from "valibot";
import {
  ObjectVersionSchema,
  EnvironmentIdSchema,
  ExecutorInstanceIdSchema,
  ProjectIdSchema,
  ThreadIdSchema,
  QueuePositionSchema,
  SyncCursorSchema,
} from "./ids";
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const name = v.pipe(v.string(), v.minLength(1));

export const LIST_THREAD_VERSION_MINOR = 4;
export const LIST_BRANCH_EXECUTOR_MINOR = 6;
const order = {
  pinnedAt: v.nullable(count),
  pinPosition: v.nullable(QueuePositionSchema),
  manualPosition: v.nullable(QueuePositionSchema),
  snoozedUntil: v.nullable(count),
};
export const ThreadLifecycleSchema = v.strictObject({
  archivedAt: v.nullable(count),
  state: v.variant("kind", [
    v.strictObject({ kind: v.literal("active"), ...order }),
    v.strictObject({
      kind: v.literal("settled"),
      at: count,
      reason: v.picklist(["manual", "idle", "merged", "closed"]),
    }),
  ]),
});
export type ThreadLifecycle = v.InferOutput<typeof ThreadLifecycleSchema>;
export const ThreadChangeSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("pin"), position: v.nullable(QueuePositionSchema) }),
  v.strictObject({
    kind: v.picklist(["archive", "unarchive", "settle", "reopen", "unpin", "wake"]),
  }),
  v.strictObject({ kind: v.literal("snooze"), until: count }),
  v.strictObject({ kind: v.literal("order"), position: v.nullable(QueuePositionSchema) }),
]);
export const ThreadSummarySchema = v.strictObject({
  threadId: ThreadIdSchema,
  projectId: ProjectIdSchema,
  parentThreadId: v.nullable(ThreadIdSchema),
  version: ObjectVersionSchema,
  threadVersion: v.optional(
    v.pipe(
      ObjectVersionSchema,
      v.description(
        "The thread object's own version: the baseVersion of thread.changeLifecycle and thread.delete. Sent from protocol minor 4, in list window shape 3.",
      ),
    ),
  ),
  lineage: v.optional(
    v.pipe(
      v.picklist(["root", "child", "fork", "sideChat"]),
      v.description(
        "How the thread came to be: started directly, launched by its parent as a child, forked, or forked as a side chat. Sent from protocol minor 4, in list window shape 3.",
      ),
    ),
  ),
  branch: v.optional(
    v.pipe(
      v.nullable(name),
      v.description(
        "The branch of the managed worktree the thread works in, kept while that worktree is cleaned up and can be rebuilt. Null when the thread works in the project root or a temporary directory. Sent from protocol minor 6, in list window shape 4.",
      ),
    ),
  ),
  executor: v.optional(
    v.pipe(
      v.nullable(v.strictObject({ instanceId: ExecutorInstanceIdSchema, model: v.nullable(name) })),
      v.description(
        "The executor instance the thread runs on and the id of the model selected for it, as chosen at its start or by its latest session switch. The model is null when no model id is recorded. Null when the thread has never selected an executor. Sent from protocol minor 6, in list window shape 4.",
      ),
    ),
  ),
  title: v.string(),
  createdAt: count,
  lastActivityAt: count,
  lifecycle: ThreadLifecycleSchema,
  openTodos: count,
  activeRounds: count,
});
export const ListCountsSchema = v.strictObject({
  active: count,
  pinned: count,
  snoozed: count,
  settled: v.pipe(
    count,
    v.description(
      "Unarchived settled root threads, the rows the recent and earlier settled groups can hold. Settled child threads are not counted.",
    ),
  ),
  archived: count,
});
const cursor = v.strictObject({
  snapshot: SyncCursorSchema,
  settledAt: count,
  threadId: ThreadIdSchema,
});
export const EarlierSettledRequestSchema = v.strictObject({
  target: v.variant("kind", [
    v.strictObject({ kind: v.literal("environment"), environmentId: EnvironmentIdSchema }),
    v.strictObject({ kind: v.literal("project"), projectId: ProjectIdSchema }),
  ]),
  after: v.nullable(cursor),
});
export const EarlierSettledPageSchema = v.strictObject({
  through: SyncCursorSchema,
  threads: v.pipe(
    v.array(
      v.strictObject({
        ...ThreadSummarySchema.entries,
        lifecycle: v.strictObject({
          archivedAt: v.null(),
          state: ThreadLifecycleSchema.entries.state.options[1],
        }),
      }),
    ),
    v.maxLength(25),
  ),
  counts: ListCountsSchema,
  next: v.nullable(cursor),
});

export type ThreadChange = v.InferOutput<typeof ThreadChangeSchema>;
export type ThreadSummary = v.InferOutput<typeof ThreadSummarySchema>;

export type EarlierSettledPage = v.InferOutput<typeof EarlierSettledPageSchema>;
export type EarlierSettledRequest = v.InferOutput<typeof EarlierSettledRequestSchema>;

export const threadListSchemas = {
  ThreadLifecycle: ThreadLifecycleSchema,
  ThreadChange: ThreadChangeSchema,
  ThreadSummary: ThreadSummarySchema,
  ListCounts: ListCountsSchema,
  EarlierSettledRequest: EarlierSettledRequestSchema,
  EarlierSettledPage: EarlierSettledPageSchema,
} as const;

const shapeFields = [
  [3, ["threadVersion", "lineage"]],
  [4, ["branch", "executor"]],
] as const;

export function listShapeVersion(minor: number): 2 | 3 | 4 {
  return minor >= LIST_BRANCH_EXECUTOR_MINOR ? 4 : minor >= LIST_THREAD_VERSION_MINOR ? 3 : 2;
}

export function summaryForShape<T extends ThreadSummary>(summary: T, shapeVersion: number): T {
  const later = shapeFields.flatMap(([shape, fields]) => (shapeVersion < shape ? fields : []));
  if (later.every((field) => summary[field] === undefined)) return summary;
  const older = { ...summary };
  for (const field of later) delete older[field];
  return older;
}

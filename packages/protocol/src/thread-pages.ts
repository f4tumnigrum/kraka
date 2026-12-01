import * as v from "valibot";
import { ProjectIdSchema, SyncCursorSchema, SyncPositionSchema, ThreadIdSchema } from "./ids";
import { ThreadLineageSchema } from "./objects";
import { ThreadSummarySchema } from "./thread-list";

export const ThreadPageQuerySchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("recent"), projectId: v.nullable(ProjectIdSchema) }),
  v.strictObject({ kind: v.literal("settled"), projectId: v.nullable(ProjectIdSchema) }),
  v.strictObject({ kind: v.literal("archived"), projectId: v.nullable(ProjectIdSchema) }),
  v.strictObject({ kind: v.literal("related"), threadId: ThreadIdSchema }),
]);
export const ThreadPageRequestSchema = v.strictObject({
  query: ThreadPageQuerySchema,
  continuation: v.nullable(v.pipe(v.string(), v.minLength(1), v.maxLength(4096))),
});
export const ThreadPageRowSchema = v.strictObject({
  summary: ThreadSummarySchema,
  createdPosition: SyncPositionSchema,
  lineage: v.nullable(ThreadLineageSchema),
});
export const ThreadPageSchema = v.strictObject({
  verifiedAt: SyncCursorSchema,
  rows: v.array(ThreadPageRowSchema),
  next: v.nullable(v.pipe(v.string(), v.minLength(1), v.maxLength(4096))),
});

export type ThreadPageQuery = v.InferOutput<typeof ThreadPageQuerySchema>;
export type ThreadPageRequest = v.InferOutput<typeof ThreadPageRequestSchema>;
export type ThreadPageRow = v.InferOutput<typeof ThreadPageRowSchema>;
export type ThreadPage = v.InferOutput<typeof ThreadPageSchema>;

export const threadPageSchemas = {
  ThreadPageQuery: ThreadPageQuerySchema,
  ThreadPageRequest: ThreadPageRequestSchema,
  ThreadPageRow: ThreadPageRowSchema,
  ThreadPage: ThreadPageSchema,
} as const;

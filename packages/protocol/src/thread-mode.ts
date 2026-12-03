import * as v from "valibot";
import { PermissionModeSchema } from "./access";
import { ObjectVersionSchema, ThreadIdSchema } from "./ids";

export const THREAD_MODE_MINOR = 20;

export const ThreadModeRequestSchema = v.strictObject({
  threadId: ThreadIdSchema,
  mode: PermissionModeSchema,
  baseVersion: v.pipe(
    ObjectVersionSchema,
    v.description("The thread object's version the change is based on."),
  ),
});
export type ThreadModeRequest = v.InferOutput<typeof ThreadModeRequestSchema>;

export const ThreadModeEffectSchema = v.pipe(
  v.picklist(["now", "nextTool", "nextTurn"]),
  v.description(
    "When the running round takes the new mode: now, at its next tool call, or not at all, the next round starting in it.",
  ),
);

export const ThreadModeSetSchema = v.strictObject({
  kind: v.literal("threadModeSet"),
  threadId: ThreadIdSchema,
  mode: PermissionModeSchema,
  version: ObjectVersionSchema,
  effectiveAt: ThreadModeEffectSchema,
});
export type ThreadModeSet = v.InferOutput<typeof ThreadModeSetSchema>;

export const ModeLimitedSchema = v.pipe(
  v.strictObject({
    kind: v.literal("modeLimited"),
    threadId: ThreadIdSchema,
    requestedMode: PermissionModeSchema,
    allowedModes: v.array(PermissionModeSchema),
    limitedBy: v.picklist(["grant", "executor", "session", "delegation"]),
  }),
  v.description(
    "From protocol minor 20. The mode is above what the thread may run in: the requester's grant ceiling, the executor instance's ceiling, the modes its session policy supports, or the rules a delegated child thread was given, which no request changes.",
  ),
);
export type ModeLimited = v.InferOutput<typeof ModeLimitedSchema>;

export const threadModeSchemas = {
  ThreadModeRequest: ThreadModeRequestSchema,
  ThreadModeSet: ThreadModeSetSchema,
  ModeLimited: ModeLimitedSchema,
} as const;

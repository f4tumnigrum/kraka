import * as v from "valibot";
import { PermissionItemSchema } from "./access";
import { AttachmentTargetSchema, MAX_ATTACHMENT_BYTES } from "./attachments";
import {
  AttachmentIdSchema,
  EnvironmentIdSchema,
  ProjectIdSchema,
  SyncCursorSchema,
  ThreadIdSchema,
} from "./ids";
import { InputContentSchema } from "./input-content";
import { SecretTargetSchema } from "./private-secrets";
import { REQUEST_METHODS } from "./requests/request-methods";
import { CommandReceiptSchema } from "./requests/request-results";
import { EarlierSettledPageSchema } from "./thread-list";
import { ControlMessageSchema, RoundLiveFrameSchema } from "./wire/transport";
import { GitStatusSchema } from "./workspace";

export const DESKTOP_WORK_LIMITS = {
  messageBytes: 2_097_152,
  feeds: 128,
  pending: 64,
  watches: 32,
  uploads: 4,
  chunkBytes: 1_048_576,
  uploadBytes: MAX_ATTACHMENT_BYTES,
  secretLength: 65_536,
  pathDepth: 4,
  startDetailLength: 8_192,
} as const;

const reserved = new Set<string>([
  "subscription.openThread",
  "subscription.openList",
  "subscription.close",
  "subscription.pageSaved",
  "subscription.installed",
  "subscription.gap",
  "thread.markRead",
  "tool.readActivity",
  "attachment.upload",
  "todo.submitSecret",
  "input.send",
  "input.editQueued",
  "device.renewKey",
]);

const definitions = Object.values(REQUEST_METHODS);
const forwarded = definitions.filter((definition) => !reserved.has(definition.method));
const payloads = new Map<string, v.GenericSchema>(
  forwarded.map((definition) => [definition.method, definition.schema.entries.payload]),
);

const FeedHandleSchema = v.pipe(v.string(), v.regex(/^f[1-9][0-9]{0,11}$/));
const WatchHandleSchema = v.pipe(v.string(), v.regex(/^w[1-9][0-9]{0,11}$/));
const UploadHandleSchema = v.pipe(v.string(), v.regex(/^u[1-9][0-9]{0,11}$/));
const feed = { feed: FeedHandleSchema };
const bare = <K extends string>(kind: K) => v.strictObject({ kind: v.literal(kind) });

const DesktopWorkRequestSchema = v.variant("kind", [
  bare("attach"),
  bare("detach"),
  bare("retry"),
  v.strictObject({
    kind: v.literal("rpc"),
    method: v.picklist(forwarded.map((definition) => definition.method)),
    payload: v.unknown(),
  }),
  v.strictObject({ kind: v.literal("list.open"), projectId: v.nullable(ProjectIdSchema) }),
  v.strictObject({ kind: v.literal("thread.open"), threadId: ThreadIdSchema }),
  v.strictObject({ kind: v.literal("feed.close"), ...feed }),
  v.strictObject({ kind: v.literal("list.earlier"), ...feed }),
  v.strictObject({ kind: v.literal("thread.older"), ...feed }),
  v.strictObject({ kind: v.literal("thread.markRead"), ...feed }),
  v.strictObject({
    kind: v.literal("activity.read"),
    threadId: ThreadIdSchema,
    itemId: REQUEST_METHODS.readToolActivity.schema.entries.payload.entries.itemId,
  }),
  v.strictObject({
    kind: v.literal("input.send"),
    threadId: ThreadIdSchema,
    content: InputContentSchema,
  }),
  v.strictObject({
    kind: v.literal("input.recover"),
    threadId: ThreadIdSchema,
    revision: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
  }),
  v.strictObject({
    kind: v.literal("queue.edit"),
    edit: REQUEST_METHODS.editQueued.schema.entries.payload,
  }),
  v.strictObject({
    kind: v.literal("secret.submit"),
    target: SecretTargetSchema,
    secret: v.nullable(v.pipe(v.string(), v.maxLength(DESKTOP_WORK_LIMITS.secretLength))),
  }),
  v.strictObject({
    kind: v.literal("upload.begin"),
    attachmentId: AttachmentIdSchema,
    target: AttachmentTargetSchema,
    mediaType: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
    byteLength: v.pipe(
      v.number(),
      v.safeInteger(),
      v.minValue(0),
      v.maxValue(DESKTOP_WORK_LIMITS.uploadBytes),
    ),
  }),
  v.strictObject({
    kind: v.literal("upload.chunk"),
    upload: UploadHandleSchema,
    byteLength: v.pipe(
      v.number(),
      v.safeInteger(),
      v.minValue(1),
      v.maxValue(DESKTOP_WORK_LIMITS.chunkBytes),
    ),
  }),
  v.strictObject({ kind: v.literal("upload.finish"), upload: UploadHandleSchema }),
  v.strictObject({ kind: v.literal("upload.cancel"), upload: UploadHandleSchema }),
  v.strictObject({
    kind: v.literal("git.watch"),
    watch: REQUEST_METHODS.readGitStatus.schema.entries.payload,
  }),
  v.strictObject({ kind: v.literal("git.unwatch"), watch: WatchHandleSchema }),
]);

export type DesktopWorkRequest = v.InferOutput<typeof DesktopWorkRequestSchema>;

const DesktopWorkFailureSchema = v.picklist([
  "offline",
  "unpaired",
  "unsupported",
  "expired",
  "interrupted",
  "refused",
  "limit",
]);

export type DesktopWorkFailure = v.InferOutput<typeof DesktopWorkFailureSchema>;

export const DesktopWorkReplySchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("done"), value: v.unknown() }),
  v.strictObject({ kind: v.literal("failed"), failure: DesktopWorkFailureSchema }),
]);

export type DesktopWorkReply = v.InferOutput<typeof DesktopWorkReplySchema>;

const PathKeySchema = v.pipe(
  v.string(),
  v.maxLength(4096),
  v.regex(/^(?!__proto__$|constructor$|prototype$)/),
);
const PathSchema = v.pipe(
  v.array(PathKeySchema),
  v.minLength(1),
  v.maxLength(DESKTOP_WORK_LIMITS.pathDepth),
);
const resetReasons = [
  "cursorExpired",
  "rangeChanged",
  "authorizationChanged",
  "databaseGenerationChanged",
  "shapeChanged",
] as const;
const endedReasons = [
  "clientClosed",
  "authorizationRevoked",
  "backlogExceeded",
  "acknowledgementTimeout",
] as const;
const ScopeStateSchema = v.strictObject({
  phase: v.picklist(["opening", "current", "stale", "refused"]),
  permissions: v.array(PermissionItemSchema),
  problem: v.nullable(
    v.variant("kind", [
      v.strictObject({ kind: v.literal("reset"), reason: v.picklist(resetReasons) }),
      v.strictObject({ kind: v.literal("ended"), reason: v.picklist(endedReasons) }),
      v.strictObject({ kind: v.literal("refused"), receipt: CommandReceiptSchema }),
    ]),
  ),
});

export const DesktopWorkPushSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("state"),
    session: v.unknown(),
    environment: v.nullable(v.strictObject({ id: EnvironmentIdSchema })),
    local: v.boolean(),
    permissions: v.array(PermissionItemSchema),
    project: v.nullable(ProjectIdSchema),
    reconnecting: v.boolean(),
    start: v.nullable(
      v.variant("phase", [
        v.strictObject({ phase: v.literal("starting") }),
        v.strictObject({
          phase: v.literal("failed"),
          detail: v.pipe(v.string(), v.maxLength(DESKTOP_WORK_LIMITS.startDetailLength)),
        }),
      ]),
    ),
  }),
  v.strictObject({
    kind: v.literal("cache.reset"),
    revision: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
    cache: v.unknown(),
  }),
  v.strictObject({
    kind: v.literal("cache.delta"),
    revision: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
    changes: v.array(
      v.variant("op", [
        v.strictObject({ op: v.literal("set"), path: PathSchema, value: v.unknown() }),
        v.strictObject({ op: v.literal("unset"), path: PathSchema }),
      ]),
    ),
  }),
  v.strictObject({
    kind: v.literal("feed.scope"),
    ...feed,
    scope: ScopeStateSchema,
    installed: v.nullable(SyncCursorSchema),
    status: v.picklist(["empty", "cached", "syncing", "current", "gap"]),
  }),
  v.strictObject({
    kind: v.literal("feed.earlier"),
    ...feed,
    pages: v.array(EarlierSettledPageSchema),
  }),
  v.strictObject({
    kind: v.literal("feed.inputs"),
    ...feed,
    pending: v.array(v.unknown()),
    returned: v.array(
      v.strictObject({
        revision: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
        content: InputContentSchema,
      }),
    ),
  }),
  v.strictObject({ kind: v.literal("notice"), message: ControlMessageSchema }),
  v.strictObject({ kind: v.literal("live"), frame: RoundLiveFrameSchema }),
  v.strictObject({
    kind: v.literal("git.status"),
    watch: WatchHandleSchema,
    status: GitStatusSchema,
  }),
  v.strictObject({
    kind: v.literal("git.problem"),
    watch: WatchHandleSchema,
    receipt: CommandReceiptSchema,
  }),
]);

export type DesktopWorkPush = v.InferOutput<typeof DesktopWorkPushSchema>;

function within(message: unknown): boolean {
  try {
    const text = JSON.stringify(message);
    return text !== undefined && text.length <= DESKTOP_WORK_LIMITS.messageBytes;
  } catch {
    return false;
  }
}

export function parseDesktopWorkRequest(message: unknown): DesktopWorkRequest | null {
  if (!within(message)) return null;
  const parsed = v.safeParse(DesktopWorkRequestSchema, message);
  if (!parsed.success) return null;
  const request = parsed.output;
  if (request.kind !== "rpc") return request;
  const schema = payloads.get(request.method);
  if (schema === undefined) return null;
  const payload = v.safeParse(schema, request.payload);
  return payload.success ? { ...request, payload: payload.output } : null;
}

export const desktopWorkIpcSchemas = {
  DesktopWorkRequest: DesktopWorkRequestSchema,
  DesktopWorkReply: DesktopWorkReplySchema,
  DesktopWorkPush: DesktopWorkPushSchema,
} as const;

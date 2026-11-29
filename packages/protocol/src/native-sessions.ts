import * as v from "valibot";
import { PermissionModeSchema } from "./access";
import { AdapterFamilySchema, InstancePermissionSchema } from "./executor-capabilities";
import { ReadinessSchema } from "./executor-instance";
import { ChildModelSchema } from "./executor-tools";
import {
  ExecutorInstanceIdSchema,
  NativeSessionIdSchema,
  ObjectVersionSchema,
  ProjectIdSchema,
  ThreadIdSchema,
} from "./ids";
import { SessionBindingSchema } from "./session-transitions";

const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const time = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const text = v.pipe(v.string(), v.minLength(1));

/** One scan of a project reads at most this much native history. */
export const NATIVE_IMPORT_LIMITS = {
  sessionsPerScan: 100,
  bytesPerScan: 4 * 1024 ** 3,
  messagesPerSession: 200,
  /** One message must fit a single subscription page with room for its envelope. */
  bytesPerMessage: 48_000,
} as const;

/** The account stays opaque. The directory and history source name the physical locations that were read. */
export const NativeSessionSourceSchema = v.strictObject({
  projectId: ProjectIdSchema,
  instanceId: ExecutorInstanceIdSchema,
  account: text,
  directory: text,
  historySource: text,
  nativeSessionId: NativeSessionIdSchema,
});
export const NativeSessionRowSchema = v.strictObject({
  source: NativeSessionSourceSchema,
  family: AdapterFamilySchema,
  title: v.nullable(v.string()),
  createdAt: v.nullable(time),
  updatedAt: v.nullable(time),
  /** The thread that already holds this source, when it was imported before. */
  threadId: v.nullable(ThreadIdSchema),
});
export const NativeHistoryUnavailableSchema = v.picklist([
  "instanceDisabled",
  "instanceNotReady",
  "historyUnsupported",
  "resumeOnly",
  "accountUnverified",
  "discoveryFailed",
]);
export const NativeSessionListingSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("available"),
    sessions: v.array(NativeSessionRowSchema),
    /** Partial coverage means a bound, a malformed record or a repeated cursor ended the scan early. */
    coverage: v.picklist(["complete", "partial"]),
    skipped: count,
    next: v.nullable(v.pipe(v.string(), v.minLength(1), v.maxLength(8_192))),
  }),
  v.strictObject({
    kind: v.literal("unavailable"),
    reason: NativeHistoryUnavailableSchema,
    detail: v.nullable(v.string()),
  }),
]);
export const NativeSessionsListedSchema = v.strictObject({
  kind: v.literal("nativeSessionsListed"),
  projectId: ProjectIdSchema,
  directory: text,
  instanceId: ExecutorInstanceIdSchema,
  displayName: v.string(),
  family: AdapterFamilySchema,
  listing: NativeSessionListingSchema,
});
export const NativeContinuationSchema = v.strictObject({
  source: NativeSessionSourceSchema,
  target: v.strictObject({
    instanceId: ExecutorInstanceIdSchema,
    family: AdapterFamilySchema,
    account: v.nullable(v.string()),
    model: v.nullable(ChildModelSchema),
    readiness: ReadinessSchema,
    permission: InstancePermissionSchema,
  }),
  choice: v.variant("kind", [
    v.strictObject({
      kind: v.literal("nativeResume"),
      nativeSessionId: NativeSessionIdSchema,
    }),
    v.strictObject({
      kind: v.literal("unavailable"),
      reason: v.picklist([
        "targetDisabled",
        "targetNotReady",
        "modeOverCeiling",
        "resumeUnsupported",
        "identityChanged",
      ]),
    }),
  ]),
});
export const NativeSessionImportedSchema = v.strictObject({
  kind: v.literal("nativeSessionImported"),
  threadId: ThreadIdSchema,
  source: NativeSessionSourceSchema,
  family: AdapterFamilySchema,
  /** The mapping version advances each time an import adds messages. */
  version: ObjectVersionSchema,
  imported: count,
  skipped: count,
  history: v.strictObject({
    coverage: v.picklist(["complete", "partial"]),
    /** Visible messages left out by the per-session bound. */
    omitted: count,
  }),
  continuation: NativeContinuationSchema,
});
export const ListNativeSessionsPayloadSchema = v.strictObject({
  projectId: ProjectIdSchema,
  instanceId: ExecutorInstanceIdSchema,
  cursor: v.nullable(v.pipe(v.string(), v.minLength(1), v.maxLength(8_192))),
});
export const ImportNativeSessionPayloadSchema = v.strictObject({
  projectId: ProjectIdSchema,
  source: NativeSessionSourceSchema,
  expectedBinding: v.nullable(SessionBindingSchema),
  requestedMode: v.optional(PermissionModeSchema),
});
export const nativeSessionResults = [
  NativeSessionsListedSchema,
  NativeSessionImportedSchema,
] as const;
export type NativeSessionSource = v.InferOutput<typeof NativeSessionSourceSchema>;
export type NativeSessionRow = v.InferOutput<typeof NativeSessionRowSchema>;
export type NativeSessionListing = v.InferOutput<typeof NativeSessionListingSchema>;
export type NativeHistoryUnavailable = v.InferOutput<typeof NativeHistoryUnavailableSchema>;
export type NativeSessionsListed = v.InferOutput<typeof NativeSessionsListedSchema>;
export type NativeContinuation = v.InferOutput<typeof NativeContinuationSchema>;
export type NativeSessionImported = v.InferOutput<typeof NativeSessionImportedSchema>;
export const nativeSessionSchemas = {
  NativeSessionSource: NativeSessionSourceSchema,
  NativeSessionRow: NativeSessionRowSchema,
  NativeSessionListing: NativeSessionListingSchema,
  NativeSessionsListed: NativeSessionsListedSchema,
  NativeContinuation: NativeContinuationSchema,
  NativeSessionImported: NativeSessionImportedSchema,
};

import * as v from "valibot";
import {
  AccountQuotaSnapshotSchema,
  UsageHistoryQuerySchema,
  UsageHistorySchema,
} from "../account-usage";
import { ExecutorRefreshedSchema, RegistrationInputSchema } from "../executor-instance";
import { ExecutorInstanceIdSchema, ObjectVersionSchema, ProjectIdSchema } from "../ids";
import { InstanceLoginResultSchema, LoginTargetSchema, StartLoginSchema } from "../instance-login";
import {
  ImportNativeSessionPayloadSchema,
  ListNativeSessionsPayloadSchema,
  nativeSessionResults,
} from "../native-sessions";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

export const executorMethods = {
  readQuota: defineRequestMethod(
    "executor.readQuota",
    "thread.view",
    "environment",
    v.strictObject({ instanceId: ExecutorInstanceIdSchema, subscribe: v.optional(v.boolean()) }),
  ),
  refreshQuota: defineRequestMethod(
    "executor.refreshQuota",
    "thread.view",
    "environment",
    v.strictObject({ instanceId: ExecutorInstanceIdSchema }),
  ),
  readUsageHistory: defineRequestMethod(
    "usage.readHistory",
    "thread.view",
    "environment",
    UsageHistoryQuerySchema,
  ),
  startLogin: defineRequestMethod(
    "executor.startLogin",
    "settings.change",
    "environment",
    StartLoginSchema,
  ),
  readLogin: defineRequestMethod(
    "executor.readLogin",
    "settings.change",
    "environment",
    LoginTargetSchema,
  ),
  cancelLogin: defineRequestMethod(
    "executor.cancelLogin",
    "settings.change",
    "environment",
    LoginTargetSchema,
  ),
  configureExecutor: defineRequestMethod(
    "executor.configure",
    "settings.change",
    "environment",
    v.strictObject({
      expectedVersion: v.nullable(ObjectVersionSchema),
      registration: RegistrationInputSchema,
    }),
  ),
  refreshExecutor: defineRequestMethod(
    "executor.refresh",
    "thread.view",
    "project",
    v.strictObject({
      projectId: v.pipe(
        v.nullable(ProjectIdSchema),
        v.description(
          "From protocol minor 11 null refreshes the instance without a project: it probes in a private empty directory, needs thread.view on the environment and does not make the instance a project default.",
        ),
      ),
      instanceId: ExecutorInstanceIdSchema,
      force: v.optional(v.boolean()),
    }),
  ),
  listNativeSessions: defineRequestMethod(
    "executor.listNativeSessions",
    "thread.view",
    "project",
    ListNativeSessionsPayloadSchema,
  ),
  importNativeSession: defineRequestMethod(
    "executor.importNativeSession",
    "thread.send",
    "project",
    ImportNativeSessionPayloadSchema,
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const executorRequestResults = [
  v.strictObject({ kind: v.literal("accountQuota"), snapshot: AccountQuotaSnapshotSchema }),
  ...nativeSessionResults,
  UsageHistorySchema,
  ExecutorRefreshedSchema,
  InstanceLoginResultSchema,
  v.strictObject({
    kind: v.literal("executorConfigured"),
    instanceId: ExecutorInstanceIdSchema,
    version: ObjectVersionSchema,
  }),
] as const;

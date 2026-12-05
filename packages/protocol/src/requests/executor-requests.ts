import * as v from "valibot";
import {
  AccountQuotaSnapshotSchema,
  UsageHistoryQuerySchema,
  UsageHistorySchema,
} from "../account-usage";
import {
  AdapterFamilySchema,
  ExecutorInstanceSnapshotSchema,
  InstancePermissionSchema,
} from "../executor-capabilities";
import {
  ExecutorRefreshedSchema,
  ReadinessSchema,
  RegistrationInputSchema,
} from "../executor-instance";
import {
  ExecutorAddablePayloadSchema,
  ExecutorAddableSchema,
  ExecutorChangePayloadSchema,
  ExecutorForgetPayloadSchema,
  ExecutorForgottenSchema,
  ExecutorRecheckPayloadSchema,
  ExecutorRecheckSchema,
  ExecutorRegisteredSchema,
  ExecutorRegisterPayloadSchema,
  ExecutorSetEnabledPayloadSchema,
  ExecutorSetupSchema,
  RecentFoldersPayloadSchema,
  RecentFoldersSchema,
} from "../executor-setup";
import { ExecutorWarmedSchema, ExecutorWarmRequestSchema } from "../executor-warm";
import { ExecutorInstanceIdSchema, ObjectVersionSchema, ProjectIdSchema } from "../ids";
import { InstanceLoginResultSchema, LoginTargetSchema, StartLoginSchema } from "../instance-login";
import {
  ImportNativeSessionPayloadSchema,
  ListNativeSessionsPayloadSchema,
  nativeSessionResults,
} from "../native-sessions";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

const ExecutorListingSchema = v.pipe(
  v.strictObject({
    instanceId: ExecutorInstanceIdSchema,
    family: AdapterFamilySchema,
    displayName: v.pipe(v.string(), v.minLength(1)),
    enabled: v.boolean(),
    configurationVersion: ObjectVersionSchema,
    permission: InstancePermissionSchema,
    snapshot: v.pipe(
      v.nullable(ExecutorInstanceSnapshotSchema),
      v.description(
        "The capability snapshot of the latest probe of the current configuration, or null when the instance has not been probed since it was configured or the environment started.",
      ),
    ),
    readiness: v.pipe(
      v.nullable(ReadinessSchema),
      v.description(
        "The readiness the latest probe of the current configuration found, signed-in state included as authenticated, or null when there is none.",
      ),
    ),
    setup: v.optional(ExecutorSetupSchema),
  }),
  v.description("One configured executor instance as executor.list reports it."),
);

export type ExecutorListing = v.InferOutput<typeof ExecutorListingSchema>;

const ExecutorListSchema = v.pipe(
  v.strictObject({
    kind: v.literal("executorList"),
    executors: v.array(ExecutorListingSchema),
  }),
  v.description(
    "From protocol minor 12. Every executor instance configured in the environment whose credentials belong to the reader or to the reader's owner, ordered by instance id. Disabled instances are listed with enabled false.",
  ),
);

export const executorMethods = {
  readQuota: defineRequestMethod(
    "executor.readQuota",
    "thread.view",
    "environment",
    v.pipe(
      v.strictObject({ instanceId: ExecutorInstanceIdSchema, subscribe: v.optional(v.boolean()) }),
      v.description(
        "Needs thread.view on the environment, or thread.send on at least one project while the instance is enabled.",
      ),
    ),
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
    v.pipe(
      UsageHistoryQuerySchema,
      v.description(
        "With thread.view on the environment the history covers every thread, deleted and project-less ones included. Otherwise it covers the threads the reader may view and is rejected with missingPermission only when the reader may view no project.",
      ),
    ),
  ),
  listExecutors: defineRequestMethod(
    "executor.list",
    "thread.view",
    "environment",
    v.pipe(
      v.strictObject({}),
      v.description(
        "From protocol minor 12. Needs thread.view on the environment or on at least one project; a reader with neither is rejected with missingPermission.",
      ),
    ),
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
  recheckExecutors: defineRequestMethod(
    "executor.recheck",
    "thread.view",
    "environment",
    ExecutorRecheckPayloadSchema,
  ),
  registerExecutor: defineRequestMethod(
    "executor.register",
    "settings.change",
    "environment",
    ExecutorRegisterPayloadSchema,
  ),
  forgetExecutor: defineRequestMethod(
    "executor.forget",
    "settings.change",
    "environment",
    ExecutorForgetPayloadSchema,
  ),
  readRecentFolders: defineRequestMethod(
    "host.recentFolders",
    "thread.view",
    "environment",
    RecentFoldersPayloadSchema,
  ),
  setExecutorEnabled: defineRequestMethod(
    "executor.setEnabled",
    "settings.change",
    "environment",
    ExecutorSetEnabledPayloadSchema,
  ),
  changeExecutor: defineRequestMethod(
    "executor.change",
    "settings.change",
    "environment",
    ExecutorChangePayloadSchema,
  ),
  readAddableExecutors: defineRequestMethod(
    "executor.addable",
    "thread.view",
    "environment",
    ExecutorAddablePayloadSchema,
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
  warmExecutor: defineRequestMethod(
    "executor.warm",
    "thread.send",
    "project",
    v.pipe(
      ExecutorWarmRequestSchema,
      v.description(
        "From protocol minor 21. A hint that a new conversation in the project is about to start with this executor instance, model and mode, sent while a person writes its first message. The environment may prepare the executor so the first message does not wait for it to start; it never delays the answer, never starts a conversation and repeating it is harmless. Answers executorWarmed. An instance the requester cannot see is refused with notFound, a disabled one with executorDisabled, and a project without a directory, an instance that is not ready or that cannot use the model or mode with unsupported.",
      ),
    ),
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const executorRequestResults = [
  v.strictObject({ kind: v.literal("accountQuota"), snapshot: AccountQuotaSnapshotSchema }),
  ...nativeSessionResults,
  UsageHistorySchema,
  ExecutorListSchema,
  ExecutorRefreshedSchema,
  InstanceLoginResultSchema,
  ExecutorRecheckSchema,
  ExecutorRegisteredSchema,
  ExecutorForgottenSchema,
  RecentFoldersSchema,
  ExecutorAddableSchema,
  ExecutorWarmedSchema,
  v.strictObject({
    kind: v.literal("executorConfigured"),
    instanceId: ExecutorInstanceIdSchema,
    version: ObjectVersionSchema,
  }),
] as const;

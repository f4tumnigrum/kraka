import * as v from "valibot";
import { PermissionSetSchema } from "../access";
import { safeCounter } from "../common-fields";
import {
  HistoryAnchorIdSchema,
  ObjectVersionSchema,
  ProjectIdSchema,
  SubscriptionIdSchema,
  SyncCursorSchema,
  SyncPassIdSchema,
  ThreadIdSchema,
  TimelineItemIdSchema,
  TodoRequestIdSchema,
} from "../ids";
import { ObjectKeySchema } from "../objects";
import { ToolActivityReadResultSchema } from "../tool-activity";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

const subscriptionBase = {
  after: v.nullable(SyncCursorSchema),
  recheckTodos: v.array(TodoRequestIdSchema),
};

const ThreadSubscriptionPayloadSchema = v.strictObject({
  subscriptionId: SubscriptionIdSchema,
  streamId: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647)),
  threadId: ThreadIdSchema,
  knownWindow: v.array(v.strictObject({ key: ObjectKeySchema, version: ObjectVersionSchema })),
  ...subscriptionBase,
});

const ListSubscriptionPayloadSchema = v.strictObject({
  subscriptionId: SubscriptionIdSchema,
  streamId: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647)),
  ...subscriptionBase,
  projectId: v.nullable(ProjectIdSchema),
  windowShapeVersion: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(65_535)),
  knownThreads: v.array(v.strictObject({ threadId: ThreadIdSchema, version: ObjectVersionSchema })),
});

const SubscriptionTargetPayloadSchema = v.strictObject({ subscriptionId: SubscriptionIdSchema });

export const subscriptionMethods = {
  openThreadSubscription: defineRequestMethod(
    "subscription.openThread",
    "thread.view",
    "thread",
    ThreadSubscriptionPayloadSchema,
  ),
  openListSubscription: defineRequestMethod(
    "subscription.openList",
    "thread.view",
    "environment",
    ListSubscriptionPayloadSchema,
  ),
  readToolActivity: defineRequestMethod(
    "tool.readActivity",
    "thread.view",
    "thread",
    v.strictObject({
      threadId: ThreadIdSchema,
      itemId: TimelineItemIdSchema,
      expectedVersion: v.nullable(ObjectVersionSchema),
      subscriptionId: SubscriptionIdSchema,
      streamId: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647)),
    }),
  ),
  acknowledgeHistoryPage: defineRequestMethod(
    "history.pageSaved",
    "thread.view",
    "thread",
    v.strictObject({
      threadId: ThreadIdSchema,
      anchor: HistoryAnchorIdSchema,
      pageNumber: safeCounter,
    }),
  ),
  closeSubscription: defineRequestMethod(
    "subscription.close",
    "thread.view",
    "subscription",
    SubscriptionTargetPayloadSchema,
  ),
  acknowledgeSavedPage: defineRequestMethod(
    "subscription.pageSaved",
    "thread.view",
    "subscription",
    v.strictObject({
      subscriptionId: SubscriptionIdSchema,
      passId: SyncPassIdSchema,
      pageNumber: safeCounter,
    }),
  ),
  acknowledgeInstalledSnapshot: defineRequestMethod(
    "subscription.installed",
    "thread.view",
    "subscription",
    v.strictObject({
      subscriptionId: SubscriptionIdSchema,
      passId: SyncPassIdSchema,
      cursor: SyncCursorSchema,
    }),
  ),
  reportSubscriptionGap: defineRequestMethod(
    "subscription.gap",
    "thread.view",
    "subscription",
    v.strictObject({ subscriptionId: SubscriptionIdSchema, after: v.nullable(SyncCursorSchema) }),
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const subscriptionRequestResults = [
  ToolActivityReadResultSchema,
  v.strictObject({
    kind: v.literal("subscriptionOpened"),
    permissions: v.optional(PermissionSetSchema),
    subscriptionId: SubscriptionIdSchema,
    streamId: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(2_147_483_647)),
  }),
] as const;

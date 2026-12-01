import * as v from "valibot";
import {
  AppCallbackResultSchema,
  AppCallbackSchema,
  AppConfirmationSchema,
  AppNoteKeySchema,
  AppNoteSchema,
} from "../executor-tools";
import { CommandIdSchema, ObjectVersionSchema } from "../ids";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

const appNoteEdit = v.strictObject({
  key: AppNoteKeySchema,
  baseVersion: v.nullable(ObjectVersionSchema),
  text: v.string(),
});

export const appMethods = {
  appCallback: defineRequestMethod("app.callback", "thread.view", "thread", AppCallbackSchema),
  confirmAppCallback: defineRequestMethod(
    "app.confirm",
    "owner.decide",
    "thread",
    v.strictObject({ callback: AppCallbackSchema, callbackCommandId: CommandIdSchema }),
  ),
  editAppNote: defineRequestMethod("app.updateNote", "thread.send", "thread", appNoteEdit),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const appRequestResults = [
  v.strictObject({ kind: v.literal("appCallback"), result: AppCallbackResultSchema }),
  v.strictObject({ kind: v.literal("appConfirmed"), confirmation: AppConfirmationSchema }),
  v.strictObject({ kind: v.literal("appNoteChanged"), note: AppNoteSchema }),
] as const;

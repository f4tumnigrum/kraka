import * as v from "valibot";
import {
  SettingReadResultSchema,
  SettingReadSchema,
  SettingSavedSchema,
  SettingWriteSchema,
} from "../settings";
import { UpgradeRequestSchema } from "../upgrades";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

export const settingsMethods = {
  upgradeEnvironment: defineRequestMethod(
    "environment.upgrade",
    "environment.upgrade",
    "environment",
    UpgradeRequestSchema,
  ),
  readSetting: defineRequestMethod(
    "settings.read",
    "thread.view",
    "authorizationTarget",
    SettingReadSchema,
  ),
  writeSetting: defineRequestMethod(
    "settings.write",
    "settings.change",
    "authorizationTarget",
    SettingWriteSchema,
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

// Authenticate the intact envelope before classifying a future field or malformed edit.
export const InboundSettingWriteSchema = v.strictObject({
  ...settingsMethods.writeSetting.schema.entries,
  payload: v.unknown(),
});

export type InboundSettingWrite = v.InferOutput<typeof InboundSettingWriteSchema>;

export const settingsRequestResults = [SettingReadResultSchema, SettingSavedSchema] as const;

import * as v from "valibot";
import {
  SettingReadSchema,
  type CommandReceipt,
  type ProjectId,
  type SettingRead,
  type SettingReadback,
  type WorktreeId,
  type WorktreeSource,
} from "@kraka/protocol";
import { matchesSettingRead } from "./settings";

export function newTaskRead(
  field: SettingRead["field"],
  target: Extract<SettingRead["target"], { kind: "project" }>,
  checkout: SettingRead["checkout"],
): SettingRead {
  return v.parse(SettingReadSchema, { field, target, checkout });
}
export function newTaskDefault(
  request: SettingRead,
  receipt: CommandReceipt,
): SettingReadback | null {
  return receipt.kind === "accepted" &&
    receipt.result.kind === "settingRead" &&
    matchesSettingRead(request, receipt.result.readback)
    ? receipt.result.readback
    : null;
}

export type NewWorkDraft = {
  projectId: ProjectId;
  worktreeId: WorktreeId;
  branch: string | null;
  baseRef: string | null;
  source: WorktreeSource | null;
};
export function newWorkRequest(features: readonly string[], draft: NewWorkDraft) {
  const { source, ...selection } = draft;
  if (source)
    return features.includes("startFromCheckout")
      ? ({
          kind: "send",
          method: "worktree.prepareFromCheckout",
          payload: { ...selection, source },
        } as const)
      : ({ kind: "unsupported", feature: "startFromCheckout" } as const);
  if (draft.baseRef === null && draft.branch === null) return { kind: "none" } as const;
  return {
    kind: "send",
    method: "worktree.prepare",
    payload: { ...selection, baseRef: draft.baseRef ?? "HEAD" },
  } as const;
}

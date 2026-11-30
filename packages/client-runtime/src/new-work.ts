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

/** The new-task entry asks with the address the settings page uses, so both show one value and source. */
export function newTaskRead(
  field: SettingRead["field"],
  target: Extract<SettingRead["target"], { kind: "project" }>,
  checkout: SettingRead["checkout"],
): SettingRead {
  return v.parse(SettingReadSchema, { field, target, checkout });
}
/** Null unless the receipt answers exactly this read. */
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
  /** The checkout the task is started from, with the generation this device last verified. */
  source: WorktreeSource | null;
};
/** What to send before thread.start. A source checkout needs a peer that negotiated the request. */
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

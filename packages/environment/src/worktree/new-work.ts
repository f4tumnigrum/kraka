import * as v from "valibot";
import {
  SettingReadSchema,
  type DirectoryBinding,
  type EffectiveSetting,
  type GitObjectId,
  type ObjectVersion,
  type Project,
  type WorktreeId,
  type WorktreeOrigin,
  type WorktreeSource,
} from "@kraka/protocol";
import { readSetting, type SettingsSnapshot, type WorktreeSettings } from "../settings/settings";
import { worktreeName } from "./worktree-storage";

type Field = keyof WorktreeSettings;
export interface NewWorkRefs {
  resolve(ref: string): GitObjectId | null;
  head(): GitObjectId | null;
  validBranch(name: string): boolean;
  branchExists(name: string): boolean | null;
}
export type NewWorkRequest = {
  branch: string | null;
  baseRef: string | null;
  commit?: GitObjectId | undefined;
};
export type NewWorkSource = { source: EffectiveSetting["source"]; version: ObjectVersion | null };
export type NewWork = {
  branch: string;
  origin: WorktreeOrigin;
  settings: WorktreeSettings;
  sources: Record<Field, NewWorkSource>;
  snapshotVersion: ObjectVersion;
  sourceBinding: (WorktreeSource & { directoryId: string }) | null;
};
export type NewWorkRefusal =
  | "sourceMismatch"
  | "unreadableSettings"
  | "noCommit"
  | "invalidBranch"
  | "branchOccupied";

export function resolveNewWork({
  snapshot,
  project,
  sourceCheckout,
  directoryBinding,
  explicitRequest,
  gitRefs,
  worktreeId,
}: {
  snapshot: SettingsSnapshot;
  project: Pick<Project, "id" | "environmentId">;
  sourceCheckout: WorktreeSource | null;
  directoryBinding: DirectoryBinding | null;
  explicitRequest: NewWorkRequest | null;
  gitRefs: NewWorkRefs;
  worktreeId: WorktreeId;
}): { kind: "resolved"; value: NewWork } | { kind: "rejected"; reason: NewWorkRefusal } {
  const refuse = (reason: NewWorkRefusal) => ({ kind: "rejected" as const, reason });
  if (project.environmentId !== snapshot.environmentId) return refuse("unreadableSettings");
  let sourceBinding: NewWork["sourceBinding"] = null;
  if (sourceCheckout) {
    if (
      directoryBinding?.kind !== "managedWorktree" ||
      directoryBinding.worktreeId !== sourceCheckout.worktreeId ||
      directoryBinding.generation !== sourceCheckout.generation ||
      !snapshot.worktrees.some(
        (w) => w.id === sourceCheckout.worktreeId && w.projectId === project.id,
      )
    )
      return refuse("sourceMismatch");
    sourceBinding = { ...sourceCheckout, directoryId: directoryBinding.directoryId };
  }
  const environment = { kind: "environment", environmentId: snapshot.environmentId },
    target = { ...environment, kind: "project", projectId: project.id },
    checkout = sourceCheckout
      ? { ...target, kind: "checkout", worktreeId: sourceCheckout.worktreeId }
      : null;
  const read = (field: Field) =>
    readSetting(
      snapshot,
      v.parse(SettingReadSchema, {
        field,
        target: field === "worktreeLocation" ? environment : target,
        checkout: field === "worktreeLocation" ? null : checkout,
      }),
    );
  const location = read("worktreeLocation"),
    naming = read("worktreeBranchNaming"),
    modules = read("worktreeSubmodules");
  if (
    location?.field !== "worktreeLocation" ||
    naming?.field !== "worktreeBranchNaming" ||
    modules?.field !== "worktreeSubmodules"
  )
    return refuse("unreadableSettings");
  const settings: WorktreeSettings = {
    worktreeLocation: location.effective.value,
    worktreeBranchNaming: naming.effective.value,
    worktreeSubmodules: modules.effective.value,
  };
  const chosen = (readback: { effective: EffectiveSetting }): NewWorkSource => ({
    source: readback.effective.source,
    version: readback.effective.sourceVersion,
  });
  const baseRef = explicitRequest?.baseRef ?? null;
  const commit =
    baseRef === null ? gitRefs.head() : (explicitRequest?.commit ?? gitRefs.resolve(baseRef));
  if (!commit) return refuse("noCommit");
  const branch = explicitRequest?.branch ?? worktreeName(worktreeId, settings.worktreeBranchNaming);
  if (!gitRefs.validBranch(branch)) return refuse("invalidBranch");
  if (gitRefs.branchExists(branch) !== false) return refuse("branchOccupied");
  return {
    kind: "resolved",
    value: {
      branch,
      origin: {
        kind: baseRef === null ? "projectHead" : "selected",
        ref: baseRef ?? "HEAD",
        commit,
        prior: { kind: "first" },
      },
      settings,
      sources: {
        worktreeLocation: chosen(location),
        worktreeBranchNaming: chosen(naming),
        worktreeSubmodules: chosen(modules),
      },
      snapshotVersion: snapshot.version,
      sourceBinding,
    },
  };
}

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
/** The host answers these from the project repository. Each call is one lookup. */
export interface NewWorkRefs {
  /** A branch, ref or full object ID. Null when it names no commit. */
  resolve(ref: string): GitObjectId | null;
  head(): GitObjectId | null;
  validBranch(name: string): boolean;
  /** Null when the lookup itself failed. */
  branchExists(name: string): boolean | null;
}
export type NewWorkRequest = {
  /** Null leaves the name to the naming setting. */
  branch: string | null;
  /** Null starts from the project HEAD. */
  baseRef: string | null;
  /** Present when an earlier selection already fixed the commit for this ref. */
  commit?: GitObjectId | undefined;
};
export type NewWorkSource = { source: EffectiveSetting["source"]; version: ObjectVersion | null };
export type NewWork = {
  branch: string;
  origin: WorktreeOrigin;
  settings: WorktreeSettings;
  sources: Record<Field, NewWorkSource>;
  /** The settings snapshot every value above was read from. */
  snapshotVersion: ObjectVersion;
  /** The verified checkout the naming and submodule choices were read at. */
  sourceBinding: (WorktreeSource & { directoryId: string }) | null;
};
export type NewWorkRefusal =
  | "sourceMismatch"
  | "unreadableSettings"
  | "noCommit"
  | "invalidBranch"
  | "branchOccupied";

/** Everything a new claim freezes, read from one committed snapshot. Nothing is written here. */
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
  /** The binding the host verified for the source checkout. */
  directoryBinding: DirectoryBinding | null;
  explicitRequest: NewWorkRequest | null;
  gitRefs: NewWorkRefs;
  worktreeId: WorktreeId;
}): { kind: "resolved"; value: NewWork } | { kind: "rejected"; reason: NewWorkRefusal } {
  const refuse = (reason: NewWorkRefusal) => ({ kind: "rejected" as const, reason });
  if (project.environmentId !== snapshot.environmentId) return refuse("unreadableSettings");
  let sourceBinding: NewWork["sourceBinding"] = null;
  if (sourceCheckout) {
    // A display name or a path never stands in for the checkout. Only its verified binding does.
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
  // The location belongs to the environment. A project-only read never borrows a checkout.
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

import { faultPoints } from "./writer-scenarios/faults-scenario";
import { localDiff } from "./writer-scenarios/local-diff-scenario";
import { projectSettings } from "./writer-scenarios/project-settings-scenario";
import { projects } from "./writer-scenarios/projects-scenario";
import { recovery } from "./writer-scenarios/recovery-scenario";
import { resume } from "./writer-scenarios/resume-scenario";
import { scheduledTasks } from "./writer-scenarios/scheduled-tasks-scenario";
import { settings } from "./writer-scenarios/settings-scenario";
import { workspaceFiles } from "./writer-scenarios/workspace-files-scenario";
import { worktreeLifecycle } from "./writer-scenarios/worktree-lifecycle-scenario";
import type { Scenario } from "./writer-scenarios/writer-scenario";

/**
 * The scenarios replay-writer.ts can run, by the name a test passes as `point`. A case that
 * needs a writer of its own adds a module under writer-scenarios/ and one line here.
 */
export const replayWriterScenarios = {
  "activity-ledger": resume,
  "local-diff": localDiff,
  "project-settings": projectSettings,
  projects,
  recovery,
  resume,
  "scheduled-tasks": scheduledTasks,
  settings,
  "workspace-files": workspaceFiles,
  "worktree-lifecycle": worktreeLifecycle,
} satisfies Record<string, Scenario>;
/** What a test may pass as `point`: the name of a scenario above, or of a fault point. */
export type Fault = keyof typeof replayWriterScenarios | (typeof faultPoints)[number];

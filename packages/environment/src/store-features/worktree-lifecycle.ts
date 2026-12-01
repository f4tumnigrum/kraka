import { WorktreeLifecycle } from "../worktree/worktree-cleanup";
import type { WithServices } from "./types";
export const worktreeLifecycle = {
  services: {
    order: 45,
    create: (store) => ({ worktreeLifecycle: new WorktreeLifecycle(store) }),
  },
} satisfies WithServices<{ worktreeLifecycle: WorktreeLifecycle }>;

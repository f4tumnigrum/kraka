import { WorktreeLifecycle } from "../worktree/worktree-cleanup";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    worktreeLifecycle: WorktreeLifecycle;
  }
}
export const worktreeLifecycle = {
  services: {
    order: 45,
    create: (store) => ({ worktreeLifecycle: new WorktreeLifecycle(store) }),
  },
} satisfies WithServices<"worktreeLifecycle">;

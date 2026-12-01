import { markStartupDetail } from "../store/writer-startup-timing";
import { worktreeTables } from "../worktree/worktree-storage";
import type { StoreFeature } from "../store/store";
export const worktrees = {
  schema: {
    order: 10,
    run(db) {
      db.exec(worktreeTables);
      markStartupDetail("db.worktrees");
    },
  },
} satisfies StoreFeature;

import { markStartupDetail } from "../store/writer-startup-timing";
import { DiffCleanup, diffCleanupTables } from "../checkpoint/diff-cleanup";
import { writerGitPaths } from "../git/private-git";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    gitPaths: ReturnType<typeof writerGitPaths>;
    diffCleanup: DiffCleanup;
    diffReads: Set<Promise<void>>;
  }
}
export const diff: WithServices<"gitPaths" | "diffCleanup" | "diffReads"> = {
  schema: {
    order: 40,
    run(db) {
      db.exec(diffCleanupTables);
      markStartupDetail("db.diff");
    },
  },
  services: {
    order: 10,
    create(store) {
      const { db, writer } = store;
      const gitPaths = writerGitPaths(writer.stateDirectory, writer.environmentId);
      return {
        gitPaths,
        diffCleanup: new DiffCleanup(db, gitPaths),
        diffReads: new Set<Promise<void>>(),
      };
    },
  },
};

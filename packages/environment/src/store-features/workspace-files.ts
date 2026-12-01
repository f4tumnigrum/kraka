import { WorkspaceFiles, workspaceFileTables } from "../project/workspace-files";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    workspaceFiles: WorkspaceFiles;
  }
}

export const workspaceFiles: WithServices<"workspaceFiles"> = {
  schema: {
    order: 41,
    run(db) {
      db.exec(workspaceFileTables);
    },
  },
  services: {
    order: 41,
    create(store) {
      return { workspaceFiles: new WorkspaceFiles(store) };
    },
  },
};

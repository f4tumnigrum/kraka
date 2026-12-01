import { WorkspaceFiles, workspaceFileTables } from "../project/workspace-files";
import type { WithServices } from "./types";

export const workspaceFiles: WithServices<{ workspaceFiles: WorkspaceFiles }> = {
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

import { scratchTables } from "../project/project-registration";
import { ProjectCreations, projectCreationTables } from "../project/projects";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    projects: ProjectCreations;
  }
}

export const projects: WithServices<"projects"> = {
  schema: {
    order: 12,
    run(db) {
      db.exec(projectCreationTables + scratchTables);
    },
  },
  services: { order: 45, create: (store) => ({ projects: new ProjectCreations(store) }) },
};

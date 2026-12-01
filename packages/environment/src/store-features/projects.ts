import { scratchTables } from "../project/project-registration";
import { ProjectCreations, projectCreationTables } from "../project/projects";
import type { WithServices } from "./types";

export const projects: WithServices<{ projects: ProjectCreations }> = {
  schema: {
    order: 12,
    run(db) {
      db.exec(projectCreationTables + scratchTables);
    },
  },
  services: { order: 45, create: (store) => ({ projects: new ProjectCreations(store) }) },
};

import { readProject, type WithServices } from "../store/store";
import { GitHubAccounts, readGitHubConfig } from "../forge/forge-account";
import { projectDirectory } from "../project/project-registration";

declare module "../store/store" {
  interface StoreServices {
    forge: GitHubAccounts;
  }
}

export const forge: WithServices<"forge"> = {
  services: {
    order: 35,
    create(store) {
      return {
        forge: new GitHubAccounts({
          config: () => readGitHubConfig(store.writer.stateDirectory),
          project(id) {
            const project = readProject(store.db, id);
            return project?.environmentId === store.writer.environmentId
              ? { project, directory: projectDirectory(store, id) }
              : null;
          },
        }),
      };
    },
  },
};

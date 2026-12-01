import { readGitHubConfig } from "../forge/forge-account";
import { issueLinkTables } from "../forge/forge-issue-links";
import { IssueService } from "../forge/forge-issues";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    issues: IssueService;
  }
}

export const forgeIssues: WithServices<"issues"> = {
  schema: {
    order: 37,
    run(db) {
      db.exec(issueLinkTables);
    },
  },
  services: {
    order: 46,
    create(store) {
      return {
        issues: new IssueService({
          store,
          accounts: {
            withGitHubAccount: (scope, read) => store.services.forge.withGitHubAccount(scope, read),
          },
          graphqlUrl(host) {
            const entry = readGitHubConfig(store.writer.stateDirectory).hosts.find(
              (candidate) => candidate.host === host,
            );
            if (!entry) return null;
            // GitHub Enterprise Server serves GraphQL beside its REST root, not under it.
            const address = new URL(entry.api);
            const root = address.pathname.replace(/\/+$/, "");
            address.pathname = /\/api\/v3$/.test(root)
              ? root.replace(/v3$/, "graphql")
              : root + "/graphql";
            return address.href;
          },
        }),
      };
    },
  },
};

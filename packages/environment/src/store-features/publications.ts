import { ForgePullEdits } from "../forge/forge-edits";
import { forgePublicationTables } from "../forge/forge-publication-store";
import { ForgePublications } from "../forge/forge-publications";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    publications: ForgePublications;
    pullEdits: ForgePullEdits;
  }
}

export const publications: WithServices<"publications" | "pullEdits"> = {
  schema: {
    order: 55,
    run(db) {
      db.exec(forgePublicationTables);
    },
  },
  services: {
    order: 55,
    create(store) {
      return {
        publications: new ForgePublications(store),
        pullEdits: new ForgePullEdits(store),
      };
    },
  },
};

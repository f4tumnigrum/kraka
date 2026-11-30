import { ForgePullEdits } from "../forge-edits";
import { forgePublicationTables } from "../forge-publication-store";
import { ForgePublications } from "../forge-publications";
import type { WithServices } from "./types";

export const publications: WithServices<{
  publications: ForgePublications;
  pullEdits: ForgePullEdits;
}> = {
  // After the rollback feature, which creates the book and step history tables.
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

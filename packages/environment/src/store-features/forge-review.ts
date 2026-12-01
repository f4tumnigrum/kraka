import { ForgeReviews, forgeReviewTables } from "../forge/forge-review";
import type { WithServices } from "./types";

export const forgeReview: WithServices<{ reviews: ForgeReviews }> = {
  schema: {
    order: 37,
    run(db) {
      db.exec(forgeReviewTables);
    },
  },
  services: {
    order: 46,
    create(store) {
      return { reviews: new ForgeReviews({ store }) };
    },
  },
};

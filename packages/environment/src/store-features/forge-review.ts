import { ForgeReviews, forgeReviewTables } from "../forge/forge-review";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    reviews: ForgeReviews;
  }
}

export const forgeReview: WithServices<"reviews"> = {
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

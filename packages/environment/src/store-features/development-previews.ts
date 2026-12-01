import { EnvironmentGenerationSchema } from "@kraka/protocol";
import * as v from "valibot";
import { DevelopmentPreviews } from "../preview/development-preview";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    developmentPreviews: DevelopmentPreviews;
  }
}

export const developmentPreviews: WithServices<"developmentPreviews"> = {
  services: {
    order: 60,
    create(store) {
      return {
        developmentPreviews: new DevelopmentPreviews(
          store.writer.environmentId,
          v.parse(EnvironmentGenerationSchema, crypto.randomUUID()),
        ),
      };
    },
  },
};

import { EnvironmentGenerationSchema } from "@kraka/protocol";
import * as v from "valibot";
import { DevelopmentPreviews } from "../preview/development-preview";
import type { WithServices } from "./types";

export const developmentPreviews: WithServices<{ developmentPreviews: DevelopmentPreviews }> = {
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

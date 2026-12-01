import { PreviewOperations } from "../preview/preview-operations";
import type { WithServices } from "./types";

export const previewOperations: WithServices<{ previewOperations: PreviewOperations }> = {
  services: {
    order: 61,
    create() {
      return { previewOperations: new PreviewOperations() };
    },
  },
};

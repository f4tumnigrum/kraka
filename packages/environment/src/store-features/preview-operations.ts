import { PreviewOperations } from "../preview/preview-operations";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    previewOperations: PreviewOperations;
  }
}

export const previewOperations: WithServices<"previewOperations"> = {
  services: {
    order: 61,
    create() {
      return { previewOperations: new PreviewOperations() };
    },
  },
};

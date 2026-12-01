import type { EnvironmentStore } from "@kraka/environment";
import { drainPreviewControlRestores } from "../signed-requests/preview";

export const developmentPreviews = {
  draining(store: EnvironmentStore) {
    return [drainPreviewControlRestores(store)];
  },
};

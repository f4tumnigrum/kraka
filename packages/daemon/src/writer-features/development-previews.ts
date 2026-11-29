import type { FirstSendStore } from "@kraka/environment";
import { drainPreviewControlRestores } from "../signed-requests/preview";

export const developmentPreviews = {
  draining(store: FirstSendStore) {
    return [drainPreviewControlRestores(store)];
  },
};

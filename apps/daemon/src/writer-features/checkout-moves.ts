import type { WriterFeature } from "./types";
export const checkoutMoves = {
  register({ store }) {
    return () => store.services.workspaceMoves.driver?.recover();
  },
  draining(store) {
    return store.services.workspaceMoves.driver?.draining ?? [];
  },
} satisfies WriterFeature;

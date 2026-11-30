import type { WriterFeature } from "./types";
export const checkoutMoves = {
  register({ store }) {
    // An accepted move is durable before its target exists. Restart continues the same operation.
    return () => store.services.workspaceMoves.driver?.recover();
  },
  draining(store) {
    return store.services.workspaceMoves.driver?.draining ?? [];
  },
} satisfies WriterFeature;

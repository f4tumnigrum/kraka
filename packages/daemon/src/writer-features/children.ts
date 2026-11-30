import type { WriterFeature } from "./types";

/** Pending returns share this many recovery lanes, so no more than that many run at once. */
export const childReturnLanes = 8;
export const children = {
  register({ store }) {
    const children = store.services.childTransfers;
    children.pending().forEach((id, index) => {
      store.recovery.register("child-return:" + (index % childReturnLanes), async () => {
        try {
          await children.beforeRecovery?.();
          await children.returnToParent(id);
        } catch (error) {
          // The row stays pending for inspection. The rest of its lane still runs.
          console.error("Child result recovery failed", id, error);
        }
      });
    });
  },
} satisfies WriterFeature;

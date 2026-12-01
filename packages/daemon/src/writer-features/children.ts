import type { WriterFeature } from "./types";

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
          console.error("Child result recovery failed", id, error);
        }
      });
    });
  },
} satisfies WriterFeature;

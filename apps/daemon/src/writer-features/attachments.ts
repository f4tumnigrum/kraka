import type { WriterFeature } from "./types";

export const attachments = {
  open(store) {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (!active) return;
      if (timer) clearTimeout(timer);
      const deadline = store.services.attachments.nextExpiry();
      if (!Number.isFinite(deadline)) return;
      timer = setTimeout(
        () => {
          store.services.attachments.expire(store.services.attachments.clock());
          schedule();
        },
        Math.max(0, deadline - store.services.attachments.clock()),
      );
      timer.unref();
    };
    store.services.attachments.onChange = schedule;
    store.services.attachments.recoverAndSweep(store.services.attachments.clock());
    schedule();
    return {
      services: {},
      async close() {
        active = false;
        if (timer) clearTimeout(timer);
        store.services.attachments.onChange = undefined;
      },
    };
  },
} satisfies WriterFeature;

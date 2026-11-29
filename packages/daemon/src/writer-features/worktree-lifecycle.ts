import type { WriterFeature } from "./types";
export const worktreeLifecycle = {
  register({ store, resume }) {
    store.services.worktreeLifecycle.retry = (claim) => {
      void Promise.resolve(resume(claim, true)).catch(() => {});
    };
    // A thread deletion commits its pending cleanup. Restart continues it after readiness.
    return () => store.services.worktreeLifecycle.resume();
  },
  draining(store) {
    return store.services.worktreeLifecycle.draining;
  },
} satisfies WriterFeature;

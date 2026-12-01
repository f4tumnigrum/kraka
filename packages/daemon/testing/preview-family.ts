import type { ExecutorDriver, ExecutorFamily, FamilyProbe } from "@kraka/environment";
import { toolFamily } from "../../adapter-replay/testing/executor-tool-family";

/** The fixture entry points this at its coordinator connection once it has one. */
export const previewFamilyEvents: { publish?: (event: object) => void } = {};
const base = await toolFamily((event) => previewFamilyEvents.publish?.(event));

/**
 * Gives each attempt an executor process of its own: a child of the daemon that holds a raw TCP listener.
 * The session reports that child's PID, so the daemon attributes the listener to the attempt's thread.
 */
function withProcess(driver: ExecutorDriver): ExecutorDriver {
  return {
    ...driver,
    async open(resume, attemptId, setup) {
      const opened = await driver.open(resume, attemptId, setup);
      if (opened.kind !== "ok") return opened;
      const child = Bun.spawn([process.execPath, "--fixture-executor", attemptId], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "inherit",
      });
      const session = opened.value;
      return {
        kind: "ok",
        value: {
          ...session,
          view: { ...session.view, processId: () => child.pid },
          async close(reason) {
            child.kill();
            await child.exited;
            return session.close(reason);
          },
        },
      };
    },
  };
}
function wrap(probe: FamilyProbe): FamilyProbe {
  return {
    ...probe,
    refresh: async () => wrap(await probe.refresh()),
    driver: (epoch) => withProcess(probe.driver(epoch)),
  };
}
export const previewTools: ExecutorFamily = {
  ...base,
  probe: async (...args) => {
    const probe = await base.probe(...args);
    return probe && wrap(probe);
  },
};

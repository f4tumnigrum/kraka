import * as v from "valibot";
import { previewHostObserver } from "../../packages/daemon/src/preview/preview-host-observer";

export const previewHostOrders = [
  v.object({ op: v.literal("barrier"), commandId: v.string() }),
  v.object({ op: v.literal("release"), commandId: v.string() }),
  v.object({ op: v.literal("closeHost") }),
] as const;
type Order = v.InferOutput<(typeof previewHostOrders)[number]>;

/**
 * Runs inside the fixture daemon. It forwards what the loading host reports to the coordinator
 * and holds one named command at the point just before its last ownership check.
 */
export function installPreviewHostControls(send: (event: object) => void) {
  const armed = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
  const browsers = new Map<string, () => void>();
  const report = (detail: object) => send({ kind: "previewHost", detail });
  previewHostObserver.report = report;
  previewHostObserver.launched = (browser) => {
    browsers.set(browser.hostGeneration, browser.kill);
    report({
      kind: "hostLaunched",
      hostGeneration: browser.hostGeneration,
      product: browser.product,
    });
  };
  previewHostObserver.beforeDispatch = async (commandId) => {
    const gate = armed.get(commandId);
    if (!gate) return;
    report({ kind: "barrier", commandId, state: "reached" });
    await gate.promise;
    armed.delete(commandId);
    report({ kind: "barrier", commandId, state: "released" });
  };
  return (order: Order) => {
    if (order.op === "barrier") {
      armed.set(order.commandId, Promise.withResolvers<void>());
      report({ kind: "barrier", commandId: order.commandId, state: "armed" });
    } else if (order.op === "release") {
      const gate = armed.get(order.commandId);
      if (!gate) throw Error("No armed barrier for " + order.commandId);
      gate.resolve();
    } else {
      // Only the loading host's own process is ended. The daemon and the service stay up.
      for (const kill of browsers.values()) kill();
      browsers.clear();
    }
  };
}

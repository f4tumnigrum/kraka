import * as v from "valibot";
import type { EnvironmentStore } from "@kraka/environment";
import type { ToolWriterScenario } from "../executor/tool-writer-scenario";

const control = v.variant("action", [
  v.object({ action: v.literal("release") }),
  v.object({ action: v.literal("holdResult"), step: v.string() }),
  v.object({ action: v.literal("advanceClock"), by: v.number() }),
]);
/** A tool writer whose publication steps the test watches, holds and moves in time. */
export const forgePublicationWriter: ToolWriterScenario = ({ publish }) => {
  let store: EnvironmentStore | undefined;
  let now = Date.now();
  // A worker that reaches an armed step waits here before it saves the result it received.
  const armed = new Set<string>();
  const barrier = Promise.withResolvers<void>();
  return {
    probe: {
      opened(opened) {
        store = opened;
        const { publications, pullEdits } = opened.services;
        publications.clock = () => now;
        pullEdits.clock = () => now;
        publications.observer = (signal) =>
          publish({
            event: "forge",
            id: signal.operation,
            text: signal.step,
            kind: signal.kind,
            ...(signal.attemptId ? { attempt: signal.attemptId } : {}),
          });
        publications.stalled = (operation, step, reason) =>
          publish({ event: "forgeStalled", id: operation, text: step, reason });
        publications.hold = async (point) => {
          if (!armed.has(point.step)) return;
          publish({
            event: "forgeHeld",
            id: point.operation,
            attempt: point.attemptId,
            text: point.step,
            kind: point.outcome,
          });
          await barrier.promise;
        };
        pullEdits.hold = async (point) => {
          publish({
            event: "forgeEditResult",
            id: point.commandId,
            attempt: point.attemptId,
            kind: point.outcome,
          });
        };
      },
    },
    perform(raw) {
      const msg = v.parse(control, raw);
      switch (msg.action) {
        case "holdResult":
          armed.add(msg.step);
          return true;
        case "release":
          barrier.resolve();
          return true;
        case "advanceClock":
          now += msg.by;
          return Promise.resolve(store?.services.publications.runDue()).then(() => now);
      }
    },
    beforeClose: () => barrier.resolve(),
  };
};

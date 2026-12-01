import * as v from "valibot";
import { AttemptIdSchema } from "@kraka/protocol";
import { nativeEvent } from "@kraka/adapter-replay/testing";
import type { ToolWriterScenario } from "./tool-writer-scenario";

const control = v.variant("action", [
  v.object({ action: v.literal("finish"), attempt: AttemptIdSchema, text: v.string() }),
  v.object({ action: v.picklist(["holdDispatch", "releaseDispatch", "fence"]) }),
]);
/**
 * The writer of the executor tools scenario with one more control: while a gate is armed, every
 * thread stops at the point just before its dispatch and reports that it has arrived there.
 */
export const gatedDispatchWriter: ToolWriterScenario = ({ publish }) => {
  let gate: ReturnType<typeof Promise.withResolvers<void>> | null = null;
  const open = () => {
    gate?.resolve();
    gate = null;
  };
  return {
    probe: {
      async beforeDispatch(threadId) {
        if (!gate) return;
        publish({ event: "dispatchHeld", id: threadId });
        await gate.promise;
      },
    },
    perform(raw) {
      const msg = v.parse(control, raw);
      if (msg.action === "finish") nativeEvent(msg.attempt, "finish", msg.text);
      else if (msg.action === "holdDispatch") gate ??= Promise.withResolvers<void>();
      else if (msg.action !== "fence") open();
      return true;
    },
    beforeClose: open,
  };
};

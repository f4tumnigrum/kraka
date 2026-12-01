import * as v from "valibot";
import { AttemptIdSchema } from "@kraka/protocol";
import { nativeEvent } from "@kraka/adapter-replay/testing";
import type { ToolWriterScenario } from "../executor/tool-writer-scenario";

const point = v.picklist(["accepted", "targetReady", "settled"]);
const control = v.variant("action", [
  v.object({ action: v.literal("finish"), attempt: AttemptIdSchema, text: v.string() }),
  v.object({ action: v.literal("holdMove"), point, commandId: v.string() }),
  v.object({ action: v.literal("releaseMove"), point, commandId: v.string() }),
]);
/** A tool writer that reports each point a checkout move passes and can hold one move at one point. */
export const worktreeMoveWriter: ToolWriterScenario = ({ publish }) => {
  // A hold stops one operation once at one point. It lives in this process only.
  const armed = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
  const held = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
  return {
    probe: {
      checkoutMove(point, operationId) {
        const key = point + ":" + operationId,
          hold = armed.get(key);
        if (hold) {
          armed.delete(key);
          held.set(key, hold);
        }
        publish({ event: "move", point, commandId: operationId, kind: hold ? "held" : "passed" });
        return hold?.promise;
      },
    },
    perform(raw) {
      const msg = v.parse(control, raw);
      switch (msg.action) {
        case "finish":
          nativeEvent(msg.attempt, "finish", msg.text);
          break;
        case "holdMove":
          armed.set(msg.point + ":" + msg.commandId, Promise.withResolvers<void>());
          break;
        case "releaseMove": {
          const key = msg.point + ":" + msg.commandId;
          (held.get(key) ?? armed.get(key))?.resolve();
          held.delete(key);
          armed.delete(key);
          break;
        }
      }
      return true;
    },
    beforeClose() {
      for (const hold of [...armed.values(), ...held.values()]) hold.resolve();
      armed.clear();
      held.clear();
    },
  };
};

import * as v from "valibot";
import { startWriter } from "@kraka/daemon/testing";
import { worktreeWorkerCommand, runWorktreeWorker } from "@kraka/environment";
import { AttemptIdSchema } from "@kraka/protocol";
import { toolFamily, nativeEvent } from "@kraka/adapter-replay/testing";
if (process.argv[2] === worktreeWorkerCommand) {
  await runWorktreeWorker(process.argv[3]);
  process.exit(0);
}
const [dir] = process.argv.slice(2);
if (!dir || !process.send) throw Error("Expected private writer");
const publish = process.send.bind(process);
// A hold stops one operation once at one point. It lives in this process only.
const armed = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
const held = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
const family = await toolFamily(publish);
const writer = await startWriter(dir, null, {
  options: { families: [family] },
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
});
if (writer.kind !== "ready") throw Error("Expected owned writer");
publish({ event: "ready", publication: writer.instance });
const point = v.picklist(["accepted", "targetReady", "settled"]);
const control = v.variant("action", [
  v.object({ action: v.literal("finish"), attempt: AttemptIdSchema, text: v.string() }),
  v.object({ action: v.literal("holdMove"), point, commandId: v.string() }),
  v.object({ action: v.literal("releaseMove"), point, commandId: v.string() }),
  v.object({ action: v.literal("close") }),
]);
function releaseAll() {
  for (const hold of [...armed.values(), ...held.values()]) hold.resolve();
  armed.clear();
  held.clear();
}
process.on("message", async (raw) => {
  const { id } = v.parse(v.object({ id: v.string() }), raw);
  try {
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
      case "close":
        releaseAll();
        await writer.close();
        break;
    }
    publish({ event: "ack", id, result: true });
    if (msg.action === "close") process.disconnect?.();
  } catch (e) {
    publish({ event: "error", id, reason: e instanceof Error ? e.message : "fixture failure" });
  }
});
process.on("disconnect", () => process.exit(0));

import * as v from "valibot";
import { startWriter } from "@kraka/daemon/testing";
import { worktreeWorkerCommand, runWorktreeWorker } from "@kraka/environment";
import { AttemptIdSchema } from "@kraka/protocol";
import { toolFamily, nativeEvent } from "@kraka/adapter-replay/testing";

// The writer of the executor tools scenario with one more control: while a gate is armed, every
// thread stops at the point just before its dispatch and reports that it has arrived there.
if (process.argv[2] === worktreeWorkerCommand) {
  await runWorktreeWorker(process.argv[3]);
  process.exit(0);
}
const [dir] = process.argv.slice(2);
if (!dir || !process.send) throw Error("Expected private writer");
const publish = process.send.bind(process);
let gate: ReturnType<typeof Promise.withResolvers<void>> | null = null;
const writer = await startWriter(dir, null, {
  options: { families: [await toolFamily(publish)] },
  probe: {
    async beforeDispatch(threadId) {
      if (!gate) return;
      publish({ event: "dispatchHeld", id: threadId });
      await gate.promise;
    },
  },
});
if (writer.kind !== "ready") throw Error("Expected owned writer");
publish({ event: "ready", publication: writer.instance });
const control = v.variant("action", [
  v.object({ action: v.literal("finish"), attempt: AttemptIdSchema, text: v.string() }),
  v.object({ action: v.picklist(["holdDispatch", "releaseDispatch", "fence", "close"]) }),
]);
process.on("message", async (raw) => {
  const { id } = v.parse(v.object({ id: v.string() }), raw);
  try {
    const msg = v.parse(control, raw);
    if (msg.action === "finish") nativeEvent(msg.attempt, "finish", msg.text);
    else if (msg.action === "holdDispatch") gate ??= Promise.withResolvers<void>();
    else if (msg.action !== "fence") {
      gate?.resolve();
      gate = null;
      if (msg.action === "close") await writer.close();
    }
    publish({ event: "ack", id, result: true });
    if (msg.action === "close") process.disconnect?.();
  } catch (e) {
    publish({ event: "error", id, reason: e instanceof Error ? e.message : "fixture failure" });
  }
});
process.on("disconnect", () => process.exit(0));

import * as v from "valibot";
import { startWriter } from "@kraka/daemon/testing";
import {
  worktreeWorkerCommand,
  runWorktreeWorker,
  type EnvironmentStore,
} from "@kraka/environment";
import { toolFamily } from "@kraka/adapter-replay/testing";

if (process.argv[2] === worktreeWorkerCommand) {
  await runWorktreeWorker(process.argv[3]);
  process.exit(0);
}
const [dir] = process.argv.slice(2);
if (!dir || !process.send) throw Error("Expected private writer");
const publish = process.send.bind(process);
let store: EnvironmentStore | undefined;
let now = Date.now();
// A worker that reaches an armed step waits here before it saves the result it received.
const armed = new Set<string>();
const barrier = Promise.withResolvers<void>();
const family = await toolFamily(publish);
const writer = await startWriter(dir, null, {
  options: { families: [family] },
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
});
if (writer.kind !== "ready") throw Error("Expected owned writer");
publish({ event: "ready", publication: writer.instance });
const control = v.variant("action", [
  v.object({ action: v.picklist(["release", "close"]) }),
  v.object({ action: v.literal("holdResult"), step: v.string() }),
  v.object({ action: v.literal("advanceClock"), by: v.number() }),
]);
process.on("message", async (raw) => {
  const { id } = v.parse(v.object({ id: v.string() }), raw);
  try {
    const msg = v.parse(control, raw);
    let result: unknown = true;
    switch (msg.action) {
      case "holdResult":
        armed.add(msg.step);
        break;
      case "release":
        barrier.resolve();
        break;
      case "advanceClock":
        now += msg.by;
        await store?.services.publications.runDue();
        result = now;
        break;
      case "close":
        barrier.resolve();
        await writer.close();
        break;
    }
    publish({ event: "ack", id, result });
    if (msg.action === "close") process.disconnect?.();
  } catch (e) {
    publish({ event: "error", id, reason: e instanceof Error ? e.message : "fixture failure" });
  }
});
process.on("disconnect", () => process.exit(0));

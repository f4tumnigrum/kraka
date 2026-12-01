import * as v from "valibot";
import { startWriter } from "@kraka/daemon/testing";
import {
  worktreeWorkerCommand,
  runWorktreeWorker,
  type EnvironmentStore,
} from "@kraka/environment";
import { AttemptIdSchema, CommandIdSchema } from "@kraka/protocol";
import { nativeEvent, toolFamily } from "@kraka/adapter-replay/testing";

if (process.argv[2] === worktreeWorkerCommand) {
  await runWorktreeWorker(process.argv[3]);
  process.exit(0);
}
const [dir] = process.argv.slice(2);
if (!dir || !process.send) throw Error("Expected private writer");
const publish = process.send.bind(process);
let store: EnvironmentStore | undefined;
// A case moves this clock. A restarted writer is told where its case had reached.
let now = Date.now();
const armed = new Set<string>();
const barrier = Promise.withResolvers<void>();
/** A page whose path contains this text waits here after it returned and before it is used. */
let heldPath: string | null = null;
let page = Promise.withResolvers<void>();
const family = await toolFamily(publish);
const writer = await startWriter(dir, null, {
  options: { families: [family] },
  probe: {
    opened(opened) {
      store = opened;
      const { publications, pullEdits, forgeWatch } = opened.services;
      publications.clock = () => now;
      pullEdits.clock = () => now;
      forgeWatch.clock = () => now;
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
      forgeWatch.baseline = (view) =>
        publish({ event: "watchBaseline", id: view.watch.generation, at: view.startedAt });
      forgeWatch.decided = (decision) =>
        publish({
          event: "watchDecision",
          id: decision.watch.generation,
          kind: decision.kind,
          ...(decision.until === undefined ? {} : { at: decision.until }),
          ...(decision.reason === undefined ? {} : { reason: decision.reason }),
        });
      forgeWatch.page = async (read) => {
        if (heldPath === null || !read.path.includes(heldPath)) return;
        publish({ event: "watchPage", text: read.path, at: read.rows });
        await page.promise;
      };
      forgeWatch.committed = (commit) =>
        publish({
          event: "watchCommitted",
          id: commit.watch.generation,
          kind: commit.kind,
          ...(commit.kind === "committed" && commit.wake
            ? { messageId: commit.wake.messageId, text: commit.wake.place }
            : {}),
          ...(commit.kind === "committed" && commit.ended ? { reason: commit.ended } : {}),
        });
    },
  },
});
if (writer.kind !== "ready") throw Error("Expected owned writer");
publish({ event: "ready", publication: writer.instance });
const control = v.variant("action", [
  v.object({ action: v.picklist(["release", "close", "now", "poll", "releasePage"]) }),
  v.object({ action: v.literal("holdResult"), step: v.string() }),
  v.object({ action: v.literal("advanceClock"), by: v.number() }),
  /** Moves the clock without letting anything plan against it. */
  v.object({ action: v.literal("setClock"), at: v.number() }),
  v.object({ action: v.literal("holdPage"), path: v.string() }),
  /** Starts a scan and answers before it finishes, so a held page does not hold the answer. */
  v.object({ action: v.literal("startPoll") }),
  /** A person checks one publication again. Resolves once that check has decided. */
  v.object({ action: v.literal("verify"), operation: CommandIdSchema }),
  v.object({ action: v.literal("finish"), attempt: AttemptIdSchema, text: v.string() }),
]);
async function runDue() {
  await store?.services.publications.runDue();
  await store?.services.forgeWatch.runDue();
}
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
      case "now":
        result = now;
        break;
      case "setClock":
        now = msg.at;
        result = now;
        break;
      case "advanceClock":
        now += msg.by;
        await runDue();
        result = now;
        break;
      case "poll":
        await runDue();
        result = now;
        break;
      case "startPoll":
        void store?.services.forgeWatch.runDue();
        break;
      case "holdPage":
        heldPath = msg.path;
        break;
      case "releasePage":
        heldPath = null;
        page.resolve();
        page = Promise.withResolvers<void>();
        break;
      case "verify":
        await store?.services.publications.verifyPull(msg.operation, true);
        break;
      case "finish":
        nativeEvent(msg.attempt, "finish", msg.text);
        break;
      case "close":
        barrier.resolve();
        page.resolve();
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

import * as v from "valibot";
import type { EnvironmentStore } from "@kraka/environment";
import { AttemptIdSchema, CommandIdSchema } from "@kraka/protocol";
import { nativeEvent } from "@kraka/adapter-replay/testing";
import type { ToolWriterScenario } from "../executor/tool-writer-scenario";

const control = v.variant("action", [
  v.object({ action: v.picklist(["release", "now", "poll", "releasePage"]) }),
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
/** A tool writer whose publication steps and pull request watch the test observes, holds and moves in time. */
export const forgeWatchWriter: ToolWriterScenario = ({ publish }) => {
  let store: EnvironmentStore | undefined;
  // A case moves this clock. A restarted writer is told where its case had reached.
  let now = Date.now();
  const armed = new Set<string>();
  const barrier = Promise.withResolvers<void>();
  /** A page whose path contains this text waits here after it returned and before it is used. */
  let heldPath: string | null = null;
  let page = Promise.withResolvers<void>();
  async function runDue() {
    await store?.services.publications.runDue();
    await store?.services.forgeWatch.runDue();
  }
  return {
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
    async perform(raw) {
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
      }
      return result;
    },
    beforeClose() {
      barrier.resolve();
      page.resolve();
    },
  };
};

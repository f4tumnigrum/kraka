// Live cases 1; required groups ["1."]
import { expect, test } from "bun:test";
import { readRound, readThread } from "@kraka/environment";
import { accepted } from "../fixtures/common/writer-fixture";
import { toolScenario } from "../fixtures/executor/executor-tools-scenario";
import { commandId as id } from "../fixtures/shared/command-id";
import { sealObservationMs } from "../fixtures/common/observation";

test(
  "1. A parent in its own worktree delegates on an instance never probed in the project directory",
  () =>
    toolScenario(async (f) => {
      // Starting a thread probes its instance in the project directory, so the parent's first
      // round is left to finish. A new writer then has no probe results at all, and the parent's
      // next round probes the instance in the parent's own worktree only.
      const first = await f.start("parent", true);
      expect(f.read((db) => readThread(db, first.threadId))?.worktreeId).toBeTruthy();
      const observer = await f.device("owner", first.threadId);
      await f.control("finish", { attempt: first.attemptId, text: "done" });
      await observer.until(
        () =>
          Object.values(observer.cache.read().rows).some(
            (r) =>
              r.row?.objectType === "round" &&
              r.row.value.id === first.roundId &&
              r.row.value.attempt.phase.kind === "finished",
          ),
        "the parent's first round finished",
        sealObservationMs,
      );
      await f.restart(false);
      const since = f.log.items.length;
      const next = await f.input(first.threadId, "delegate");
      await f.until("installed", { attempt: next.attemptId }, since);
      await f.until("start", { attempt: next.attemptId }, since);
      const parent = { threadId: first.threadId, attemptId: next.attemptId };
      const opened = f.log.items.slice(since).filter((entry) => entry.event === "open");
      expect(opened).toHaveLength(1);
      expect(opened[0]?.setup?.workingDirectory).not.toBe(f.project.root?.realPath);

      const item = (instruction: string, checkout: "shared" | "isolated") => ({
        childCommandId: id(),
        projectId: f.project.id,
        instruction,
        checkout,
      });
      const receipts = accepted(
        await f.callTool(parent.attemptId, "launchChildren", {
          threadId: parent.threadId,
          mode: "delegate",
          items: [item("shares the project checkout", "shared"), item("gets its own", "isolated")],
        }),
        "childrenAccepted",
      ).items;
      expect(receipts.map((receipt) => receipt.kind)).toEqual(["accepted", "accepted"]);
      // Both children reach the executor, each in its own directory.
      const directories: (string | undefined)[] = [];
      for (const receipt of receipts) {
        if (receipt.kind !== "accepted") throw Error("Expected an accepted child");
        const round = f.read((db) => readRound(db, receipt.roundId));
        if (!round) throw Error("Missing child round");
        const session = await f.until("open", { attempt: round.attempt.attemptId });
        await f.until("start", { attempt: round.attempt.attemptId });
        directories.push(session.setup?.workingDirectory);
      }
      expect(directories[0]).toBe(f.project.root?.realPath);
      expect(new Set(directories).size).toBe(2);
    }),
  120000,
);

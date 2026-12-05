// Live cases 2; required groups ["1.", "2."]
import { expect, test } from "bun:test";
import { readRound, readThread } from "@kraka/environment";
import type { RequestResult } from "@kraka/protocol";
import { accepted } from "../fixtures/common/writer-fixture";
import { toolScenario, type ToolScenario } from "../fixtures/executor/executor-tools-scenario";
import { sealObservationMs } from "../fixtures/common/observation";

const gatedWriter = "gated-dispatch";
const settled = ["notDelivered", "uncertain", "interrupted", "endedEarly", "finished"];
const roundStepMs = sealObservationMs;

async function startTogether(f: ToolScenario, isolated: readonly boolean[]) {
  await f.control("holdDispatch");
  const started: Extract<RequestResult, { kind: "threadStarted" }>[] = [];
  for (const [index, own] of isolated.entries()) {
    const receipt = accepted(
      (
        await f.send("thread.start", {
          projectId: f.project.id,
          worktreeId: own ? crypto.randomUUID() : null,
          content: { text: `thread ${index + 1}`, references: [], attachments: [] },
        })
      ).receipt,
      "threadStarted",
    );
    await f.until("dispatchHeld", { id: receipt.threadId });
    started.push(receipt);
  }
  const phase = (roundId: string) => f.read((db) => readRound(db, roundId))?.attempt.phase;
  for (const thread of started) expect(phase(thread.roundId)?.kind).toBe("filed");
  const observers = await Promise.all(started.map((t) => f.device("owner", t.threadId)));
  const seen = (index: number, kinds: string[], label: string) => {
    const observer = observers[index],
      thread = started[index];
    if (!observer || !thread) throw Error("Missing thread " + index);
    const kind = () =>
      Object.values(observer.cache.read().rows).flatMap((r) =>
        r.row?.objectType === "round" && r.row.value.id === thread.roundId
          ? [r.row.value.attempt.phase.kind]
          : [],
      )[0] ?? "";
    return observer
      .until(() => kinds.includes(kind()), `thread ${index + 1} ${label}`, roundStepMs)
      .catch((cause) => {
        throw Error(
          `Thread ${index + 1} was not ${label} within ${roundStepMs} ms of ${step.name} (${Math.round(performance.now() - step.at)} ms ago). Threads now: ${JSON.stringify(states())}`,
          { cause },
        );
      });
  };
  let step = { name: "the start", at: performance.now() };
  const states = () =>
    started.map((thread, index) => {
      const rows = Object.values(observers[index]?.cache.read().rows ?? {});
      return {
        thread: index + 1,
        directory: isolated[index] ? "own worktree" : "shared checkout",
        saved: phase(thread.roundId) ?? null,
        observed:
          rows.flatMap((r) =>
            r.row?.objectType === "round" && r.row.value.id === thread.roundId
              ? [r.row.value.attempt.phase.kind]
              : [],
          )[0] ?? null,
        executor: f.log.items
          .filter((entry) => entry.attempt === thread.attemptId)
          .map((entry) => entry.event),
      };
    });
  await f.control("releaseDispatch");
  step = { name: "the release", at: performance.now() };

  await Promise.all(started.map((_, i) => seen(i, ["working", ...settled], "dispatched")));
  expect(started.map((t) => phase(t.roundId))).toMatchObject(
    started.map(() => ({ kind: "working" })),
  );
  const directories: (string | undefined)[] = [];
  for (const thread of started) {
    const opened = await f.until("open", { attempt: thread.attemptId });
    const row = f.read((db) => readThread(db, thread.threadId));
    expect(Boolean(row?.worktreeId)).toBe(isolated[started.indexOf(thread)] ?? false);
    directories.push(opened.setup?.workingDirectory);
  }
  expect(new Set(directories).size).toBe(new Set(isolated.map((own, i) => (own ? i : -1))).size);
  for (const [index, thread] of started.entries()) {
    await f.control("finish", { attempt: thread.attemptId, text: "done" });
    step = { name: `the end of thread ${index + 1}'s turn`, at: performance.now() };
    await seen(index, ["finished"], "finished");
  }
}

test(
  "1. two threads in their own worktrees start together on one executor instance",
  () => toolScenario((f) => startTogether(f, [true, true]), "", gatedWriter),
  120000,
);

test(
  "2. a thread in the shared checkout and one in its own worktree start together on one instance",
  () => toolScenario((f) => startTogether(f, [false, true]), "", gatedWriter),
  120000,
);

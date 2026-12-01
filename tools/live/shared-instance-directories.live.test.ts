// Live cases 2; required groups ["1.", "2."]
import { expect, test } from "bun:test";
import { join } from "node:path";
import { readRound, readThread } from "@kraka/environment";
import type { RequestResult } from "@kraka/protocol";
import { accepted } from "../fixtures/common/writer-fixture";
import { toolScenario, type ToolScenario } from "../fixtures/executor/executor-tools-scenario";
import { sealObservationMs } from "../fixtures/common/observation";

const gatedWriter = join(import.meta.dir, "../fixtures/executor/gated-dispatch-writer.ts");
const settled = ["notDelivered", "uncertain", "interrupted", "endedEarly", "finished"];
// Between its release and the executor's first event a round takes its checkpoint before the
// input is delivered, and between the executor's end and "finished" it takes the one after. The
// environment allows a capture 5,000 ms; on the Windows runners one took up to 2,773 ms with two
// threads capturing at once, and the rest of a dispatch about as long again. Each of these waits
// therefore gets the ordinary 4,500 ms observation margin plus one capture: 9,500 ms.
const roundStepMs = sealObservationMs;

/**
 * Starts one thread per entry on the project's one executor instance, each in the project
 * checkout or in a managed worktree of its own, holds every one just before its dispatch, and
 * releases them together. Every first round has to reach the executor and finish.
 */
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
    // An isolated thread arrives here only after its worktree has been prepared.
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
  // What each thread had reached when a wait gave up: the phase the environment saved, the phase
  // this device had been sent, and how far its executor session got.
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

  // Each round either starts working or settles without having started. Reading the saved phase
  // then shows which, with the reason the environment recorded.
  await Promise.all(started.map((_, i) => seen(i, ["working", ...settled], "dispatched")));
  expect(started.map((t) => phase(t.roundId))).toMatchObject(
    started.map(() => ({ kind: "working" })),
  );
  // Each executor session was opened in its own thread's directory.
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

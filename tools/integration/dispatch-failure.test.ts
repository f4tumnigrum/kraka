import { expect, test } from "bun:test";
import { join } from "node:path";
import { createReplayAdapter, parseReplayRecording } from "@kraka/adapter-replay";
import { startWriter } from "@kraka/daemon/testing";
import { accepted } from "../fixtures/common/writer-fixture";
import { configureLocalOwner } from "../fixtures/common/local-owner";
import { repositoryRoot } from "../fixtures/shared/repository";
import { connectLocalOwner } from "../fixtures/common/local-owner-client";
import { withState } from "../fixtures/shared/replay-process";
import { fixture, sampleRequest } from "../fixtures/replay/replay-launch";

test("a dispatch that fails before the input is claimed ends that round as not delivered", async () => {
  await withState(async (dir) => {
    const state = join(dir, "state");
    await configureLocalOwner(state);
    const recording = parseReplayRecording(await Bun.file(join(repositoryRoot, fixture)).text());
    let failures = 1;
    const logged: unknown[][] = [];
    const report = console.error;
    console.error = (...line: unknown[]) => logged.push(line);
    try {
      const writer = await startWriter(
        state,
        {
          adapter: createReplayAdapter(recording),
          modelId: recording.modelId,
          expectedText: recording.expectedText,
        },
        {
          probe: {
            async beforeDispatch() {
              if (failures-- > 0) throw Error("injected dispatch failure");
            },
          },
        },
      );
      if (writer.kind !== "ready") throw Error("Missing writer");
      try {
        const client = await connectLocalOwner(state, writer.instance);
        try {
          const project = accepted(
            (await client.send("project.register", { realPath: dir })).receipt,
            "projectRegistered",
          ).project;
          const first = accepted(
            (
              await client.send("thread.start", {
                projectId: project.id,
                worktreeId: null,
                content: sampleRequest.input,
              })
            ).receipt,
            "threadStarted",
          );
          // The failed round is settled, visibly, and the thread's next input is dispatched.
          const phase = async (roundId: string, kinds: string[]) => {
            const rounds = await client.subscribedRounds(first.threadId, (rows) =>
              rows.some((row) => row.id === roundId && kinds.includes(row.attempt.phase.kind)),
            );
            return rounds.find((row) => row.id === roundId)?.attempt.phase;
          };
          expect(await phase(first.roundId, ["notDelivered"])).toEqual({
            kind: "notDelivered",
            reason: "Dispatch failed before delivery",
            lateReceipt: null,
          });
          const next = accepted(
            (
              await client.send("input.send", {
                threadId: first.threadId,
                content: sampleRequest.input,
              })
            ).receipt,
            "inputScheduled",
          );
          expect((await phase(next.roundId, ["closing", "finished"]))?.kind).toMatch(
            /^(closing|finished)$/,
          );
        } finally {
          client.close();
        }
      } finally {
        await writer.close();
      }
    } finally {
      console.error = report;
    }
    // The writer log names the thread and round next to the error.
    const line = logged.find((entry) => entry[0] === "Dispatch failed before delivery");
    expect(line?.[1]).toMatchObject({ threadId: expect.any(String), roundId: expect.any(String) });
    expect(String(line?.[2])).toContain("injected dispatch failure");
  });
}, 60000);

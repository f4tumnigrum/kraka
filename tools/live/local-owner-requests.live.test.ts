// Live cases 1; required groups ["1."]
import { expect, test } from "bun:test";
import { inputHistory, readInstancePublication } from "@kraka/environment";
import { accepted } from "../fixtures/first-send";
import { connectFirstSend } from "../fixtures/first-send-client";
import { within } from "../fixtures/replay-process";
import { withSessionDaemon } from "../fixtures/session-transition-daemon";
import { input, rid, tid } from "../fixtures/transition-store";

test(
  "1. the local owner's first input to a forked thread reaches the executor",
  () =>
    withSessionDaemon(async (f) => {
      const { fork } = accepted(
        await f.client.rpc("thread.fork", { sourceThreadId: tid, sourceRoundId: rid }),
        "threadForked",
      );
      const child = fork.targetThreadId;
      const state = f.store.writer.stateDirectory;
      const publication = await readInstancePublication(state);
      if (!publication) throw Error("Missing writer publication");
      const owner = await connectFirstSend(state, publication);
      try {
        const filed = accepted(
          (await owner.send("input.send", { threadId: child, content: input })).receipt,
          "inputScheduled",
        );
        expect(filed.roundId).toBe(fork.firstRoundId);
        await within(
          f.waitForInput("alpha"),
          10000,
          `the fork's first input at the executor; round is ${JSON.stringify(inputHistory(f.store, child).rounds[0]?.attempt.phase)}`,
        );
      } finally {
        owner.close();
      }
      expect(
        accepted(
          await f.client.rpc("thread.readRelationships", { threadId: child }),
          "threadRelationships",
        ).fork?.state,
      ).toBe("consumed");
    }),
  60000,
);

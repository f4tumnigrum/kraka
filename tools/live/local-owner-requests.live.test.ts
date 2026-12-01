// Live cases 2; required groups ["1.", "2."]
import { expect, test } from "bun:test";
import { inputHistory, readInstancePublication, readThread } from "@kraka/environment";
import { accepted } from "../fixtures/common/first-send";
import { connectFirstSend } from "../fixtures/common/first-send-client";
import { within } from "../fixtures/shared/replay-process";
import { withSessionDaemon } from "../fixtures/session/session-transition-daemon";
import { input, rid, tid } from "../../packages/environment/testing/transition-store";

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

test(
  "2. project.repositorySource as the first request on a thread connection gets a definite answer",
  () =>
    withSessionDaemon(async (f) => {
      const projectId = readThread(f.store.db, tid)?.projectId;
      if (!projectId) throw Error("Missing fixture project");
      // Nothing on this connection has asked about the project yet.
      const receipt = await f.client.rpc("project.repositorySource", { projectId });
      expect(accepted(receipt, "repositorySource").source).toMatchObject({ projectId });
      expect(
        await f.client.rpc("project.repositorySource", { projectId: "not-registered" }),
      ).toMatchObject({ kind: "rejected", failure: { kind: "notFound" } });
    }),
  60000,
);

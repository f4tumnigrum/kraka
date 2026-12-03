import { expect, test } from "bun:test";
import { join } from "node:path";
import { createReplayAdapter, parseReplayRecording } from "@kraka/adapter-replay";
import { startWriter } from "@kraka/daemon/testing";
import { configureLocalOwner } from "../fixtures/common/local-owner";
import { connectLocalOwner } from "../fixtures/common/local-owner-client";
import { repositoryRoot } from "../fixtures/shared/repository";
import { withState } from "../fixtures/shared/replay-process";
import { fixture } from "../fixtures/replay/replay-launch";

test("the owner command socket refuses a method it does not serve and keeps the connection", async () => {
  await withState(async (dir) => {
    const state = join(dir, "state");
    await configureLocalOwner(state);
    const recording = parseReplayRecording(await Bun.file(join(repositoryRoot, fixture)).text());
    const writer = await startWriter(state, {
      adapter: createReplayAdapter(recording),
      modelId: recording.modelId,
      expectedText: recording.expectedText,
    });
    if (writer.kind !== "ready") throw Error("Missing writer");
    try {
      const client = await connectLocalOwner(state, writer.instance);
      try {
        const refused = await client.send("executor.recheck", { instanceId: null });
        expect(refused.receipt).toMatchObject({
          kind: "rejected",
          failure: { kind: "unsupported" },
        });
        const registered = await client.send("project.register", { realPath: dir });
        expect(registered.receipt.kind).toBe("accepted");
      } finally {
        client.close();
      }
    } finally {
      await writer.close();
    }
  });
}, 60_000);

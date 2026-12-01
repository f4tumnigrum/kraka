// Live cases 1; required groups ["1."]
// Live shell bash
import { expect, test } from "bun:test";
import { runCodexCase } from "../fixtures/codex/codex-resume";
import { accepted } from "../fixtures/common/writer-fixture";

test(
  "1. a Codex thread continues on its native session after the instance is reconfigured",
  () =>
    runCodexCase("ask", async (s) => {
      const first = await s.start("command");
      s.action(first.turn.handle, "finish");
      await s.updates.until((e) => e.kind === "round.ended" && e.attemptId === first.attemptId);

      const device = await s.replica(first.threadId);
      const preview = async () =>
        accepted(
          await device.rpc("thread.previewSession", {
            threadId: first.threadId,
            sourceRoundId: first.roundId,
            expectedBinding: {
              threadId: first.threadId,
              attemptId: first.attemptId,
              family: "codex",
              instanceId: s.f.registration.instanceId,
              nativeSessionId: first.turn.session,
              epoch: first.turn.epoch,
            },
            targetInstanceId: s.f.registration.instanceId,
            model: s.f.registration.model,
            proposedInput: { text: "command", references: [], attachments: [] },
          }),
          "sessionTransitionPreview",
        ).preview;
      const before = await preview();
      expect(before.kind).not.toBe("reject");

      // The fixture saved version 1. Renaming the instance saves version 2 and changes nothing
      // about where its sessions live or which account runs them.
      const renamed = structuredClone(s.f.registration);
      renamed.permission = { ceiling: "ask", selected: "ask" };
      renamed.displayName = "Renamed Codex";
      expect(
        String(accepted((await s.f.configure("1", renamed)).receipt, "executorConfigured").version),
      ).toBe("2");
      accepted((await s.f.refresh()).receipt, "executorRefreshed");
      // The continuation preview still offers the same plan on the same native session.
      expect((await preview()).kind).toBe(before.kind);

      let since = s.events.items.length;
      const second = accepted((await s.input(first.threadId, "command")).receipt, "inputScheduled");
      const live = await s.event("turn", since);
      expect(live.session).toBe(first.turn.session);
      s.action(live.handle, "finish");
      await s.updates.until((e) => e.kind === "round.ended" && e.attemptId === second.attemptId);

      // The same holds for a cold resume by the next writer.
      await s.restart();
      since = s.events.items.length;
      accepted((await s.input(first.threadId, "command")).receipt, "inputScheduled");
      const resumed = await s.event("turn", since);
      expect(resumed.session).toBe(first.turn.session);
      expect(resumed.handle).not.toBe(live.handle);
      s.action(resumed.handle, "finish");
    }),
  90000,
);

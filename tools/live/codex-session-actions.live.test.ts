// Live cases 3; exact names [
//   "1. Steer and switch policy (J-2.4, S-EXEC-006)",
//   "2. Fork and rewind at a known boundary (S-THREAD-033, S-EXEC-003)",
//   "3. Compact and clear on distinct deliveries (S-THREAD-029)"
// ]
// Live junit codex-session-actions.xml
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  advertise,
  nativeCalls,
  nativeHistory,
  sessionDevice,
  shareInstance,
} from "../fixtures/codex/codex-session-actions";
import { accepted } from "../fixtures/common/first-send";
import { commandId } from "../fixtures/common/paired-project";
import { readPart, settled } from "../fixtures/worktree/rollback";
import { address, finished, patchCase } from "../fixtures/worktree/round-patch";
import { dispatchObservationMs } from "../fixtures/common/observation";

const text = (value: string) => ({ text: value, attachments: [], references: [] });

test(
  "1. Steer and switch policy (J-2.4, S-EXEC-006)",
  () =>
    patchCase(async (s) => {
      const instance = await shareInstance(s, []);
      expect(instance.refreshed).toMatchObject({
        permissionChange: "nextTurn",
        snapshot: { permission: { selected: "ask" } },
      });
      // A peer without the optional methods still publishes all 46 rows, each with its own reason.
      const rows = Object.entries(instance.refreshed.snapshot?.matrix ?? {});
      expect(rows).toHaveLength(46);
      for (const [, row] of rows)
        if (row.kind !== "native") expect(row.reason.length).toBeGreaterThan(20);
      expect(instance.refreshed.snapshot?.matrix).toMatchObject({
        submitTextInput: { kind: "native" },
        steerCurrentRound: { kind: "native" },
        forkAtRound: { kind: "unsupported", reason: expect.stringContaining("thread/fork") },
        compactContext: { kind: "unsupported" },
        changePermissionDuringRun: { kind: "unsupported" },
        declareTerms: { kind: "unsupported" },
      });
      const first = await s.start("command");
      const device = await sessionDevice(s, first.threadId);
      try {
        s.action(first.turn.handle, "callback");
        const opened = await s.event("callback-opened");
        const todo = await device.todos.until((t) => t.state.kind === "open");
        // The steer names the turn that is actually running the tool.
        accepted(
          (
            await s.client.send("input.steer", {
              threadId: first.threadId,
              attemptId: first.attemptId,
              mode: "insertCurrent",
              content: text("add detail"),
            })
          ).receipt,
          "inputScheduled",
        );
        expect(await s.event("steered")).toMatchObject({
          root: first.turn.root,
          handle: first.turn.handle,
          input: [{ text: "add detail" }],
        });
        expect(
          (
            await device.rounds.until(
              (r) =>
                r.id === first.roundId &&
                r.steering?.some((m) => m.submission === "submitted") === true,
            )
          ).steering,
        ).toMatchObject([{ state: "pending", submission: "submitted" }]);
        // The model and policy change while the approval is still open.
        const model = { id: "other", options: { effort: "medium", serviceTier: "default" } };
        await instance.configure("2", {
          model,
          permission: { ceiling: "edits", selected: "edits" },
        });
        expect(await advertise(s, [])).toMatchObject({
          configurationVersion: "3",
          permissionChange: "nextTurn",
          snapshot: { permission: { ceiling: "edits", selected: "edits" } },
        });
        // The request issued earlier is answered on its own callback, under its own reviewer.
        expect(todo.state).toMatchObject({ route: { kind: "live", subject: "approval" } });
        accepted(
          await device.rpc("todo.decide", {
            threadId: first.threadId,
            todoRequestId: todo.id,
            decision: { kind: "approval", choiceKey: "accept", scope: "once", decision: "allow" },
          }),
          "todoAnswerStored",
        );
        expect(await s.event("reply-written")).toMatchObject({
          id: 4001,
          handle: opened.handle,
          epoch: 1,
          root: first.turn.root,
          result: { decision: "accept" },
        });
        s.action(first.turn.handle, "finish");
        await device.rounds.until(
          (r) => r.id === first.roundId && r.attempt.phase.kind === "finished",
        );
        expect(s.events.items.filter((e) => e.event === "opened")).toMatchObject([
          { model: "gpt-5.4", approvalPolicy: "untrusted", effort: "medium", serviceTier: null },
        ]);
        // The next turn opens with the new model, options and policy, as the boundary said.
        const since = s.events.items.length;
        const next = accepted(
          (await s.client.send("thread.start", { ...s.f.payload, content: text("command") }))
            .receipt,
          "threadStarted",
        );
        const turn = await s.event("turn", since);
        expect(await s.event("opened", since)).toMatchObject({
          handle: turn.handle,
          model: "other",
          effort: "medium",
          serviceTier: "default",
          approvalPolicy: "on-request",
          cwd: s.f.cwd,
        });
        expect(
          await s.updates.until(
            (e) => e.kind === "round.started" && e.attemptId === next.attemptId,
            0,
            dispatchObservationMs,
          ),
        ).toMatchObject({
          nativeRootTurnId: turn.root,
          selectedMode: "edits",
          effectiveMode: "edits",
          effectivePolicy: {
            approvalsReviewer: "user",
            approvalPolicy: "on-request",
            sandbox: { type: "workspaceWrite", networkAccess: false },
          },
        });
        s.action(turn.handle, "finish");
        await s.updates.until(
          (e) => e.kind === "round.ended" && e.attemptId === next.attemptId,
          0,
          dispatchObservationMs,
        );
        expect(nativeCalls(s, "turn/steer")).toHaveLength(1);
      } finally {
        await device.close();
      }
    }),
  90000,
);

test(
  "2. Fork and rewind at a known boundary (S-THREAD-033, S-EXEC-003)",
  () =>
    patchCase(async (s) => {
      const { refreshed } = await shareInstance(s, ["thread/fork", "thread/turns/list"]);
      expect(refreshed.snapshot?.matrix).toMatchObject({
        forkAtRound: { kind: "native" },
        rollbackRounds: { kind: "unsupported", reason: expect.stringContaining("thread/revert") },
      });
      const first = await s.start("command");
      const reader = await s.patchReader(first.threadId);
      s.action(first.turn.handle, "finish");
      await finished(reader, first.roundId);
      const rounds = [first.roundId],
        roots = [first.turn.root];
      const source = first.turn.session;
      for (const prompt of ["second turn", "third turn"]) {
        const since = s.events.items.length;
        const next = accepted((await s.input(first.threadId, prompt)).receipt, "inputScheduled");
        const turn = await s.event("turn", since);
        expect(turn.session).toBe(source);
        s.action(turn.handle, "finish");
        await finished(reader, next.roundId);
        rounds.push(next.roundId);
        roots.push(turn.root);
      }
      expect(nativeHistory(s, source).turns).toEqual(roots);

      // Fork the middle turn. The child keeps the first two turns and names its source.
      // A paired device sends the child's first input: the fork checks that author's access.
      const parent = await s.rollbackReader(first.threadId);
      const fork = accepted(
        await parent.rpc("thread.fork", {
          sourceThreadId: first.threadId,
          sourceRoundId: rounds[1]!,
        }),
        "threadForked",
      ).fork;
      const child = fork.targetThreadId;
      let since = s.events.items.length;
      const input = accepted(
        await parent.rpc("input.send", { threadId: child, content: text("command") }),
        "inputScheduled",
      );
      expect(input.roundId).toBe(fork.firstRoundId);
      const forked = await s.event("forked", since);
      const turn = await s.event("turn", since);
      expect(turn.session).toBe(String(forked.child));
      expect(turn.session).not.toBe(source);
      expect(nativeHistory(s, turn.session).turns).toEqual(roots.slice(0, 2));
      expect(nativeHistory(s, source).turns).toEqual(roots);
      expect(nativeCalls(s, "thread/fork")).toMatchObject([{ threadId: source }]);
      const device = await s.rollbackReader(child);
      expect(
        accepted(
          await device.rpc("thread.readRelationships", { threadId: child }),
          "threadRelationships",
        ).fork,
      ).toMatchObject({
        source: { threadId: first.threadId, roundId: rounds[1] },
        targetThreadId: child,
        state: "consumed",
      });
      const childReader = await s.patchReader(child);
      s.action(turn.handle, "finish");
      const done = await finished(childReader, input.roundId);
      expect(nativeHistory(s, turn.session).turns).toEqual([...roots.slice(0, 2), turn.root]);

      // The source binding is still usable after the fork.
      since = s.events.items.length;
      const again = accepted(
        (await s.input(first.threadId, "fourth turn")).receipt,
        "inputScheduled",
      );
      const fourth = await s.event("turn", since);
      expect(fourth.session).toBe(source);
      s.action(fourth.handle, "finish");
      await finished(reader, again.roundId);

      // A conversation-only rewind of the child. Without native support it is refused unsent.
      const sentinel = join(s.f.cwd, "sentinel.txt");
      writeFileSync(sentinel, "kept bytes");
      const target = {
        ...address(s, child),
        roundId: input.roundId,
        attemptId: done.round.attempt.attemptId,
        captureId: done.capture.id,
        boundary: "before",
      } as const;
      const preview = async () =>
        accepted(
          await device.rpc("checkpoint.previewRollback", { target, mode: "dialogue" }),
          "rollbackPreview",
        );
      expect(await preview()).toMatchObject({
        rewind: "unsupported",
        restoreFiles: false,
        maySubmit: false,
      });
      const refused = await device.rpc("checkpoint.rollbackDialogue", target, commandId());
      expect(refused).toMatchObject({ kind: "rejected", failure: { kind: "unsupported" } });
      expect(nativeCalls(s, "thread/revert")).toHaveLength(0);
      expect(nativeHistory(s, turn.session).turns).toHaveLength(3);

      const enabled = await advertise(s, ["thread/fork", "thread/turns/list", "thread/revert"]);
      expect(enabled.snapshot?.matrix.rollbackRounds).toEqual({ kind: "native" });
      expect(await preview()).toMatchObject({
        rewind: "verified",
        restoreFiles: false,
        maySubmit: true,
      });
      const id = commandId();
      since = s.events.items.length;
      accepted(await device.rpc("checkpoint.rollbackDialogue", target, id), "checkpointRollback");
      await settled(device, id, "dialogue", "succeeded");
      expect(await s.event("reverted", since)).toMatchObject({
        session: turn.session,
        beforeTurnId: turn.root,
      });
      const operation = { id, threadId: child };
      expect((await readPart(device, operation, "dialogue")).progress.dialogue).toMatchObject({
        kind: "succeeded",
      });
      expect((await readPart(device, operation, "files")).progress.files).toEqual({
        kind: "notRequested",
      });
      expect(readFileSync(sentinel, "utf8")).toBe("kept bytes");
      expect(nativeHistory(s, turn.session).turns).toEqual(roots.slice(0, 2));
      expect(nativeHistory(s, source).turns).toEqual([...roots, fourth.root]);
      expect(nativeCalls(s, "thread/revert")).toMatchObject([{ threadId: turn.session }]);
    }),
  120000,
);

test(
  "3. Compact and clear on distinct deliveries (S-THREAD-029)",
  () =>
    patchCase(async (s, barriers) => {
      const { refreshed } = await shareInstance(s, ["thread/compact/start"]);
      expect(refreshed.snapshot?.matrix).toMatchObject({
        compactContext: { kind: "native" },
        clearSession: { kind: "native" },
        reportTokenUsage: { kind: "native" },
      });
      const first = await s.start("command");
      const device = await sessionDevice(s, first.threadId),
        second = await sessionDevice(s, first.threadId);
      try {
        const compact = accepted(
          await device.rpc("thread.compact", { threadId: first.threadId, instructions: null }),
          "contextOperation",
        ).operation;
        expect(compact).toMatchObject({
          action: "compact",
          threadId: first.threadId,
          version: "1",
          state: { kind: "accepted" },
        });
        // The empty reply has arrived. The item completion and the maintenance turn end are held.
        expect(await s.event("compact-started")).toMatchObject({
          session: first.turn.session,
          root: first.turn.root,
        });
        const seen = (deliveryId: string, kind: string) =>
          second.operations.until((o) => o.deliveryId === deliveryId && o.state.kind === kind);
        expect(await seen(compact.deliveryId, "accepted")).toMatchObject({ version: "1" });
        // The turn ends without its item proof, so this delivery's outcome is unknown.
        s.action(first.turn.handle, "compact-turn-end");
        expect(await seen(compact.deliveryId, "unknown")).toMatchObject({ version: "2" });
        // Both terminal facts arrive late, then once more.
        s.action(first.turn.handle, "compact-proof");
        s.action(first.turn.handle, "compact-proof");
        const completed = await seen(compact.deliveryId, "completed");
        expect(completed).toMatchObject({
          version: "3",
          state: { acceptedAt: compact.state.acceptedAt, summary: null, firstKeptEntryId: null },
        });
        // A repeated snapshot replaces the last one. Counters are never summed.
        for (const action of ["usage-first", "usage-first", "usage-second"])
          s.action(first.turn.handle, action);
        s.action(first.turn.handle, "finish");
        await second.rounds.until(
          (r) => r.id === first.roundId && r.attempt.phase.kind === "finished",
        );
        const usage = accepted(
          await device.rpc("thread.readUsage", { threadId: first.threadId }),
          "threadUsage",
        );
        const counters = {
          uncachedInput: 120,
          cacheRead: 30,
          output: 50,
          reasoning: 5,
          total: 200,
        };
        expect(usage.buckets).toMatchObject([
          { scope: { kind: "round", roundId: first.roundId }, sourceId: first.turn.root, counters },
          { scope: { kind: "session" }, sourceId: first.turn.session, counters },
        ]);
        expect(usage.buckets.map((b) => [b.amount, b.priceSource])).toEqual([
          [null, "unknown"],
          [null, "unknown"],
        ]);
        expect(nativeCalls(s, "thread/compact/start")).toMatchObject([
          { threadId: first.turn.session },
        ]);
        expect(
          second.operations.items.filter((o) => o.deliveryId === compact.deliveryId).at(-1),
        ).toEqual(completed);
        // The compact kept its session. Instructions Codex cannot honor never reach the peer.
        let since = s.events.items.length;
        const kept = accepted((await s.input(first.threadId, "command")).receipt, "inputScheduled");
        const sameSession = await s.event("turn", since);
        expect(sameSession.session).toBe(first.turn.session);
        const custom = accepted(
          await device.rpc("thread.compact", {
            threadId: first.threadId,
            instructions: "keep the plan",
          }),
          "contextOperation",
        ).operation;
        expect(await seen(custom.deliveryId, "failed")).toMatchObject({
          version: "2",
          state: { reason: "unsupported" },
        });
        s.action(sameSession.handle, "finish");
        await second.rounds.until(
          (r) => r.id === kept.roundId && r.attempt.phase.kind === "finished",
        );
        expect(nativeCalls(s, "thread/compact/start")).toHaveLength(1);

        // Clear under a new command. Its fresh binding is held before the conditional write.
        writeFileSync(join(s.state, "hold-binding-commit"), "");
        since = s.events.items.length;
        const clear = accepted(
          await device.rpc("thread.clear", { threadId: first.threadId }),
          "contextOperation",
        ).operation;
        expect(clear).toMatchObject({ action: "clear", version: "1", state: { kind: "accepted" } });
        expect(clear.deliveryId).not.toBe(compact.deliveryId);
        const held = await barriers.bindingCommits.until((h) => h.deliveryId === clear.deliveryId);
        const fresh = await s.event("opened", since);
        expect(fresh.session).not.toBe(first.turn.session);
        expect(await seen(clear.deliveryId, "accepted")).toMatchObject({ version: "1" });
        expect(
          second.operations.items.some(
            (o) => o.deliveryId === clear.deliveryId && o.version !== "1",
          ),
        ).toBe(false);
        barriers.release(held.token);
        expect(await seen(clear.deliveryId, "completed")).toMatchObject({
          version: "2",
          state: { acceptedAt: clear.state.acceptedAt, nativeSessionId: fresh.session },
        });
        expect(nativeHistory(s, fresh.session).turns).toEqual([]);

        // The next input is a fresh-context round on that thread, in the original directory.
        since = s.events.items.length;
        const next = accepted((await s.input(first.threadId, "command")).receipt, "inputScheduled");
        const turn = await s.event("turn", since);
        expect(turn).toMatchObject({ session: fresh.session, inputs: 1 });
        expect(await s.event("resume-complete", since)).toMatchObject({
          session: fresh.session,
          cwd: s.f.cwd,
        });
        expect((await second.rounds.until((r) => r.id === next.roundId)).freshContext).toBe(true);
        s.action(turn.handle, "finish");
        await second.rounds.until(
          (r) => r.id === next.roundId && r.attempt.phase.kind === "finished",
        );
        expect(nativeHistory(s, fresh.session).turns).toEqual([turn.root]);
        // Earlier host rounds and the old native history are still there.
        expect((await s.client.readInputHistory(first.threadId)).rounds.map((r) => r.id)).toEqual(
          expect.arrayContaining([first.roundId, kept.roundId, next.roundId]),
        );
        expect(nativeHistory(s, first.turn.session).turns).toEqual([
          first.turn.root,
          sameSession.root,
        ]);
      } finally {
        await device.close();
        await second.close();
      }
    }),
  120000,
);

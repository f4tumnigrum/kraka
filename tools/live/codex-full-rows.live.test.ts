// Live cases 3; exact names [
//   "1. A tool call and an uploaded image reach Codex through the daemon (CAP-EXEC-021)",
//   "2. A newly chosen model opens the next turn, and its reasoning, plan and child work are kept",
//   "3. A plan Codex updates during a round is read back and found by its text (S-STATE-053)"
// ]
// Live junit codex-full-rows.xml
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import * as v from "valibot";
import { AttachmentIdSchema, EXECUTOR_TOOL_METHODS } from "@kraka/protocol";
import { fullActions } from "../fixtures/codex/codex-adapter-site";
import { sessionDevice, shareInstance } from "../fixtures/codex/codex-session-actions";
import { accepted } from "../fixtures/common/first-send";
import { patchCase } from "../fixtures/worktree/round-patch";

const text = (value: string) => ({ text: value, attachments: [], references: [] });
// The daemon's fixture registers no configuration directory, so the peer keeps its recorded home.
const actions = { ...fullActions, echoHome: false };
const png = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p2kAAAAASUVORK5CYII=",
    "base64",
  ),
);

test(
  "1. A tool call and an uploaded image reach Codex through the daemon (CAP-EXEC-021)",
  () =>
    patchCase(async (s) => {
      const { refreshed } = await shareInstance(s, actions);
      expect(refreshed.snapshot?.matrix).toMatchObject({
        provideTools: { kind: "native" },
        submitImageInput: { kind: "native" },
        submitFileInput: { kind: "substitute" },
        steerCurrentWithAttachments: { kind: "native" },
      });
      // The paired device starts the thread, so the tools are granted under a principal with access.
      const seed = await s.start("command");
      const starter = await sessionDevice(s, seed.threadId);
      s.action(seed.turn.handle, "finish");
      await starter.rounds.until(
        (r) => r.id === seed.roundId && r.attempt.phase.kind === "finished",
      );
      const begun = s.events.items.length;
      const started = accepted(
        await starter.rpc("thread.start", { ...s.f.payload, content: text("command") }),
        "threadStarted",
      );
      await starter.close();
      const first = { ...started, turn: await s.event("turn", begun) };
      // The new native thread declared the environment's tools under the experimental API.
      expect(await s.event("opened", begun)).toMatchObject({
        handle: first.turn.handle,
        dynamicTools: Object.keys(EXECUTOR_TOOL_METHODS),
      });
      const device = await sessionDevice(s, first.threadId, 3);
      try {
        const call = async (body: object) => {
          const since = s.events.items.length;
          s.action(first.turn.handle, "tool-call:" + JSON.stringify(body));
          const reply = await s.event("tool-replied", since);
          return v.parse(
            v.object({
              contentItems: v.tuple([v.object({ type: v.literal("inputText"), text: v.string() })]),
              success: v.boolean(),
            }),
            reply.result,
          );
        };
        // The executor reads its own checkout. The answer is the environment's receipt for that call.
        const commandId = crypto.randomUUID();
        const inspected = await call({
          tool: "inspectCheckout",
          arguments: { commandId, payload: { threadId: first.threadId } },
        });
        expect(inspected.success).toBe(true);
        expect(JSON.parse(inspected.contentItems[0].text)).toMatchObject({
          kind: "accepted",
          commandId,
        });
        // Another thread is outside this attempt's grant.
        const foreign = await call({
          tool: "inspectCheckout",
          arguments: {
            commandId: crypto.randomUUID(),
            payload: { threadId: crypto.randomUUID() },
          },
        });
        expect(foreign.success).toBe(false);
        expect(JSON.parse(foreign.contentItems[0].text)).toMatchObject({ kind: "rejected" });
        s.action(first.turn.handle, "finish");
        await device.rounds.until(
          (r) => r.id === first.roundId && r.attempt.phase.kind === "finished",
        );

        // An image uploaded for this thread is sent by the path the environment stored it under.
        const uploaded = await device.client.uploadAttachment({
          attachmentId: v.parse(AttachmentIdSchema, crypto.randomUUID()),
          target: { kind: "thread", threadId: first.threadId },
          mediaType: "image/png",
          bytes: png,
        });
        const since = s.events.items.length;
        const next = accepted(
          await device.rpc("input.send", {
            threadId: first.threadId,
            content: { text: "command", attachments: [uploaded.reference], references: [] },
          }),
          "inputScheduled",
        );
        const turn = await s.event("turn", since);
        const input = v.parse(
          v.tuple([
            v.object({ type: v.literal("text"), text: v.literal("command") }),
            v.object({ type: v.literal("localImage"), path: v.string() }),
          ]),
          turn.input,
        );
        expect(new Uint8Array(readFileSync(input[1].path))).toEqual(png);
        // The resumed thread keeps the tools its start declared.
        expect(await s.event("resume-complete", since)).toMatchObject({
          session: first.turn.session,
          dynamicTools: null,
        });
        s.action(turn.handle, "finish");
        await device.rounds.until(
          (r) => r.id === next.roundId && r.attempt.phase.kind === "finished",
        );

        // A file that is not an image is a substitute row. The daemon still dispatches it with
        // its carrier, and Codex is told the path the environment stored the bytes under.
        const bytes = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x00]);
        const file = await device.client.uploadAttachment({
          attachmentId: v.parse(AttachmentIdSchema, crypto.randomUUID()),
          target: { kind: "thread", threadId: first.threadId },
          mediaType: "application/pdf",
          bytes,
        });
        expect(file.reference.kind).toBe("file");
        const from = s.events.items.length;
        const third = accepted(
          await device.rpc("input.send", {
            threadId: first.threadId,
            content: { text: "command", attachments: [file.reference], references: [] },
          }),
          "inputScheduled",
        );
        const filed = await s.event("turn", from);
        const sent = v.parse(
          v.tuple([
            v.object({ type: v.literal("text"), text: v.literal("command") }),
            v.object({ type: v.literal("text"), text: v.string() }),
          ]),
          filed.input,
        );
        const named = /^Attached file (.+) \(application\/pdf, 10 bytes\)$/.exec(sent[1].text);
        expect(new Uint8Array(readFileSync(named?.[1] ?? ""))).toEqual(bytes);
        s.action(filed.handle, "finish");
        await device.rounds.until(
          (r) => r.id === third.roundId && r.attempt.phase.kind === "finished",
        );
      } finally {
        await device.close();
      }
    }),
  120000,
);

test(
  "2. A newly chosen model opens the next turn, and its reasoning, plan and child work are kept",
  () =>
    patchCase(async (s) => {
      const { refreshed } = await shareInstance(s, actions);
      expect(refreshed.snapshot?.matrix).toMatchObject({
        changeModel: { kind: "native" },
        setModelOptions: { kind: "native" },
        exposeReasoning: { kind: "native" },
        updatePlan: { kind: "native" },
        reportFileChanges: { kind: "native" },
        reportChildWork: { kind: "native" },
        classifyErrors: { kind: "native" },
        configureWorkspace: { kind: "native" },
        configureEnvironment: { kind: "native" },
        answerAfterDisconnect: { kind: "substitute" },
      });
      const first = await s.start("command");
      const device = await sessionDevice(s, first.threadId);
      try {
        s.action(first.turn.handle, "finish");
        await device.rounds.until(
          (r) => r.id === first.roundId && r.attempt.phase.kind === "finished",
        );
        // The same instance and account with another model resumes the saved native session.
        const model = { id: "other", options: { effort: "medium", serviceTier: "default" } };
        const preview = accepted(
          await device.rpc("thread.previewSession", {
            threadId: first.threadId,
            sourceRoundId: first.roundId,
            targetInstanceId: s.f.registration.instanceId,
            model,
            proposedInput: text("command"),
            expectedBinding: {
              family: "codex",
              instanceId: s.f.registration.instanceId,
              nativeSessionId: first.turn.session,
              epoch: 1,
              threadId: first.threadId,
              attemptId: first.attemptId,
            },
          }),
          "sessionTransitionPreview",
        ).preview;
        expect(preview).toMatchObject({
          kind: "resumeSession",
          nativeSessionId: first.turn.session,
          target: { model },
        });
        const since = s.events.items.length;
        accepted(
          await device.rpc("thread.switchSession", { previewId: preview.id }),
          "sessionSwitchAccepted",
        );
        expect(await s.event("resume-complete", since)).toMatchObject({
          session: first.turn.session,
          model: "other",
          effort: "medium",
          serviceTier: "default",
          cwd: s.f.cwd,
        });
        const turn = await s.event("turn", since);
        expect(turn.session).toBe(first.turn.session);
        const round = await device.rounds.until(
          (r) => r.id !== first.roundId && r.attempt.phase.kind === "working",
        );
        for (const action of ["reasoning", "plan", "file-change", "child:thread-child:completed"]) {
          const from = s.events.items.length;
          s.action(turn.handle, action);
          await s.event(action.split(":")[0] ?? action, from);
        }
        s.action(turn.handle, "finish");
        await device.rounds.until((r) => r.id === round.id && r.attempt.phase.kind === "finished");
        // The child was stored under the attempt whose root named it.
        const activity = accepted(
          await device.rpc("thread.readWorkflows", {
            threadId: first.threadId,
            attemptId: round.attempt.attemptId,
            afterRevision: null,
            waitMs: 0,
          }),
          "workflowActivity",
        );
        expect(activity.nativeTasks).toMatchObject([
          { taskId: "turn-of-thread-child", run: "thread-child", state: "completed" },
        ]);
        expect(activity.workflows).toEqual([]);
      } finally {
        await device.close();
      }
    }),
  120000,
);

test(
  "3. A plan Codex updates during a round is read back and found by its text (S-STATE-053)",
  () =>
    patchCase(async (s) => {
      const { refreshed } = await shareInstance(s, actions);
      expect(refreshed.snapshot?.matrix.updatePlan).toEqual({ kind: "native" });
      const first = await s.start("command");
      const device = await sessionDevice(s, first.threadId);
      try {
        const search = async (words: string) =>
          accepted(
            await device.rpc("thread.search", {
              query: { kind: "timeline", threadId: first.threadId, text: words },
              continuation: null,
            }),
            "threadSearch",
          ).page;
        const plans = (page: Awaited<ReturnType<typeof search>>) =>
          page.hits.flatMap((hit) =>
            hit.kind === "timeline" && hit.field === "plan" ? [hit] : [],
          );
        expect(plans(await search("Pick a color"))).toEqual([]);
        // The peer reports the plan, repeats it unchanged, then completes its second step.
        const from = s.events.items.length;
        s.action(first.turn.handle, "plan");
        await s.event("plan", from);
        s.action(first.turn.handle, "finish");
        await device.rounds.until(
          (r) => r.id === first.roundId && r.attempt.phase.kind === "finished",
        );

        // Any step's text finds the one plan of this attempt, on this thread.
        const found = await search("PICK a color");
        expect(found.coverage).toBe("complete");
        const [hit, ...others] = plans(found);
        if (!hit) throw Error("The plan was not found by its text");
        expect(others).toEqual([]);
        expect(hit).toMatchObject({
          // The searched text is the whole plan, one step per line, so one step is a part of it.
          quality: "substring",
          snippet: "Read the label\nPick a color\nWrite it down",
          locator: {
            kind: "plan",
            itemId: first.attemptId,
            sourceThreadId: first.threadId,
            viewingThreadId: first.threadId,
          },
        });
        expect(plans(await search("Write it down")).map((h) => h.locator)).toEqual([hit.locator]);
        expect(plans(await search("a step nobody planned"))).toEqual([]);

        // The hit opens at the position of the first report and carries the last list.
        const location = accepted(
          await device.rpc("thread.locateHit", { locator: hit.locator }),
          "threadHitLocated",
        ).location;
        if (location.kind !== "located" || location.item.kind !== "plan")
          throw Error("The plan hit did not open as a plan");
        expect(location.position).toBe(hit.locator.createdPosition);
        expect<unknown>(location.item.plan).toEqual({
          id: first.attemptId,
          threadId: first.threadId,
          roundId: first.roundId,
          // Steps are numbered by position. The repeat was no change, so two reports made two versions.
          items: [
            { id: "1", text: "Read the label", state: "complete" },
            { id: "2", text: "Pick a color", state: "complete" },
            { id: "3", text: "Write it down", state: "pending" },
          ],
          createdPosition: hit.locator.createdPosition,
          version: "2",
        });
        expect(hit.locator.observedVersion).toBe(location.item.plan.version);

        // A second round reports its own plan. The first one keeps its place and its content.
        const since = s.events.items.length;
        const next = accepted((await s.input(first.threadId, "command")).receipt, "inputScheduled");
        const turn = await s.event("turn", since);
        s.action(turn.handle, "plan");
        await s.event("plan", since);
        s.action(turn.handle, "finish");
        await device.rounds.until(
          (r) => r.id === next.roundId && r.attempt.phase.kind === "finished",
        );
        const both = plans(await search("Pick a color")).map((h) => h.locator);
        expect(both.map((l) => l.itemId)).toEqual([first.attemptId, next.attemptId]);
        expect(both[0]).toEqual(hit.locator);
        expect(BigInt(both[1]?.createdPosition ?? "0")).toBeGreaterThan(
          BigInt(hit.locator.createdPosition),
        );
      } finally {
        await device.close();
      }
    }),
  120000,
);

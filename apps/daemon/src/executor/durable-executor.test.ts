import { afterEach, describe, expect, test } from "bun:test";
import * as v from "valibot";
import { createReplayAdapter, parseReplayRecording } from "@kraka/adapter-replay";
import {
  bindExecutorAdapter,
  observeThreadContext,
  readMessage,
  replaceBinding,
  savedBinding,
  type AdapterEventPayload,
  type ExecutorFamily,
  type FamilyProbe,
  type RoundEnd,
} from "@kraka/environment";
import {
  AttemptIdSchema,
  CommandIdSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  NativeItemIdSchema,
  NativeRequestIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  ObjectVersionSchema,
  TIMELINE_DETAIL_MINOR,
  type RoundId,
  type ThreadId,
} from "@kraka/protocol";
import sample from "../../../../fixtures/executors/codex/basic-turn.jsonl" with { type: "text" };
import * as registered from "../executor-families/registry";
import { LiveContent, type LiveDelta } from "../connection/live-content";
import { AccountQuota } from "./account-quota";
import type { DispatchRequest } from "./executor-dispatch";
import { catalogWindowTokens } from "./executor-instances";
import { knownWindowTokens } from "./session-transitions";
import {
  dispatchSite,
  scriptedRoot,
  scriptedSession,
  tableChanges,
  type DispatchSite,
  type OwnFamily,
  type Script,
  type ScriptContext,
} from "../../testing/dispatch-script";

const { codex } = registered;
const TIMEOUT = 15000;
const item = (id: string) => v.parse(NativeItemIdSchema, id);
const request = (id: string) => v.parse(NativeRequestIdSchema, id);
const native = { kind: "native" } as const;

let site: DispatchSite | undefined;
afterEach(async () => {
  await site?.close();
  site = undefined;
}, TIMEOUT);
const here = () => {
  if (!site) throw Error("No site");
  return site;
};

const started = (c: ScriptContext): AdapterEventPayload => ({
  kind: "roundStarted",
  attemptId: c.attemptId,
  nativeRootTurnId: c.root,
  at: 10,
});
const ended = (
  c: ScriptContext,
  outcome: RoundEnd = { reason: "completed", nativeReason: null },
): AdapterEventPayload => ({
  kind: "roundEnded",
  attemptId: c.attemptId,
  nativeRootTurnId: c.root,
  endedAt: 20,
  endTimeEvidence: {
    source: "environmentObserved",
    executorEndedAt: null,
    environmentObservedAt: 20,
  },
  outcome,
});
const turn = {
  capture_intents: 1,
  capture_sources: 1,
  codex_bindings: 1,
  input_guarantees: 1,
  queues: 1,
  thread_session_changes: 1,
};
const noCapture = {
  capture_sources: 1,
  codex_bindings: 1,
  input_guarantees: 1,
  queues: 1,
  thread_session_changes: 1,
};
const unconfirmed = {
  kind: "executor.failed",
  reason: "unsafeToRetry",
  message: "Executor delivery outcome could not be confirmed",
};
const currentFor = (count: number) => {
  let calls = 0;
  return () => ++calls <= count;
};

type Options = {
  dispatch?: Parameters<DispatchSite["dispatch"]>[1];
  permission?: Parameters<typeof dispatchSite>[1];
  text?: string;
  before?: (made: DispatchSite, thread: { threadId: ThreadId; roundId: RoundId }) => unknown;
};
async function play(
  source: (Omit<Script, "base"> & { base?: ExecutorFamily }) | OwnFamily,
  options: Options = {},
) {
  const made = await dispatchSite(
    "family" in source ? source : { base: codex, ...source },
    options.permission,
  );
  site = made;
  const thread = await made.start(options.text);
  await options.before?.(made, thread);
  const before = made.tables();
  const emitted = await made.dispatch(thread, options.dispatch);
  return {
    site: made,
    thread,
    emitted,
    kinds: emitted.map((update) => update.kind),
    wrote: tableChanges(before, made.tables()),
    round: made.round(thread.roundId),
    phase: made.round(thread.roundId).attempt.phase,
  };
}
const timeline = (made: DispatchSite, threadId: ThreadId) =>
  made.store.sync
    .read(
      {
        threadId,
        environmentId: made.store.writer.environmentId,
        canRead: () => true,
        timelineItems: true,
        protocolMinor: TIMELINE_DETAIL_MINOR,
      },
      "visible",
    )
    .rows.flatMap(({ row }) => (row.objectType === "timelineItem" ? [row.value] : []));
const listedQuota = (made: DispatchSite, round: RoundId) =>
  made.store.db
    .query<{ quota: string | null }, [string]>(
      "SELECT json_extract(data,'$.quota') AS quota FROM list_attempts WHERE round=?",
    )
    .all(round)
    .map((row) => (row.quota === null ? null : JSON.parse(row.quota)));
const liveCount = (made: DispatchSite) => ({
  context: made.store.services.context.live.size,
  workflows: made.store.services.workflows.live.size,
  stops: made.stops.endpoints.size,
  force: made.store.services.forceStops.live.size,
  steers: made.steers.size,
});
const nothingLive = { context: 0, workflows: 0, stops: 0, force: 0, steers: 0 };
const withWorkflow: NonNullable<Script["declare"]> = (d) => ({
  ...d,
  childWork: "workflow",
  matrix: { ...d.matrix, stopRound: native, reportChildWork: native },
});
const observations = (made: DispatchSite) =>
  (made.rows("sync_rows", "payload") as { value: Record<string, unknown> }[])
    .map((row) => row.value)
    .filter((value) => value.kind === "executorObservation");

describe("each kind of event", () => {
  test(
    "E1 a recorded turn from the replay adapter: root, tool activity, content and end",
    async () => {
      const recording = parseReplayRecording(sample);
      const instance = {
        family: "replay" as const,
        instanceId: v.parse(ExecutorInstanceIdSchema, "replay"),
      };
      const declared = await createReplayAdapter().capabilities(instance);
      if (declared.kind !== "ok") throw Error("Missing replay declaration");
      const family: ExecutorFamily = {
        family: "replay",
        traits: {
          sessionPolicy: "reported",
          storedText: "final",
          failureText: "nativeReason",
          publishesPermissionChange: false,
        },
        supports: () => true,
        async probe(reg) {
          const probe: FamilyProbe = {
            declaration: declared.value,
            bindingContext: reg.instanceId,
            retryAt: Date.now() + 600_000,
            binaryVersion: null,
            models: null,
            compatibilityAdvisory: null,
            versionAdvisory: null,
            selectModel: () => ({ id: recording.modelId, options: {} }),
            refresh: async () => probe,
            driver: () => bindExecutorAdapter(instance, createReplayAdapter()),
          };
          return probe;
        },
      };
      const run = await play({ family, instance: "replay" }, { text: recording.expectedText });
      expect(run.kinds).toEqual([
        "assistant.delta",
        "assistant.delta",
        "assistant.final",
        "round.ended",
      ]);
      expect(run.emitted.at(-1)).toMatchObject({
        nativeRootTurnId: recording.nativeRootTurnId,
        outcome: "completed",
      });
      expect(run.wrote).toEqual({
        ...turn,
        messages: 1,
        sync_rows: 2,
        tool_activity_events: 3,
        tool_activity_parts: 7,
        tool_activity_sources: 1,
        tool_activity_versions: 3,
      });
      expect(run.site.messages(run.thread.roundId).map((m) => m.text)).toEqual([
        "The marker was amber.",
      ]);
      expect(run.phase).toMatchObject({
        kind: "closing",
        root: {
          id: recording.nativeRootTurnId,
          sessionId: recording.nativeSessionId,
          beganAt: recording.startedAt,
        },
        endedAt: recording.endedAt,
      });
    },
    TIMEOUT,
  );

  test(
    "E2 permissionApplied records the round's executor only for the selected mode",
    async () => {
      const applied = (mode: string) => (c: ScriptContext) => [
        started(c),
        {
          kind: "permissionApplied" as const,
          attemptId: c.attemptId,
          effectiveAt: "now" as const,
          toolId: null,
          mode,
          enforcement: "native" as const,
        },
        ended(c),
      ];
      const same = await play({ events: applied("ask") });
      expect(same.round.executor).toEqual({
        nativeSessionId: scriptedSession,
        selectedMode: "ask",
        supportedModes: ["ask"],
        enforcement: "native",
      });
      expect(same.kinds).toEqual(["round.ended"]);
      expect(same.wrote).toEqual(turn);
      await same.site.close();
      const other = await play({ events: applied("open") });
      expect(other.round.executor).toBeUndefined();
      expect(other.kinds).toEqual(["round.ended"]);
    },
    TIMEOUT,
  );

  test(
    "E3 quotaUpdated reaches the account's quota while the instance is current",
    async () => {
      const script = {
        probe: (probe: FamilyProbe) => ({ ...probe, quotaAccount: "account" }),
        events: (c: ScriptContext) => [
          started(c),
          {
            kind: "quotaUpdated" as const,
            attemptId: c.attemptId,
            account: "account",
            windows: [],
          },
          ended(c),
        ],
      };
      const quota = (made: DispatchSite) => new AccountQuota(made.store, made.instances);
      let made = await dispatchSite({ base: codex, ...script });
      site = made;
      let thread = await made.start();
      let before = made.tables();
      expect((await made.dispatch(thread, { quota: quota(made) })).map((u) => u.kind)).toEqual([
        "round.ended",
      ]);
      expect(tableChanges(before, made.tables())).toEqual({ ...turn, quota_sources: 1 });
      expect(made.rows("quota_sources")).toMatchObject([
        { source: { account: "account", instanceId: made.instance }, outcome: "success" },
      ]);
      await made.close();

      made = await dispatchSite({ base: codex, ...script });
      site = made;
      thread = await made.start();
      before = made.tables();
      await made.dispatch(thread);
      expect(tableChanges(before, made.tables())).toEqual(turn);
      await made.close();
      made = await dispatchSite({ base: codex, ...script });
      site = made;
      thread = await made.start();
      before = made.tables();
      await made.dispatch(thread, { quota: quota(made), isCurrent: currentFor(3) });
      expect(tableChanges(before, made.tables())).toEqual(turn);
    },
    TIMEOUT,
  );

  test(
    "E4 usageUpdated stores one record per source and reports each commit",
    async () => {
      const events = (c: ScriptContext) => {
        const usage: AdapterEventPayload = {
          kind: "usageUpdated",
          sourceId: "step-1",
          attemptId: c.attemptId,
          scope: "round",
          counters: { uncachedInput: 3 },
          cost: null,
          currency: null,
          priceSource: "unknown",
        };
        return [started(c), usage, usage, ended(c)];
      };
      const committed: [ThreadId, RoundId][] = [];
      const usageCommitted = (thread: ThreadId, round: RoundId) => committed.push([thread, round]);
      const run = await play({ events }, { dispatch: { usageCommitted, now: () => 1000 } });
      expect(run.wrote).toEqual({ ...turn, usage_records: 1, usage_versions: 1 });
      expect(run.site.store.services.accountUsage.usageVersion(run.thread.threadId)).toBe(1);
      expect(run.site.rows("usage_records")).toMatchObject([
        { sourceId: "step-1", observedAt: 1000, model: "test", counters: { uncachedInput: 3 } },
      ]);
      expect(committed).toEqual([
        [run.thread.threadId, run.thread.roundId],
        [run.thread.threadId, run.thread.roundId],
      ]);
      expect(run.kinds).toEqual(["round.ended"]);
      await run.site.close();

      committed.length = 0;
      const stale = await play(
        { events },
        { dispatch: { usageCommitted, isCurrent: currentFor(3) } },
      );
      expect(stale.wrote).toEqual(turn);
      expect(committed).toEqual([]);
    },
    TIMEOUT,
  );

  test(
    "E5 contextUpdated keeps how full the thread's context window is and where the window comes from",
    async () => {
      const events = (c: ScriptContext): AdapterEventPayload[] => [
        started(c),
        { kind: "contextUpdated", attemptId: c.attemptId, usedTokens: 1200 },
        { kind: "contextUpdated", attemptId: c.attemptId, usedTokens: 1200 },
        {
          kind: "contextUpdated",
          attemptId: c.attemptId,
          usedTokens: 4800,
          windowTokens: 200000,
        },
        { kind: "contextUpdated", attemptId: c.attemptId, usedTokens: 5000 },
        ended(c),
      ];
      const run = await play({ events }, { dispatch: { now: () => 1000 } });
      expect(run.wrote).toEqual({ ...turn, thread_contexts: 1 });
      expect(run.site.rows("thread_contexts")).toEqual([
        {
          threadId: run.thread.threadId,
          instanceId: run.site.instance,
          model: "test",
          usedTokens: 5000,
          windowTokens: 200000,
          windowSource: "reported",
          autoCompactAt: null,
          observedAt: 1000,
          version: "3",
        },
      ]);
      await run.site.close();

      const assumed = await play({
        events: (c) => [
          started(c),
          { kind: "contextUpdated", attemptId: c.attemptId, usedTokens: 1200 },
          ended(c),
        ],
      });
      expect(assumed.site.rows("thread_contexts")).toMatchObject([
        { usedTokens: 1200, windowTokens: 128000, windowSource: "estimated", version: "1" },
      ]);
      await assumed.site.close();

      const listed = await play({
        probe: (probe: FamilyProbe) => ({
          ...probe,
          models: {
            checkedAt: 1,
            models: [
              {
                id: "test",
                slug: "test",
                displayName: "Test",
                isDefault: true,
                options: {},
                contextWindowTokens: 64000,
              },
            ],
          },
        }),
        events: (c) => [
          started(c),
          { kind: "contextUpdated", attemptId: c.attemptId, usedTokens: 1200 },
          ended(c),
        ],
      });
      expect(listed.site.rows("thread_contexts")).toMatchObject([
        { usedTokens: 1200, windowTokens: 64000, windowSource: "catalog" },
      ]);
      const probe = { models: null };
      const model = { id: "test", options: {} };
      const known = (from: Parameters<typeof knownWindowTokens>[3]) =>
        knownWindowTokens(
          listed.site.store,
          listed.thread.threadId,
          listed.site.instance,
          from,
          model,
        );
      expect(known(probe)).toBeNull();
      observeThreadContext(listed.site.store, {
        threadId: listed.thread.threadId,
        instanceId: listed.site.instance,
        model: "test",
        windowTokens: 200000,
        observedAt: 5,
      });
      expect(known(probe)).toBe(200000);
      expect(
        knownWindowTokens(listed.site.store, listed.thread.threadId, listed.site.instance, probe, {
          id: "another",
          options: {},
        }),
      ).toBeNull();
      expect(
        catalogWindowTokens(
          {
            models: {
              checkedAt: 1,
              models: [
                {
                  id: "test",
                  slug: "test",
                  displayName: "Test",
                  isDefault: true,
                  options: {},
                  contextWindowTokens: 64000,
                },
              ],
            },
            sessionTransition: {
              account: "a",
              continuationKey: "k",
              handoff: true,
              modelChange: null,
              windowTokens: (asked) => (asked.id === "test" ? 32000 : null),
            },
          },
          model,
        ),
      ).toBe(32000);
      await listed.site.close();

      const stale = await play({ events }, { dispatch: { isCurrent: currentFor(3) } });
      expect(stale.wrote).toEqual(turn);
    },
    TIMEOUT,
  );

  test(
    "E6 childChanged becomes a workflow activity of the attempt",
    async () => {
      const run = await play({
        events: (c) => [
          started(c),
          {
            kind: "childChanged",
            attemptId: c.attemptId,
            childId: v.parse(NativeRootTurnIdSchema, "child-task"),
            parentId: c.root,
            origin: "nativeTask",
            state: "started",
          },
          ended(c),
        ],
      });
      expect(run.wrote).toEqual({ ...turn, workflow_activities: 1, workflow_revisions: 1 });
      expect(run.site.rows("workflow_activities")).toMatchObject([
        {
          threadId: run.thread.threadId,
          roundId: run.thread.roundId,
          taskId: "child-task",
          run: null,
          state: "active",
        },
      ]);
      expect(run.kinds).toEqual(["round.ended"]);
    },
    TIMEOUT,
  );

  test(
    "E7 deliveryReceived: an input receipt is evidence, a steer or answer receipt is not",
    async () => {
      const receipts = (kinds: ("input" | "steer" | "answer")[]) => (c: ScriptContext) => [
        started(c),
        ...kinds.map((kind): AdapterEventPayload => {
          if (!c.deliveryId) throw Error("Input not delivered");
          return {
            kind: "deliveryReceived",
            attemptId: c.attemptId,
            deliveryId: c.deliveryId,
            receipt:
              kind === "answer"
                ? { kind, sessionId: c.sessionId, requestId: request("request") }
                : { kind, sessionId: c.sessionId, itemId: item(`${kind}-item`) },
          };
        }),
        ended(c),
      ];
      const without = await play({ events: receipts(["steer", "answer"]) });
      expect(without.phase).toMatchObject({ kind: "closing", receipt: null });
      expect(without.wrote).toEqual(turn);
      await without.site.close();
      const withInput = await play({ events: receipts(["steer", "answer", "input"]) });
      expect(withInput.phase).toMatchObject({
        kind: "closing",
        receipt: { sessionId: scriptedSession, itemId: "input-item" },
      });
      expect(withInput.kinds).toEqual(["round.ended"]);
    },
    TIMEOUT,
  );

  test(
    "E8 roundStarted records the root, emits what the session view gives and puts up its endpoints",
    async () => {
      type Live = { stop: unknown; force: number; steers: number };
      const live: Live[] = [];
      const events = async function* (c: ScriptContext) {
        yield started(c);
        const made = here();
        const stop = made.stops.endpoints.get(c.attemptId);
        live.push({
          stop: stop?.root ?? null,
          force: made.store.services.forceStops.live.size,
          steers: made.steers.size,
        });
        if (stop) {
          expect(await stop.interrupt(v.parse(DeliveryIdSchema, crypto.randomUUID()))).toBe(false);
          await stop.inspect();
        }
        yield ended(c);
      };
      const view =
        (enforcement: "native" | "adapter"): NonNullable<Script["view"]> =>
        (c, setup) => ({
          update: (p, ids) =>
            p.kind === "roundStarted"
              ? {
                  kind: "round.started",
                  ...ids,
                  nativeSessionId: c.sessionId,
                  nativeRootTurnId: p.nativeRootTurnId,
                  startedAt: p.at,
                  selectedMode: setup.permission.selected,
                  effectiveMode: setup.permission.selected,
                  supportedModes: ["ask"],
                  enforcement,
                }
              : null,
        });
      const capable: NonNullable<Script["declare"]> = (d) => ({
        ...d,
        matrix: { ...d.matrix, stopRound: native, readHistory: native },
        steering: {
          ...d.steering,
          insertCurrent: { support: native, readReceipt: "yes", accepts: ["text"] },
        },
      });

      const enforced = await play({ events, view: view("native"), declare: capable });
      expect(enforced.kinds).toEqual(["round.started", "round.ended"]);
      expect(enforced.emitted[0]).toMatchObject({
        nativeSessionId: scriptedSession,
        nativeRootTurnId: scriptedRoot,
        startedAt: 10,
        enforcement: "native",
      });
      expect(enforced.phase).toMatchObject({
        root: { id: scriptedRoot, sessionId: scriptedSession, beganAt: 10 },
      });
      expect("toolPolicy" in (enforced.phase as { root: object }).root).toBe(false);
      expect(live).toEqual([{ stop: scriptedRoot, force: 1, steers: 1 }]);
      expect(enforced.site.log.commands.map((c) => `${c.kind}:${c.capability}`)).toEqual([
        "deliverInput:submitTextInput",
        "stop:stopRound",
        "nativeAction:readHistory",
      ]);
      expect(enforced.site.stops.endpoints.size).toBe(0);
      expect(enforced.site.store.services.forceStops.live.size).toBe(0);
      expect(enforced.site.steers.size).toBe(0);
      await enforced.site.close();

      const adapted = await play({ events, view: view("adapter") });
      expect(adapted.kinds).toEqual(["round.started", "round.ended"]);
      expect(adapted.phase).toMatchObject({
        root: {
          toolPolicy: {
            selectedMode: "ask",
            effectiveMode: "ask",
            supportedModes: ["ask"],
            enforcement: "adapter",
          },
        },
      });
      expect(live[1]).toEqual({ stop: null, force: 1, steers: 0 });
      await adapted.site.close();

      const silent = await play({ events });
      expect(silent.kinds).toEqual(["round.ended"]);
      expect(silent.wrote).toEqual(turn);
    },
    TIMEOUT,
  );

  test(
    "E9 toolActivity is stored once, emitted once, and a conflicting repeat fails the dispatch",
    async () => {
      const view: NonNullable<Script["view"]> = () => ({
        update: (p, ids) =>
          p.kind === "toolActivity"
            ? { kind: "tool.started", ...ids, callId: p.callId, command: "ls" }
            : null,
      });
      const activity = (c: ScriptContext, command: string) => ({
        envelope: { eventId: "call-started" },
        payload: {
          kind: "toolActivity" as const,
          attemptId: c.attemptId,
          callId: item("call"),
          phase: "started" as const,
          input: { command },
          output: null,
        },
      });
      const repeated = await play({
        view,
        events: (c) => [started(c), activity(c, "ls"), activity(c, "ls"), ended(c)],
      });
      expect(repeated.kinds).toEqual(["tool.started", "round.ended"]);
      expect(repeated.wrote).toEqual({
        ...turn,
        sync_rows: 1,
        tool_activity_events: 1,
        tool_activity_parts: 3,
        tool_activity_sources: 1,
        tool_activity_versions: 1,
      });
      await repeated.site.close();

      const conflicting = await play({
        view,
        events: (c) => [started(c), activity(c, "ls"), activity(c, "pwd"), ended(c)],
      });
      expect(conflicting.emitted).toMatchObject([{ kind: "tool.started" }, unconfirmed]);
      expect(conflicting.phase).toMatchObject({ kind: "unobserved", next: "inspectRoot" });
    },
    TIMEOUT,
  );

  test(
    "E10 planChanged replaces the attempt's whole plan",
    async () => {
      const run = await play({
        events: (c) => [
          started(c),
          {
            kind: "planChanged",
            attemptId: c.attemptId,
            items: [{ id: "a", text: "first", state: "pending" }],
          },
          {
            kind: "planChanged",
            attemptId: c.attemptId,
            items: [
              { id: "a", text: "first", state: "complete" },
              { id: "b", text: "second", state: "active" },
            ],
          },
          ended(c),
        ],
      });
      expect(run.wrote).toEqual({ ...turn, thread_plans: 1, sync_rows: 1 });
      const steps = [
        { id: "a", text: "first", state: "complete" },
        { id: "b", text: "second", state: "active" },
      ];
      expect(run.site.rows("thread_plans")).toMatchObject([
        { roundId: run.thread.roundId, items: steps },
      ]);
      const plans = timeline(run.site, run.thread.threadId).filter((i) => i.kind === "plan");
      expect(plans).toMatchObject([
        {
          kind: "plan",
          id: `plan-${run.round.attempt.attemptId}`,
          threadId: run.thread.threadId,
          roundId: run.thread.roundId,
          attemptId: run.round.attempt.attemptId,
          steps,
          version: "2",
        },
      ]);
      const [plan] = plans;
      if (plan?.kind !== "plan") throw Error("Missing plan item");
      expect(plan.updatedAt).toBeGreaterThanOrEqual(plan.createdAt);
      expect(run.kinds).toEqual(["round.ended"]);
    },
    TIMEOUT,
  );

  test(
    "E11 contentDelta: assistant parts are emitted and stored at their final text, reasoning becomes a timeline item",
    async () => {
      const part = (
        c: ScriptContext,
        id: string,
        role: "assistant" | "reasoning",
        text: string,
        finalText: string | null,
      ): AdapterEventPayload => ({
        kind: "contentDelta",
        attemptId: c.attemptId,
        itemId: item(id),
        role,
        text,
        finalText,
      });
      const liveContent = new LiveContent();
      const live: LiveDelta[] = [];
      const run = await play(
        {
          events: (c) => [
            started(c),
            part(c, "thought", "reasoning", "thin", null),
            part(c, "thought", "reasoning", "", "thinking"),
            part(c, "answer", "assistant", "par", null),
            part(c, "answer", "assistant", "t", null),
            part(c, "answer", "assistant", "", "whole"),
            ended(c),
          ],
        },
        {
          dispatch: { liveContent },
          before: (_made, thread) => {
            liveContent.subscribe(thread.threadId, (frame) => live.push(frame));
          },
        },
      );
      const address = {
        threadId: run.thread.threadId,
        roundId: run.thread.roundId,
        attemptId: run.round.attempt.attemptId,
      };
      expect(live).toEqual([
        {
          ...address,
          itemId: item("thought"),
          role: "reasoning",
          offset: 0,
          text: "thin",
          final: false,
        },
        {
          ...address,
          itemId: item("thought"),
          role: "reasoning",
          offset: 0,
          text: "thinking",
          final: true,
        },
        {
          ...address,
          itemId: item("answer"),
          role: "assistant",
          offset: 0,
          text: "par",
          final: false,
        },
        {
          ...address,
          itemId: item("answer"),
          role: "assistant",
          offset: 3,
          text: "t",
          final: false,
        },
        {
          ...address,
          itemId: item("answer"),
          role: "assistant",
          offset: 0,
          text: "whole",
          final: true,
        },
      ]);
      const late: LiveDelta[] = [];
      liveContent.subscribe(run.thread.threadId, (frame) => late.push(frame));
      expect(late).toEqual([]);
      expect(run.emitted).toMatchObject([
        { kind: "assistant.delta", itemId: "answer", text: "par" },
        { kind: "assistant.delta", itemId: "answer", text: "t" },
        { kind: "assistant.final", itemId: "answer", text: "whole" },
        { kind: "round.ended" },
      ]);
      const [message] = run.site.messages(run.thread.roundId);
      expect(run.site.messages(run.thread.roundId).map((m) => m.text)).toEqual(["whole"]);
      expect(message?.createdAt).toBeGreaterThan(0);
      expect(String(message?.nativeItemId)).toBe("answer");
      const person = readMessage(run.site.store.db, run.round.messageId);
      expect(person?.createdAt).toBeGreaterThan(0);
      expect(person && "nativeItemId" in person).toBe(false);
      expect(run.wrote).toEqual({ ...turn, messages: 1, sync_rows: 2 });
      expect(timeline(run.site, run.thread.threadId)).toMatchObject([
        {
          kind: "reasoning",
          threadId: run.thread.threadId,
          source: { itemId: "thought", sourceId: "thought", epoch: 1 },
          assignment: {
            kind: "attempt",
            attemptId: run.round.attempt.attemptId,
            relationship: { kind: "root" },
          },
          text: "thinking",
          state: "final",
          truncated: false,
          version: "1",
        },
      ]);
      expect(
        run.site.store.db
          .query<{ round: string | null }, []>(
            "SELECT round FROM sync_rows WHERE json_extract(key,'$[0]')='timelineItem'",
          )
          .all(),
      ).toEqual([{ round: run.thread.roundId }]);

      await run.site.close();
      const streamed = await play({
        base: { ...codex, traits: { ...codex.traits, storedText: "streamed" } },
        events: (c) => [
          started(c),
          part(c, "thought", "reasoning", "thin", null),
          part(c, "thought", "reasoning", "king", null),
          part(c, "aside", "reasoning", "never closed", null),
          part(c, "thought", "reasoning", "", "thinking."),
          part(c, "thought", "reasoning", "late", null),
          ended(c),
        ],
      });
      expect(streamed.kinds).toEqual(["round.ended"]);
      expect(
        timeline(streamed.site, streamed.thread.threadId)
          .flatMap((i) => (i.kind === "reasoning" ? [i] : []))
          .map(({ source, text, state }) => [source.itemId, text, state])
          .sort(),
      ).toEqual([
        ["aside", "never closed", "final"],
        ["thought", "thinking.", "final"],
      ]);
    },
    TIMEOUT,
  );

  test(
    "E12 roundEnded: completed, stopped and quota-limited ends",
    async () => {
      const revoked: number[] = [];
      const toolHost = {
        install: async () => () => revoked.push(revoked.length),
      } as unknown as NonNullable<DispatchRequest["toolHost"]>;
      const done = await play(
        { events: (c) => [started(c), ended(c)] },
        { dispatch: { toolHost } },
      );
      expect(done.kinds).toEqual(["round.ended"]);
      expect(done.emitted[0]).toMatchObject({ outcome: "completed", endedAt: 20 });
      expect(done.phase).toMatchObject({ kind: "closing", endedAt: 20, nativeReason: null });
      expect((done.phase as { captureId?: string }).captureId).toBeString();
      expect(done.wrote).toEqual(turn);
      expect(revoked).toEqual([0, 1]);
      expect(done.site.log.closed).toEqual(["finished"]);
      await done.site.close();

      const stopped = await play({
        events: (c) => [started(c), ended(c, { reason: "stopped", nativeReason: "interrupt" })],
      });
      expect(stopped.kinds).toEqual(["round.ended"]);
      expect(stopped.emitted[0]).toMatchObject({ outcome: "stopped" });
      expect(stopped.phase).toMatchObject({
        kind: "endedEarly",
        reason: "stopped",
        nativeReason: "interrupt",
      });
      expect(stopped.wrote).toEqual(noCapture);
      await stopped.site.close();

      const limited = await play({
        events: (c) => [
          started(c),
          ended(c, {
            reason: "failed",
            nativeReason: "limit",
            failure: { kind: "usageLimit", resetAt: 5000 },
          }),
        ],
      });
      expect(limited.emitted).toMatchObject([
        { kind: "executor.failed", reason: "usageLimit", message: "limit" },
        { kind: "round.ended", outcome: "failed" },
      ]);
      expect(limited.phase).toMatchObject({ kind: "endedEarly", reason: "failed" });
      expect(limited.wrote).toEqual({ ...noCapture, usage_versions: 1 });
      expect(listedQuota(limited.site, limited.thread.roundId)).toEqual([{ resetAt: 5000 }]);
    },
    TIMEOUT,
  );

  test(
    "E12 roundEnded of a delegated child returns its stored text to the parent",
    async () => {
      const made = await dispatchSite({
        base: codex,
        events: (c) => [
          started(c),
          {
            kind: "contentDelta",
            attemptId: c.attemptId,
            itemId: item("answer"),
            role: "assistant",
            text: "child ",
            finalText: null,
          },
          {
            kind: "contentDelta",
            attemptId: c.attemptId,
            itemId: item("answer"),
            role: "assistant",
            text: "result",
            finalText: null,
          },
          ended(c),
        ],
      });
      site = made;
      const parent = await made.start("parent input");
      const child = await made.start("child input");
      const record = {
        taskId: crypto.randomUUID(),
        parentThreadId: parent.threadId,
        parentRoundId: parent.roundId,
        childCommandId: v.parse(CommandIdSchema, crypto.randomUUID()),
        childThreadId: child.threadId,
        childRoundId: child.roundId,
        instanceId: made.instance,
        model: { id: "test", options: {} },
        requestedMode: "ask",
        effectiveMode: "ask",
        returnTransferId: crypto.randomUUID(),
        state: { kind: "working" },
      };
      made.store.db.run(
        "INSERT INTO delegated_children(task,transfer,parent,command,data) VALUES(?,?,?,?,?)",
        [
          record.taskId,
          record.returnTransferId,
          record.parentThreadId,
          record.childCommandId,
          JSON.stringify(record),
        ],
      );
      const before = made.tables();
      const emitted = await made.dispatch(child);
      expect(made.messages(child.roundId).map((m) => m.text)).toEqual(["child result"]);
      expect(emitted.map((u) => u.kind)).toEqual([
        "assistant.delta",
        "assistant.delta",
        "round.ended",
      ]);
      expect(made.rows("delegated_children")).toMatchObject([
        { state: { kind: "completed", result: "child result" } },
      ]);
      expect(made.rows("child_result_transfers")).toMatchObject([
        { result: "child result", parentThreadId: parent.threadId, state: { kind: "returned" } },
      ]);
      expect(tableChanges(before, made.tables())).toMatchObject({
        child_result_transfers: 1,
        parent_result_messages: 1,
      });
    },
    TIMEOUT,
  );

  test(
    "E13 a sessionObservation is recorded as it is read, before the input's write returns",
    async () => {
      const early: NonNullable<Script["early"]> = () => [
        {
          kind: "sessionObservation",
          sourceId: "observed",
          category: "other",
          redactedSummary: "summary",
          observedAt: 5,
        },
      ];
      const run = await play({ early, events: (c) => [started(c), ended(c)] });
      expect(run.wrote).toEqual({ ...turn, sync_rows: 1 });
      expect(observations(run.site)).toMatchObject([
        { redactedSummary: "summary", assignment: { kind: "session" } },
      ]);
      await run.site.close();

      const refused = await play({
        early,
        async invoke(command) {
          if (command.kind !== "deliverInput") return undefined;
          await Bun.sleep(20);
          return { kind: "rejected", reason: "operationRejected", message: "refused" };
        },
      });
      expect(refused.wrote).toEqual({ ...noCapture, sync_rows: 1 });
      expect(refused.emitted).toMatchObject([
        { kind: "executor.failed", reason: "operationRejected", message: "refused" },
      ]);
      expect(refused.phase).toEqual({ kind: "notDelivered", reason: "refused", lateReceipt: null });
    },
    TIMEOUT,
  );

  test(
    "E14 sessionLost ends the dispatch only when it carries the time it was observed",
    async () => {
      const exit = { kind: "unexpectedExit", code: 1, signal: null } as const;
      const afterRoot = await play({
        events: (c) => [started(c), { kind: "sessionLost", failure: exit, observedAt: 30 }],
      });
      expect(afterRoot.emitted).toMatchObject([
        { kind: "executor.failed", reason: "unexpectedExit", message: "Executor session lost" },
      ]);
      expect(afterRoot.phase).toMatchObject({ kind: "interrupted", observedAt: 30, failure: exit });
      await afterRoot.site.close();

      const beforeRoot = await play({
        events: () => [
          {
            kind: "sessionLost",
            failure: { kind: "transportError", message: "gone" },
            observedAt: 30,
          },
        ],
      });
      expect(beforeRoot.emitted).toMatchObject([
        {
          kind: "executor.failed",
          reason: "unsafeToRetry",
          message: "Executor session lost before root evidence",
        },
      ]);
      expect(beforeRoot.phase).toEqual({ kind: "uncertain", next: "inspectInput" });
      await beforeRoot.site.close();

      const untimed = await play({
        events: (c) => [started(c), { kind: "sessionLost", failure: exit }],
      });
      expect(untimed.emitted).toMatchObject([unconfirmed]);
      expect(untimed.phase).toMatchObject({ kind: "unobserved", next: "inspectRoot" });
      expect(listedQuota(untimed.site, untimed.thread.roundId)).toEqual([null]);
      await untimed.site.close();

      const limited = await play({
        events: (c) => [
          started(c),
          { kind: "sessionLost", failure: { kind: "usageLimit", resetAt: 7000 }, observedAt: 30 },
        ],
      });
      expect(limited.emitted).toMatchObject([unconfirmed]);
      expect(limited.phase).toMatchObject({ kind: "unobserved", next: "inspectRoot" });
      expect(listedQuota(limited.site, limited.thread.roundId)).toEqual([{ resetAt: 7000 }]);
    },
    TIMEOUT,
  );

  test(
    "E15 contextOperation settles the operation of this binding; one of another session fails the dispatch",
    async () => {
      const delivery = v.parse(DeliveryIdSchema, crypto.randomUUID());
      const run = await play({
        events: async function* (c) {
          yield started(c);
          const made = here();
          const threadId = made.round(roundOf(made)).threadId;
          const endpoint = made.store.services.context.live.get(threadId);
          if (!endpoint) throw Error("No live context endpoint");
          made.store.db.transaction(() =>
            made.store.sync.record([], {
              context: {
                action: "compact",
                threadId,
                deliveryId: delivery,
                version: v.parse(ObjectVersionSchema, "1"),
                state: { kind: "accepted", acceptedAt: 1 },
              },
            }),
          )();
          made.store.services.context.register(delivery, endpoint);
          yield {
            kind: "contextOperation",
            result: {
              action: "compact",
              threadId,
              deliveryId: delivery,
              state: { kind: "completed", completedAt: 2, summary: null, firstKeptEntryId: null },
            },
          };
          yield ended(c);
        },
      });
      expect(run.site.rows("sync_context_operations")).toMatchObject([
        { deliveryId: delivery, state: { kind: "completed", completedAt: 2 } },
      ]);
      expect(run.kinds).toEqual(["round.ended"]);
      expect(run.site.store.services.context.live.size).toBe(0);
      await run.site.close();

      const foreign = await play({
        events: (c) => [
          started(c),
          {
            envelope: { epoch: c.epoch + 1 },
            payload: {
              kind: "contextOperation",
              result: {
                action: "compact",
                threadId: here().round(roundOf(here())).threadId,
                deliveryId: delivery,
                state: { kind: "unknown", observedAt: 2 },
              },
            },
          },
          ended(c),
        ],
      });
      expect(foreign.emitted).toMatchObject([unconfirmed]);
      expect(foreign.phase).toMatchObject({ kind: "unobserved", next: "inspectRoot" });
    },
    TIMEOUT,
  );

  test(
    "E16 requestOpened opens a todo of the round and requestClosed ends it",
    async () => {
      const states: unknown[] = [];
      const run = await play({
        declare: (d) => ({ ...d, matrix: { ...d.matrix, answerApprovalChoices: native } }),
        events: async function* (c) {
          yield started(c);
          yield {
            kind: "requestOpened",
            attemptId: c.attemptId,
            requestId: request("question"),
            recovery: "liveOnly",
            body: { kind: "question", questions: [{ key: "title", text: "Title?", choices: [] }] },
          };
          yield {
            kind: "steerRead",
            attemptId: c.attemptId,
            messageId: here().round(roundOf(here())).messageId,
          };
          states.push(here().rows("todo_requests"));
          yield { kind: "requestClosed", attemptId: c.attemptId, requestId: request("question") };
          yield ended(c);
        },
      });
      expect(states).toMatchObject([
        [
          {
            roundId: run.thread.roundId,
            state: {
              kind: "open",
              route: { kind: "live", sessionId: scriptedSession, requestId: "question" },
            },
          },
        ],
      ]);
      expect(run.site.rows("todo_requests")).toMatchObject([
        { state: { kind: "expired", reason: "native request resolved" } },
      ]);
      expect(run.wrote).toEqual({ ...turn, sync_rows: 1, todo_requests: 1 });
      expect(run.kinds).toEqual(["round.ended"]);
    },
    TIMEOUT,
  );

  test(
    "E17 deliveryWritten of the attempt's own input changes nothing",
    async () => {
      const run = await play({
        events: (c) => {
          if (!c.deliveryId) throw Error("Input not delivered");
          return [
            started(c),
            { kind: "deliveryWritten", attemptId: c.attemptId, deliveryId: c.deliveryId, at: 15 },
            ended(c),
          ];
        },
      });
      expect(run.kinds).toEqual(["round.ended"]);
      expect(run.wrote).toEqual(turn);
      expect(run.phase).toMatchObject({ kind: "closing", receipt: null });
    },
    TIMEOUT,
  );

  test(
    "E18 fileChanged and sessionObservationLinked are recorded as activity, before a root or after",
    async () => {
      const changed = (c: ScriptContext, path: string): AdapterEventPayload => ({
        kind: "fileChanged",
        attemptId: c.attemptId,
        path,
        change: "modified",
        destination: null,
        patch: null,
      });
      const run = await play({
        early: () => [
          {
            envelope: { eventId: "observation-event" },
            payload: {
              kind: "sessionObservation",
              sourceId: "observed",
              category: "other",
              redactedSummary: "summary",
              observedAt: 5,
            },
          },
        ],
        events: (c) => [
          changed(c, "before-root.txt"),
          started(c),
          changed(c, "after-root.txt"),
          {
            kind: "sessionObservationLinked",
            attemptId: c.attemptId,
            observation: { eventId: "observation-event", sourceId: "observed" },
            relationship: { kind: "root", nativeRootTurnId: c.root },
          },
          ended(c),
        ],
      });
      expect(run.kinds).toEqual(["round.ended"]);
      expect(run.wrote).toEqual({ ...turn, sync_rows: 1, tool_activity_scoped_changes: 2 });
      expect(run.site.rows("tool_activity_scoped_changes")).toMatchObject([
        { path: "before-root.txt" },
        { path: "after-root.txt" },
      ]);
      expect(observations(run.site)).toMatchObject([
        {
          redactedSummary: "summary",
          assignment: { kind: "attempt", attemptId: run.round.attempt.attemptId },
        },
      ]);
    },
    TIMEOUT,
  );

  test(
    "E19 nativeActionCompleted names no attempt, so it fails the dispatch",
    async () => {
      const run = await play({
        events: (c) => {
          if (!c.deliveryId) throw Error("Input not delivered");
          return [
            started(c),
            {
              kind: "nativeActionCompleted",
              deliveryId: c.deliveryId,
              action: "fork",
              result: "completed",
              nativeRootTurnId: null,
            },
            ended(c),
          ];
        },
      });
      expect(run.emitted).toMatchObject([unconfirmed]);
      expect(run.phase).toMatchObject({ kind: "unobserved", next: "inspectRoot" });
      expect(run.wrote).toEqual(turn);
    },
    TIMEOUT,
  );

  test(
    "E20 an event of another attempt, another delivery or another session fails the dispatch",
    async () => {
      const plan = (c: ScriptContext): AdapterEventPayload => ({
        kind: "planChanged",
        attemptId: c.attemptId,
        items: [{ id: "a", text: "never stored", state: "pending" }],
      });
      const foreign: NonNullable<Script["events"]>[] = [
        (c) => [
          started(c),
          { ...plan(c), attemptId: v.parse(AttemptIdSchema, crypto.randomUUID()) },
          ended(c),
        ],
        (c) => [
          started(c),
          {
            kind: "deliveryReceived",
            attemptId: c.attemptId,
            deliveryId: v.parse(DeliveryIdSchema, crypto.randomUUID()),
            receipt: { kind: "input", sessionId: c.sessionId, itemId: item("input-item") },
          },
          ended(c),
        ],
        (c) => [
          started(c),
          {
            envelope: { sessionId: v.parse(NativeSessionIdSchema, "another-session") },
            payload: plan(c),
          },
          ended(c),
        ],
      ];
      for (const events of foreign) {
        const run = await play({ events });
        expect(run.emitted).toMatchObject([unconfirmed]);
        expect(run.phase).toMatchObject({
          kind: "unobserved",
          next: "inspectRoot",
          seen: { receipt: null },
        });
        expect(run.wrote).toEqual(turn);
        await run.site.close();
      }
    },
    TIMEOUT,
  );

  test(
    "E21 a stream that ends before its round fails the dispatch, with the session's own reason when it has one",
    async () => {
      const cut = await play({ events: (c) => [started(c)] });
      expect(cut.emitted).toMatchObject([unconfirmed]);
      expect(cut.phase).toMatchObject({
        kind: "unobserved",
        next: "inspectRoot",
        seen: { kind: "root", root: { id: scriptedRoot } },
      });
      expect(cut.site.log.closed).toEqual(["finished"]);
      await cut.site.close();

      const explained = await play({
        events: (c) => [started(c)],
        view: () => ({
          interrupted: () => ({ reason: "unexpectedExit", message: "Process gone" }),
        }),
      });
      expect(explained.emitted).toMatchObject([
        { kind: "executor.failed", reason: "unexpectedExit", message: "Process gone" },
      ]);
      expect(explained.phase).toMatchObject({ kind: "unobserved", next: "inspectRoot" });
    },
    TIMEOUT,
  );
});

function roundOf(made: DispatchSite) {
  const row = made.store.db
    .query<{ id: string }, []>("SELECT id FROM rounds ORDER BY rowid DESC LIMIT 1")
    .get();
  if (!row) throw Error("No round");
  return row.id as RoundId;
}

describe("each difference between the registered families", () => {
  const families = Object.entries(registered);
  const declared = ["acp", "antigravity", "opencode"];

  test(
    "F1 the session's policy is on the round before its input is delivered, for ACP, Antigravity and OpenCode only",
    async () => {
      for (const [name, base] of families) {
        let atDelivery: unknown = "not delivered";
        const run = await play({
          base,
          invoke(command) {
            if (command.kind === "deliverInput")
              atDelivery = here().round(roundOf(here())).executor ?? null;
            return undefined;
          },
          events: (c) => [started(c), ended(c)],
        });
        expect([name, atDelivery]).toEqual([
          name,
          declared.includes(base.family)
            ? {
                nativeSessionId: scriptedSession,
                selectedMode: "ask",
                supportedModes: ["ask"],
                enforcement: "adapter",
              }
            : null,
        ]);
        await run.site.close();
      }
    },
    TIMEOUT,
  );

  test(
    "F2 a part of the assistant's text that is not final is stored for ACP, Antigravity and OpenCode only",
    async () => {
      for (const [name, base] of families) {
        const run = await play({
          base,
          events: (c) => [
            started(c),
            {
              kind: "contentDelta",
              attemptId: c.attemptId,
              itemId: item("answer"),
              role: "assistant",
              text: "partial",
              finalText: null,
            },
            ended(c),
          ],
        });
        expect([name, run.site.messages(run.thread.roundId).map((m) => m.text)]).toEqual([
          name,
          declared.includes(base.family) ? ["partial"] : [],
        ]);
        expect(run.kinds).toEqual(["assistant.delta", "round.ended"]);
        await run.site.close();
      }
    },
    TIMEOUT,
  );

  test(
    "F3 a failure's own message is kept and shown for ACP and Antigravity only",
    async () => {
      const failing =
        (failure: Extract<RoundEnd, { reason: "failed" }>["failure"]) => (c: ScriptContext) => [
          started(c),
          ended(c, { reason: "failed", nativeReason: "native", failure }),
        ];
      for (const [name, base] of families) {
        const kept = base.family === "acp" || base.family === "antigravity";
        const worded = await play({
          base,
          events: failing({ kind: "operationRejected", message: "the failure's message" }),
        });
        expect([name, worded.emitted[0]]).toMatchObject([
          name,
          {
            kind: "executor.failed",
            reason: "operationRejected",
            message: kept ? "the failure's message" : "native",
          },
        ]);
        expect([name, (worded.phase as { failure?: unknown }).failure]).toEqual([
          name,
          kept ? { kind: "operationRejected", message: "the failure's message" } : undefined,
        ]);
        expect(worded.phase).toMatchObject({ kind: "endedEarly", nativeReason: "native" });
        await worded.site.close();

        const wordless = await play({
          base,
          events: failing({ kind: "usageLimit", resetAt: null }),
        });
        expect([name, wordless.emitted[0]]).toMatchObject([
          name,
          { kind: "executor.failed", reason: "usageLimit", message: "native" },
        ]);
        expect((wordless.phase as { failure?: unknown }).failure).toBeUndefined();
        await wordless.site.close();
      }
    },
    TIMEOUT,
  );
  test(
    "F6 the dispatcher goes by the traits a family declares, not by its name",
    async () => {
      const base: ExecutorFamily = { ...codex, traits: registered.acp.traits };
      let atDelivery: unknown = "not delivered";
      const run = await play({
        base,
        invoke(command) {
          if (command.kind === "deliverInput")
            atDelivery = here().round(roundOf(here())).executor ?? null;
          return undefined;
        },
        events: (c) => [
          started(c),
          {
            kind: "contentDelta",
            attemptId: c.attemptId,
            itemId: item("answer"),
            role: "assistant",
            text: "partial",
            finalText: null,
          },
          ended(c, {
            reason: "failed",
            nativeReason: "native",
            failure: { kind: "operationRejected", message: "the failure's message" },
          }),
        ],
      });
      expect(atDelivery).toMatchObject({
        nativeSessionId: scriptedSession,
        enforcement: "adapter",
      });
      expect(run.site.messages(run.thread.roundId).map((m) => m.text)).toEqual(["partial"]);
      expect(run.emitted[1]).toMatchObject({
        kind: "executor.failed",
        message: "the failure's message",
      });
      expect((run.phase as { failure?: unknown }).failure).toEqual({
        kind: "operationRejected",
        message: "the failure's message",
      });
    },
    TIMEOUT,
  );
});

describe("each way out of the preparation", () => {
  const failedWith = (reason: string, message: string | null) => [
    { kind: "executor.failed", reason, message },
  ];

  test(
    "P1 a round that is not waiting to be delivered is left alone, and a session offered for it is closed",
    async () => {
      const run = await play({ events: (c) => [started(c), ended(c)] });
      const opened = run.site.log.opened.length;
      const before = run.site.tables();
      expect(await run.site.dispatch(run.thread)).toEqual([]);
      expect(run.site.log.opened.length).toBe(opened);
      expect(tableChanges(before, run.site.tables())).toEqual({});

      const selected = await run.site.selection(run.thread.threadId);
      const session = await selected.probe.driver(1).open(null, run.round.attempt.attemptId, {
        workingDirectory: selected.cwd,
        additionalDirectories: [],
        environment: {},
        model: selected.model,
        permission: selected.sessionPermission,
      });
      if (session.kind !== "ok") throw Error("Session refused");
      run.site.log.closed.length = 0;
      expect(await run.site.dispatch(run.thread, { resumed: session.value })).toEqual([]);
      expect(run.site.log.closed).toEqual(["restart"]);
    },
    TIMEOUT,
  );

  test(
    "P2 an instance that changed, or an abort, before a session is opened: not delivered",
    async () => {
      const stale = await play({}, { dispatch: { isCurrent: () => false } });
      expect(stale.emitted).toMatchObject(
        failedWith("invalidState", "Project directory or instance changed"),
      );
      expect(stale.phase).toEqual({
        kind: "notDelivered",
        reason: "Project directory or instance changed",
        lateReceipt: null,
      });
      expect(stale.site.log.opened).toEqual([]);
      expect(stale.wrote).toEqual({ queues: 1 });
      await stale.site.close();

      const controller = new AbortController();
      controller.abort();
      const aborted = await play({}, { dispatch: { signal: controller.signal } });
      expect(aborted.emitted).toMatchObject(
        failedWith("invalidState", "Project directory or instance changed"),
      );
      expect(aborted.site.log.opened).toEqual([]);
    },
    TIMEOUT,
  );

  test(
    "P3 a saved binding of another account, history or directory: not delivered, nothing opened",
    async () => {
      const run = await play(
        {},
        {
          before(made, thread) {
            const stored = replaceBinding(made.store, null, {
              family: codex.family,
              instanceId: made.instance,
              nativeSessionId: scriptedSession,
              attemptId: v.parse(AttemptIdSchema, crypto.randomUUID()),
              threadId: thread.threadId,
              epoch: 1,
              context: "another context",
            });
            if (!stored) throw Error("Binding not stored");
          },
        },
      );
      expect(run.emitted).toMatchObject(
        failedWith("invalidState", "Saved executor account, history or directory changed"),
      );
      expect(run.phase).toMatchObject({ kind: "notDelivered" });
      expect(run.site.log.opened).toEqual([]);
    },
    TIMEOUT,
  );

  test(
    "P4 a frozen session of another instance, with no saved binding: not delivered, nothing opened",
    async () => {
      const first = await play({ events: (c) => [started(c), ended(c)] });
      const frozen = first.site.store.db
        .query<{ frozen: string }, []>("SELECT frozen FROM deliveries WHERE frozen IS NOT NULL")
        .get();
      if (!frozen) throw Error("No frozen delivery");
      const legacy = JSON.parse(frozen.frozen);
      legacy.target.instanceId = "another-instance";
      const next = await first.site.start("second thread");
      first.site.store.db.run("INSERT INTO deliveries(id,round,pending,frozen) VALUES(?,?,0,?)", [
        crypto.randomUUID(),
        next.roundId,
        JSON.stringify(legacy),
      ]);
      const opened = first.site.log.opened.length;
      expect(await first.site.dispatch(next)).toMatchObject(
        failedWith("invalidState", "Saved executor changed"),
      );
      expect(first.site.round(next.roundId).attempt.phase).toMatchObject({ kind: "notDelivered" });
      expect(first.site.log.opened.length).toBe(opened);
    },
    TIMEOUT,
  );

  test(
    "P5 a session the adapter refuses to open: not delivered, with the adapter's reason",
    async () => {
      const run = await play({
        open: () => ({ kind: "rejected", reason: "unsupported", message: "Incompatible settings" }),
      });
      expect(run.emitted).toMatchObject(failedWith("unsupported", "Incompatible settings"));
      expect(run.phase).toEqual({
        kind: "notDelivered",
        reason: "Incompatible settings",
        lateReceipt: null,
      });
      expect(run.site.log.closed).toEqual([]);
      expect(run.wrote).toEqual({ queues: 1 });
    },
    TIMEOUT,
  );

  test(
    "P6 a session without a native ID, or under an unexpected epoch: not delivered, session closed",
    async () => {
      for (const opened of [
        { nativeSessionId: null, epoch: 1 },
        { nativeSessionId: scriptedSession, epoch: 5 },
      ]) {
        const run = await play({ open: () => ({ kind: "ok", value: opened }) });
        expect(run.emitted).toMatchObject(failedWith("invalidState", "Session binding changed"));
        expect(run.phase).toMatchObject({
          kind: "notDelivered",
          reason: "Session binding changed",
        });
        expect(run.site.log.closed).toEqual(["finished"]);
        expect(run.site.log.commands).toEqual([]);
        expect(savedBinding(run.site.store, run.thread.threadId)).toBeNull();
        await run.site.close();
      }
    },
    TIMEOUT,
  );

  test(
    "P7 an attachment that can no longer be read: not delivered",
    async () => {
      const run = await play(
        { declare: (d) => ({ ...d, matrix: { ...d.matrix, submitFileInput: native } }) },
        {
          before(made, thread) {
            const messageId = made.round(thread.roundId).messageId;
            made.store.db.run(
              "UPDATE messages SET data=json_set(data,'$.attachments',json(?)) WHERE id=?",
              [
                JSON.stringify([{ kind: "file", id: crypto.randomUUID(), version: "1" }]),
                messageId,
              ],
            );
          },
        },
      );
      expect(run.emitted).toMatchObject(
        failedWith("invalidState", "Attachment is no longer available"),
      );
      expect(run.phase).toMatchObject({ kind: "notDelivered" });
      expect(run.site.log.commands).toEqual([]);
      expect(run.site.log.closed).toEqual(["finished"]);
    },
    TIMEOUT,
  );

  test(
    "P8 an executor that takes no text input natively: not delivered as unsupported",
    async () => {
      const run = await play({
        declare: (d) => ({
          ...d,
          matrix: {
            ...d.matrix,
            submitTextInput: { kind: "substitute", reason: "Sent another way" },
          },
        }),
      });
      expect(run.emitted).toMatchObject(failedWith("unsupported", null));
      expect(run.phase).toEqual({ kind: "notDelivered", reason: "unsupported", lateReceipt: null });
      expect(run.site.log.commands).toEqual([]);
    },
    TIMEOUT,
  );

  test(
    "P9 a binding saved by someone else while the session opened: nothing claimed, nothing emitted",
    async () => {
      const run = await play({
        open({ epoch }) {
          const made = here();
          const threadId = made.round(roundOf(made)).threadId;
          replaceBinding(made.store, null, {
            family: codex.family,
            instanceId: made.instance,
            nativeSessionId: scriptedSession,
            attemptId: v.parse(AttemptIdSchema, crypto.randomUUID()),
            threadId,
            epoch: 1,
            context: made.instance,
          });
          return { kind: "ok", value: { nativeSessionId: scriptedSession, epoch } };
        },
      });
      expect(run.emitted).toEqual([]);
      expect(run.phase).toMatchObject({ kind: "filed", gate: "eligible" });
      expect(run.site.log.commands).toEqual([]);
      expect(run.site.log.closed).toEqual(["finished"]);
    },
    TIMEOUT,
  );

  test(
    "P10 a session still running the attempt's root continues it: nothing claimed, no input written again",
    async () => {
      let sessions = 0;
      const run = await play({
        early: (c) => (++sessions === 2 ? [ended(c)] : []),
        events: (c) => [started(c)],
      });
      expect(run.phase).toMatchObject({ kind: "unobserved", seen: { kind: "root" } });
      const selected = await run.site.selection(run.thread.threadId);
      const session = await selected.probe
        .driver(0)
        .open(scriptedSession, run.round.attempt.attemptId, {
          workingDirectory: selected.cwd,
          additionalDirectories: [],
          environment: {},
          model: selected.model,
          permission: selected.sessionPermission,
        });
      if (session.kind !== "ok") throw Error("Session refused");
      const commands = run.site.log.commands.length;
      const emitted = await run.site.dispatch(run.thread, { resumed: session.value });
      expect(emitted.map((u) => u.kind)).toEqual(["round.ended"]);
      expect(run.site.round(run.thread.roundId).attempt.phase).toMatchObject({
        kind: "closing",
        root: { id: scriptedRoot },
      });
      expect(run.site.log.commands.length).toBe(commands);
    },
    TIMEOUT,
  );

  test(
    "P11 an abort while tools are installed: the session is shut down and the round is not delivered",
    async () => {
      const controller = new AbortController();
      let revoked = 0;
      const toolHost = {
        async install() {
          controller.abort();
          return () => revoked++;
        },
      } as unknown as NonNullable<DispatchRequest["toolHost"]>;
      const run = await play(
        { declare: withWorkflow },
        { dispatch: { signal: controller.signal, toolHost } },
      );
      expect(run.emitted).toMatchObject([{ kind: "executor.failed", reason: "unsafeToRetry" }]);
      expect(liveCount(run.site)).toEqual(nothingLive);
      expect(run.site.log.commands).toEqual([]);
      expect(run.site.log.closed).toEqual(["shutdown"]);
      expect(revoked).toBe(1);
      expect(run.phase).toMatchObject({ kind: "uncertain" });
    },
    TIMEOUT,
  );

  test(
    "P12 an instance that changed after the claim and before the write: nothing written",
    async () => {
      const run = await play({}, { dispatch: { isCurrent: currentFor(2) } });
      expect(run.emitted).toMatchObject(
        failedWith("invalidState", "Directory changed before delivery"),
      );
      expect(run.site.log.commands).toEqual([]);
      expect(run.site.log.closed).toEqual(["finished"]);
      expect(run.phase).toMatchObject({ kind: "notDelivered" });
    },
    TIMEOUT,
  );

  test(
    "P13 an input the executor refuses: not delivered, and a usage limit is noted on the round",
    async () => {
      const run = await play({
        invoke: (command) =>
          command.kind === "deliverInput"
            ? { kind: "rejected", reason: "usageLimited", message: "Limit reached", resetAt: 9000 }
            : undefined,
      });
      expect(run.emitted).toMatchObject(failedWith("usageLimited", "Limit reached"));
      expect(run.phase).toEqual({
        kind: "notDelivered",
        reason: "Limit reached",
        lateReceipt: null,
      });
      expect(run.wrote).toEqual({ ...noCapture, usage_versions: 1 });
      expect(run.site.log.closed).toEqual(["finished"]);
      expect(listedQuota(run.site, run.thread.roundId)).toEqual([{ resetAt: 9000 }]);
    },
    TIMEOUT,
  );

  test(
    "P14 an input the executor's own service handled: recorded as handled, nothing emitted",
    async () => {
      const run = await play({
        invoke: (command) =>
          command.kind === "deliverInput"
            ? { kind: "ok", value: { kind: "service", result: { disposition: "handled" } } }
            : undefined,
      });
      expect(run.emitted).toEqual([]);
      expect(run.phase).toMatchObject({ kind: "handled" });
      expect(run.site.log.closed).toEqual(["finished"]);
    },
    TIMEOUT,
  );

  test(
    "P15 a write confirmed for another delivery: the outcome is unconfirmed",
    async () => {
      const atWrite: unknown[] = [];
      const run = await play({
        declare: withWorkflow,
        invoke(command) {
          if (command.kind !== "deliverInput") return undefined;
          atWrite.push(liveCount(here()));
          return {
            kind: "ok",
            value: {
              kind: "written",
              deliveryId: v.parse(DeliveryIdSchema, crypto.randomUUID()),
            },
          };
        },
      });
      expect(atWrite).toEqual([{ ...nothingLive, context: 1, workflows: 1 }]);
      expect(liveCount(run.site)).toEqual(nothingLive);
      expect(run.emitted).toMatchObject([unconfirmed]);
      expect(run.phase).toEqual({ kind: "uncertain", next: "inspectInput" });
    },
    TIMEOUT,
  );

  test(
    "P16 a root the session names before any event can be stopped as soon as the input is written",
    async () => {
      const seen: unknown[] = [];
      const run = await play({
        declare: (d) => ({ ...d, matrix: { ...d.matrix, stopRound: native } }),
        view: (c) => ({ pendingRoot: () => c.root }),
        events: async function* (c) {
          await Bun.sleep(0);
          const endpoint = here().stops.endpoints.get(c.attemptId);
          seen.push(endpoint?.root ?? null);
          expect(await endpoint?.interrupt(v.parse(DeliveryIdSchema, crypto.randomUUID()))).toBe(
            false,
          );
          yield ended(c);
        },
      });
      expect(seen).toEqual([scriptedRoot]);
      expect(run.site.log.commands.map((c) => c.kind)).toEqual(["deliverInput", "stop"]);
      expect(run.site.stops.endpoints.size).toBe(0);
      expect(run.kinds).toEqual(["round.ended"]);
    },
    TIMEOUT,
  );

  test(
    "P17 what is put up for a live session is taken down when its dispatch ends",
    async () => {
      const live: Record<string, number>[] = [];
      const run = await play({
        declare: (d) => ({
          ...d,
          childWork: "workflow",
          matrix: { ...d.matrix, stopRound: native, reportChildWork: native },
          steering: {
            ...d.steering,
            insertCurrent: { support: native, readReceipt: "yes", accepts: ["text"] },
          },
        }),
        events: async function* (c) {
          yield started(c);
          live.push(liveCount(here()));
        },
      });
      expect(live).toEqual([{ context: 1, workflows: 1, stops: 1, force: 1, steers: 1 }]);
      expect(liveCount(run.site)).toEqual({
        context: 0,
        workflows: 0,
        stops: 0,
        force: 0,
        steers: 0,
      });
      expect(run.emitted).toMatchObject([unconfirmed]);
    },
    TIMEOUT,
  );

  test(
    "P18 an abort while events are read: the tool grant is taken back and the session shut down",
    async () => {
      const controller = new AbortController();
      let revoked = 0;
      const toolHost = {
        install: async () => () => revoked++,
      } as unknown as NonNullable<DispatchRequest["toolHost"]>;
      const run = await play(
        {
          events: async function* (c) {
            yield started(c);
            controller.abort();
            await c.closed;
          },
        },
        { dispatch: { signal: controller.signal, toolHost } },
      );
      expect(run.site.log.closed).toEqual(["shutdown"]);
      expect(revoked).toBe(2);
      expect(run.emitted).toMatchObject([unconfirmed]);
      expect(run.phase).toMatchObject({ kind: "unobserved", next: "inspectRoot" });
    },
    TIMEOUT,
  );
  test(
    "P19 at the end, an unsettled compaction is closed before the session's open todos",
    async () => {
      const delivery = v.parse(DeliveryIdSchema, crypto.randomUUID());
      const run = await play({
        declare: (d) => ({ ...d, matrix: { ...d.matrix, answerApprovalChoices: native } }),
        events: async function* (c) {
          yield started(c);
          const made = here();
          const threadId = made.round(roundOf(made)).threadId;
          const endpoint = made.store.services.context.live.get(threadId);
          if (!endpoint) throw Error("No live context endpoint");
          made.store.db.transaction(() =>
            made.store.sync.record([], {
              context: {
                action: "compact",
                threadId,
                deliveryId: delivery,
                version: v.parse(ObjectVersionSchema, "1"),
                state: { kind: "accepted", acceptedAt: 1 },
              },
            }),
          )();
          made.store.services.context.register(delivery, endpoint);
          yield {
            kind: "requestOpened",
            attemptId: c.attemptId,
            requestId: request("question"),
            recovery: "liveOnly",
            body: { kind: "question", questions: [{ key: "title", text: "Title?", choices: [] }] },
          };
          yield {
            kind: "steerRead",
            attemptId: c.attemptId,
            messageId: made.round(roundOf(made)).messageId,
          };
        },
      });
      expect(run.emitted).toMatchObject([unconfirmed]);
      expect(run.site.rows("sync_context_operations")).toMatchObject([
        { deliveryId: delivery, state: { kind: "unknown" } },
      ]);
      expect(run.site.rows("todo_requests")).toMatchObject([
        { state: { kind: "expired", reason: "native session closed: not resumable" } },
      ]);
      const changed = (sql: string, ...args: string[]) => {
        const row = run.site.store.db.query<{ changed: string }, string[]>(sql).get(...args);
        if (!row) throw Error("No journal row");
        return BigInt(row.changed);
      };
      const round = changed(
        "SELECT changed FROM sync_rows WHERE json_extract(payload,'$.objectType')='round'",
      );
      const compaction = changed(
        "SELECT changed FROM sync_context_operations WHERE id=?",
        delivery,
      );
      const todo = changed(
        "SELECT changed FROM sync_rows WHERE json_extract(payload,'$.objectType')='todoRequest'",
      );
      expect([round < compaction, compaction < todo]).toEqual([true, true]);
    },
    TIMEOUT,
  );
});

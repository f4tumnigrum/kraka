import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  comparePositions,
  listShapeVersion,
  LINK_FACTS_MINOR,
  TimelineItemIdSchema,
  LIST_BRANCH_EXECUTOR_MINOR,
  MessageIdSchema,
  AttemptIdSchema,
  DeliveryIdSchema,
  RoundIdSchema,
  SyncPositionSchema,
  type SyncCursor,
  type SyncPosition,
} from "@kraka/protocol";
import {
  withTransitionStore,
  original,
  tid,
  rid,
  input,
  command,
} from "../../testing/transition-store";
import {
  fixtureTransitionHost,
  peerState,
  proposal,
  type PeerCall,
} from "../../testing/transition-host";
import { SessionBindings } from "./session-binding";
import { clearThreadSession } from "./session-clear";
import { previewSessionTransition } from "./session-preview";
import { readSessionTransition, switchThreadSession } from "./session-transition";
import { forkAtRound, readForkRelationships, reservedForkRound } from "./session-fork";
import { readThread, readRound } from "../store/store";
import { fileInputRound, loadQueue } from "../thread/input-store";
import { planListPass } from "../thread/list-pass";
import { planThreadPass } from "../thread/thread-pass";
import { HandoffDeliveries } from "./session-delivery";
import { sessionChanges } from "../executor/executor-bindings";
const openEvidence = v.object({
  kind: v.string(),
  cmd: v.optional(
    v.object({ kind: v.string(), request: v.optional(v.object({ kind: v.string() })) }),
  ),
});
function fixture(
  run: (...args: Parameters<Parameters<typeof withTransitionStore>[0]>) => Promise<void>,
) {
  return withTransitionStore(run);
}
function peers(store: Parameters<typeof fixtureTransitionHost>[0], ack = "injected") {
  const calls: string[] = [];
  const call: PeerCall = async (_instance, rpc) => {
    const { kind, cmd } = v.parse(openEvidence, rpc);
    calls.push(cmd?.request?.kind ?? kind);
    if (kind === "open") return "native-beta";
    if (kind === "handle") return original.nativeSessionId;
    if (cmd?.kind === "nativeAction") return "empty-alpha";
    if (cmd?.request?.kind === "handoff") return ack;
    if (cmd?.request?.kind === "changeModel") return "changed";
    return null;
  };
  const states = new Map(["alpha", "beta"].map((k) => [k, peerState(k)]));
  return { ...fixtureTransitionHost(store, states, call), calls };
}
test("a stale preview cannot replace a newer binding", { timeout: 30000 }, () =>
  fixture(async (store, actor) => {
    const { host, calls } = peers(store),
      payload = proposal(),
      bindings = new SessionBindings(store, "replacement");
    const preview = previewSessionTransition(
      store,
      { actor, ...payload },
      host.facts(actor, payload),
    );
    expect(await bindings.replace(original, { ...original, epoch: 2 })).toBe(true);
    expect(
      await switchThreadSession(store, host, {
        actor,
        commandId: command("stale"),
        previewId: preview.id,
      }),
    ).toMatchObject({ failure: { kind: "invalidState" } });
    expect(calls).toEqual([]);
    expect(bindings.get(tid)?.epoch).toBe(2);
  }),
);
test("the current input is never truncated", { timeout: 30000 }, () =>
  fixture(async (store, actor) => {
    const { host } = peers(store),
      payload = proposal();
    const preview = previewSessionTransition(
      store,
      { actor, ...payload },
      host.facts(actor, payload),
    );
    if (preview.kind !== "createWithHandoff") throw Error(preview.kind);
    expect(preview.entries.map((e) => [e.id, e.version, e.text])).toEqual([
      ["U1", "1", "  initial\n"],
      ["U2", "2", "recent\nquestion"],
      ["A2", "2", "  answer  "],
    ]);
    expect(preview.history).toEqual({ coverage: "complete", missingSources: [], omittedItems: 1 });
    const tooLarge = { ...payload, proposedInput: { ...input, text: "x".repeat(400000) } };
    expect(
      previewSessionTransition(store, { actor, ...tooLarge }, host.facts(actor, tooLarge)),
    ).toMatchObject({ kind: "reject", reason: "inputTooLarge" });
  }),
);
test("a failed handoff keeps the old binding", { timeout: 30000 }, () =>
  fixture(async (store, actor) => {
    const { host } = peers(store);
    host.open = async () => null;
    const payload = proposal(),
      op = command("failed"),
      p = previewSessionTransition(store, { actor, ...payload }, host.facts(actor, payload));
    await switchThreadSession(store, host, { actor, previewId: p.id, commandId: op });
    expect(readSessionTransition(store, actor, tid, op)).toMatchObject({
      injection: "failed",
      currentBinding: original,
    });
    expect(new SessionBindings(store, "").get(tid)).toEqual(original);
  }),
);
test("an unknown injection cannot run twice", { timeout: 30000 }, () =>
  fixture(async (store, actor) => {
    const { host, calls } = peers(store, "lost"),
      payload = proposal(),
      p = previewSessionTransition(store, { actor, ...payload }, host.facts(actor, payload));
    const args = { actor, previewId: p.id, commandId: command("unknown") };
    expect(await switchThreadSession(store, host, args)).toEqual(
      await switchThreadSession(store, host, args),
    );
    const op = readSessionTransition(store, actor, tid, args.commandId);
    if (op?.kind !== "createWithHandoff" || p.kind !== "createWithHandoff")
      throw Error("Missing transfer");
    const frozen = await new HandoffDeliveries(store).read(op.deliveryId);
    expect(frozen?.handoff.transferId).toBe(op.transferId);
    expect(frozen?.handoffEntries).toEqual(p.entries);
    expect(op.injection).toBe("unknown");
    expect(calls.filter((c) => c === "handoff")).toHaveLength(1);
    expect(calls).not.toContain("input");
  }),
);
test("a fork preserves its source lineage", { timeout: 30000 }, () =>
  fixture(async (store, actor) => {
    const ctx = { actor, transaction: store, commandId: command("fork") },
      args = { sourceThreadId: tid, sourceRoundId: rid },
      before = readRound(store.db, rid);
    const receipt = forkAtRound(ctx, args);
    if (receipt.kind !== "accepted" || receipt.result.kind !== "threadForked")
      throw Error("Missing fork");
    const fork = receipt.result.fork;
    expect(forkAtRound(ctx, args)).toEqual(receipt);
    expect(loadQueue(store, fork.targetThreadId).rows).toEqual([]);
    expect(reservedForkRound(store, fork.targetThreadId)).toBe(fork.firstRoundId);
    expect(readForkRelationships(ctx, tid)).toMatchObject({
      result: {
        relationships: [
          {
            kind: "fork",
            targetThreadId: fork.targetThreadId,
            parentThreadId: tid,
            sourceRoundId: rid,
          },
        ],
      },
    });
    expect(readThread(store.db, fork.targetThreadId)?.lineage).toMatchObject({
      kind: "fork",
      sourceRoundId: rid,
    });
    expect(readRound(store.db, rid)).toEqual(before);
  }),
);
test("clear retains prior thread records", { timeout: 30000 }, () =>
  fixture(async (store, actor) => {
    const { host } = peers(store),
      jobs: Promise<void>[] = [];
    const prior = readRound(store.db, rid);
    const receipt = clearThreadSession(
      { transaction: store, actor, commandId: command("clear") },
      tid,
      host.clearTarget(actor, tid),
      (job) => jobs.push(job),
    );
    expect(receipt).toMatchObject({ result: { operation: { state: { kind: "accepted" } } } });
    await Promise.all(jobs);
    expect(new SessionBindings(store, "").get(tid)).toMatchObject({
      epoch: 2,
      nativeSessionId: "empty-alpha",
    });
    const round = store.db.transaction(() =>
      fileInputRound(
        store,
        loadQueue(store, tid),
        v.parse(RoundIdSchema, "after-clear"),
        v.parse(MessageIdSchema, "fresh-input"),
        {
          attemptId: v.parse(AttemptIdSchema, "two"),
          deliveryId: v.parse(DeliveryIdSchema, "fresh"),
        },
      ),
    )();
    expect(round.freshContext).toBe(true);
    expect(readRound(store.db, rid)).toEqual(prior);
  }),
);

test("a switched session relists the thread under its new executor and model", {
  timeout: 30000,
}, async () => {
  for (const [instance, model, kind] of [
    ["beta", "model-beta", "createWithHandoff"],
    ["alpha", "model-alpha-new", "changeModel"],
  ] as const)
    await fixture(async (store, actor) => {
      store.db.run("INSERT INTO round_executors VALUES(?,?,?,?)", [
        rid,
        original.instanceId,
        "1",
        JSON.stringify({ id: "model-alpha", options: {} }),
      ]);
      const { host, jobs } = peers(store),
        scope = { kind: "list" as const, projectId: null };
      const read = (minor: number) =>
        store.sync.readList(
          scope,
          "visible",
          actor.id,
          () => true,
          () => false,
          listShapeVersion(minor),
        );
      const before = read(LIST_BRANCH_EXECUTOR_MINOR),
        older = read(LIST_BRANCH_EXECUTOR_MINOR - 1),
        row = before.sources.get(tid)?.summary;
      if (!row) throw Error("Missing list row");
      expect(row).toMatchObject({
        branch: null,
        executor: { instanceId: "alpha", model: "model-alpha" },
      });
      const payload = { ...proposal(instance), model: { id: model, options: {} } };
      const preview = previewSessionTransition(
        store,
        { actor, ...payload },
        host.facts(actor, payload),
      );
      expect(preview.kind).toBe(kind);
      await switchThreadSession(store, host, {
        actor,
        previewId: preview.id,
        commandId: command("switch"),
      });
      await Promise.all(jobs);
      expect(new SessionBindings(store, "").get(tid)).toMatchObject({ epoch: 2 });
      const relisted = (minor: number, base: SyncCursor) => {
        const plan = planListPass({
          actor: actor.id,
          scope,
          base,
          knownThreads: [{ threadId: tid, version: row.version }],
          readView: read(minor),
        });
        if (plan.kind !== "pass") throw Error(plan.kind);
        return plan.changes.flatMap((c) => (c.kind === "thread.summary" ? [c.summary] : []));
      };
      const [current, ...rest] = relisted(LIST_BRANCH_EXECUTOR_MINOR, before.head);
      expect(rest).toEqual([]);
      expect(current).toMatchObject({ branch: null, executor: { instanceId: instance, model } });
      expect(comparePositions(current?.version ?? "0", row.version)).toBeGreaterThan(0);
      const [old] = relisted(LIST_BRANCH_EXECUTOR_MINOR - 1, older.head);
      expect(old?.version).toBe(current?.version);
      expect(old).not.toHaveProperty("executor");
      expect(old).not.toHaveProperty("branch");
    });
});

test("the thread session carries the binding a preview expects and each switch is recorded", {
  timeout: 30000,
}, async () => {
  for (const [instance, model, changes] of [
    ["beta", { id: "model-beta", options: {} }, ["instance", "model"]],
    ["alpha", { id: "model-alpha", options: { effort: "high" } }, ["options"]],
  ] as const)
    await fixture(async (store, actor) => {
      store.db.run("INSERT INTO round_executors VALUES(?,?,?,?)", [
        rid,
        original.instanceId,
        "1",
        JSON.stringify({ id: "model-alpha", options: {} }),
      ]);
      const { host, jobs } = peers(store);
      const head = () =>
        v.parse(SyncPositionSchema, String(BigInt(store.sync.nextPosition()) - 1n));
      const sessionsAfter = (after: SyncPosition | null) =>
        sessionChanges(store, tid, after, head()).flatMap((change) =>
          change.kind === "thread.session" ? [change.session] : [],
        );
      const preview = (expectedBinding: typeof original | null) => {
        const payload = { ...proposal(instance), model, expectedBinding };
        const result = previewSessionTransition(
          store,
          { actor, ...payload },
          host.facts(actor, payload),
        );
        return { ...result, refusal: result.kind === "reject" ? result.reason : null };
      };
      const [held] = sessionsAfter(null);
      if (!held) throw Error("Missing session");
      expect<unknown>(held).toEqual({ threadId: tid, binding: original, version: "0" });
      expect(preview(null).refusal).toBe("invalidState");
      const approved = preview(held.binding);
      expect(approved.kind).not.toBe("reject");
      const before = head(),
        operationId = command("switch");
      await switchThreadSession(store, host, {
        actor,
        previewId: approved.id,
        commandId: operationId,
      });
      await Promise.all(jobs);
      const [next, ...rest] = sessionsAfter(before);
      expect(rest).toEqual([]);
      if (!next) throw Error("Missing switched session");
      expect<unknown>(next.binding).toEqual(new SessionBindings(store, "").get(tid));
      expect<unknown>(next.binding).toMatchObject({ epoch: 2, instanceId: instance });
      expect(comparePositions(next.version, before)).toBeGreaterThan(0);
      expect(sessionsAfter(head())).toEqual([]);
      expect(preview(held.binding).refusal).toBe("invalidState");
      expect(preview(next.binding).kind).not.toBe("reject");
      const id = v.parse(TimelineItemIdSchema, `switch-${operationId}`);
      const item = store.sync.timelineItem(tid, id);
      expect<unknown>(item).toEqual({
        kind: "sessionSwitch",
        id,
        threadId: tid,
        roundId: expect.any(String),
        operationId,
        from: { instanceId: "alpha", model: { id: "model-alpha", options: {} } },
        to: { instanceId: instance, model },
        changes: [...changes],
        at: expect.any(Number),
        createdPosition: expect.any(String),
        version: "1",
      });
      if (item?.kind !== "sessionSwitch") throw Error("Missing switch record");
      expect(readRound(store.db, item.roundId)?.threadId).toBe(tid);
      const recorded = (protocolMinor: number) => {
        const scope = {
          threadId: tid,
          environmentId: store.writer.environmentId,
          canRead: () => true,
          timelineItems: true,
          directoryDiff: false,
          protocolMinor,
        };
        const plan = planThreadPass({
          authorizedScope: scope,
          readView: store.sync.read(scope, "visible"),
          after: null,
          knownWindow: [],
          recheckTodos: [],
        });
        if (plan.kind !== "pass") throw Error(plan.kind);
        return plan.changes.flatMap((change) =>
          change.kind === "timeline.sessionSwitch" ? [change.item.id] : [],
        );
      };
      expect(recorded(LINK_FACTS_MINOR)).toEqual([id]);
      expect(recorded(LINK_FACTS_MINOR - 1)).toEqual([]);
    });
});

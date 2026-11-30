import { test, expect, beforeAll, afterAll } from "bun:test";
import { generateKeyPairSync, verify } from "node:crypto";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as v from "valibot";
import {
  AttemptIdSchema,
  CAPABILITY_IDS,
  ContextOperationSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  MessageIdSchema,
  NativeRootTurnIdSchema,
  NativeSessionIdSchema,
  ProjectIdSchema,
  RoundIdSchema,
  ThreadIdSchema,
  canonicalJson,
  type CapabilityId,
  type ContextOperation,
  type NativeSessionId,
  type WorkflowActivity,
} from "@kraka/protocol";
import {
  observeCoordinator,
  observeMember,
  transitionContextOperation,
  type AdapterCommand,
  type AdapterEventPayload,
} from "@kraka/environment";
import { claudePeerControl } from "../../../tools/fixtures/claude-peer-control";
import { claudeWorkflowIds as ids } from "../../../tools/fixtures/claude-workflow-peer";
import { removeFixtureState } from "../../../tools/fixtures/replay-process";
import { Journal } from "../../../tools/fixtures/route-network";
import { createClaudeCodeAdapter } from "./adapter";

let dir: string, executable: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "kraka-claude-workflow-"));
  executable = join(dir, process.platform === "win32" ? "peer.exe" : "peer");
  const child = Bun.spawn(
    [
      process.execPath,
      "build",
      "--compile",
      resolve(import.meta.dir, "../../../tools/fixtures/claude-cli-peer.ts"),
      "--outfile",
      executable,
    ],
    { stdout: "ignore", stderr: "pipe" },
  );
  const [code, error] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  if (code !== 0) throw Error(error);
}, 60000);
afterAll(async () => {
  if (dir) await removeFixtureState(dir);
}, 60000);

const instance = {
  family: "claude-code",
  instanceId: v.parse(ExecutorInstanceIdSchema, "claude-workflow-test"),
} as const;
const threadId = v.parse(ThreadIdSchema, "thread-one");
const delivery = () => v.parse(DeliveryIdSchema, crypto.randomUUID());
const task = (id: string) => v.parse(NativeRootTurnIdSchema, id);
function permit<C extends CapabilityId>(capability: C) {
  return { ...instance, capabilityVersion: 1, capability, support: { kind: "native" as const } };
}
type Children = Extract<AdapterEventPayload, { kind: "childChanged" }>;
type Context = Extract<AdapterEventPayload, { kind: "contextOperation" }>;

/** One account, one project directory and one control channel. Every query of a case opens here. */
async function site(scenario: "workflow" | "history") {
  const control = claudePeerControl();
  const cwd = await mkdtemp(join(dir, "project-")),
    config = join(cwd, "account");
  await mkdir(config);
  const adapter = (extra: Record<string, string> = {}, commands = ["compact", "clear"]) =>
    createClaudeCodeAdapter({
      executable,
      commands,
      environment: {
        CLAUDE_CONFIG_DIR: config,
        KRAKA_CLAUDE_PEER: control.url,
        KRAKA_CLAUDE_CASE: scenario,
        ...extra,
      },
    });
  const live = new Set<() => Promise<void>>();
  async function open(resume: NativeSessionId | null = null, using = adapter()) {
    const attemptId = v.parse(AttemptIdSchema, crypto.randomUUID());
    const opened = await using.open({
      instance,
      resume,
      attemptId,
      setup: {
        workingDirectory: cwd,
        additionalDirectories: [],
        model: { id: "claude-sonnet-4-6", options: {} },
        permission: { selected: "ask", ceiling: "ask" },
        environment: {},
      },
    });
    if (opened.kind !== "ok") throw Error(JSON.stringify(opened));
    const session = opened.value,
      native = session.handle.binding.nativeSessionId;
    const events = new Journal<AdapterEventPayload>();
    const reader = (async () => {
      for await (const event of using.events(session, null)) events.push(event.payload);
    })();
    const close = async () => {
      if (!live.delete(close)) return;
      await using.close(session, "shutdown");
      await reader;
    };
    live.add(close);
    const wait = async <K extends AdapterEventPayload["kind"]>(
      kind: K,
      match: (event: Extract<AdapterEventPayload, { kind: K }>) => boolean = () => true,
    ) => {
      const narrowed = (p: AdapterEventPayload): p is Extract<AdapterEventPayload, { kind: K }> =>
        p.kind === kind;
      const event = await events.until(
        (p) => p.kind === "sessionLost" || (narrowed(p) && match(p)),
      );
      if (!narrowed(event)) throw Error(JSON.stringify(event));
      return event;
    };
    async function send(text: string) {
      const id = v.parse(MessageIdSchema, crypto.randomUUID()),
        deliveryId = delivery();
      const sent = await using.invoke(session, permit("submitTextInput"), {
        kind: "deliverInput",
        capability: "submitTextInput",
        attemptId,
        deliveryId,
        input: { id, text, references: [], attachments: [] },
      });
      expect(sent).toEqual({ kind: "ok", value: { kind: "written", deliveryId } });
      return task(id);
    }
    const children = () => events.items.filter((p): p is Children => p.kind === "childChanged");
    return {
      adapter: using,
      session,
      handle: session.handle,
      native,
      events,
      wait,
      send,
      close,
      children,
      attemptId,
    };
  }
  return {
    control,
    cwd,
    config,
    adapter,
    open,
    /** One completed round in a query of its own, as a later resume finds it saved. */
    async round(text: string, resume: NativeSessionId | null = null) {
      const query = await open(resume);
      try {
        const root = await query.send(text);
        await query.wait("roundEnded");
        return { root, native: query.native };
      } finally {
        await query.close();
      }
    },
    async close() {
      try {
        for (const close of [...live]) await close();
      } finally {
        await control.close();
      }
    },
  };
}
type StopChild = Extract<AdapterCommand, { kind: "service"; capability: "stopRound" }>;
const stopChild = (childId: string, run?: string): StopChild => ({
  kind: "service",
  capability: "stopRound",
  deliveryId: delivery(),
  request: run
    ? { kind: "stopChild", childId: task(childId), run }
    : { kind: "stopChild", childId: task(childId) },
});

test("Two workflows with one name can stop independently", async () => {
  const s = await site("workflow");
  try {
    const q = await s.open(),
      root = await q.send("Run the release workflows");
    await s.control.waitFor("ready", q.native, root);
    await q.wait("childChanged", (e) => e.childId === ids.activeMember.id);
    const coordinators = q.children().filter((e) => e.workflow?.role === "coordinator");
    // Both runs carry one display name. Only the task and run tell them apart.
    expect(coordinators).toEqual(
      [ids.first, ids.sibling].map((w) => ({
        kind: "childChanged",
        attemptId: q.attemptId,
        childId: task(w.id),
        parentId: root,
        origin: "workflow",
        state: "started",
        run: w.run,
        workflow: { role: "coordinator", name: ids.name },
      })),
    );
    // A launch whose tool result carried an error never becomes an activity.
    expect(q.children().some((e) => e.childId === ids.failed.id)).toBe(false);
    expect(q.children().find((e) => e.childId === ids.subtask.id)).toMatchObject({
      origin: "nativeTask",
      parentId: root,
      state: "started",
    });
    const invoke = (cmd: StopChild) => q.adapter.invoke(q.session, permit("stopRound"), cmd);
    // An ordinary subtask, an unknown task and another run are not stop targets.
    expect(await invoke(stopChild(ids.subtask.id))).toMatchObject({ reason: "notFound" });
    expect(await invoke(stopChild("wf-unknown"))).toMatchObject({ reason: "notFound" });
    expect(await invoke(stopChild(ids.sibling.id, ids.first.run))).toMatchObject({
      reason: "invalidState",
    });
    const stop = stopChild(ids.first.id, ids.first.run);
    expect(await invoke(stop)).toEqual({
      kind: "ok",
      value: { kind: "written", deliveryId: stop.deliveryId },
    });
    expect((await s.control.waitFor("stopReceived", q.native, ids.first.id)).detail).toEqual({
      run: ids.first.run,
    });
    // The SDK accepted the stop. Nothing has stopped until the CLI says so.
    expect(q.children().some((e) => e.state === "stopped")).toBe(false);
    expect(await invoke(stopChild(ids.first.id, ids.first.run))).toMatchObject({
      reason: "unsafeToRetry",
    });
    s.control.command(q.native, "stopped", { taskId: ids.first.id });
    await q.wait("childChanged", (e) => e.childId === ids.first.id && e.state === "stopped");
    // The same notification again, under a new source, reports nothing new.
    s.control.command(q.native, "stopped", { taskId: ids.first.id });
    s.control.command(q.native, "text");
    expect(
      await q.wait("contentDelta", (e) => e.finalText === "The parent round continues"),
    ).toMatchObject({ attemptId: q.attemptId });
    expect(
      q.children().filter((e) => e.childId === ids.first.id && e.state === "stopped"),
    ).toHaveLength(1);
    expect(q.children().filter((e) => e.childId === ids.sibling.id)).toHaveLength(1);
    expect(q.handle.state).toMatchObject({ answered: true, ended: false });
    expect(await invoke(stopChild(ids.first.id, ids.first.run))).toMatchObject({
      reason: "invalidState",
    });
    s.control.command(q.native, "finish");
    expect(await q.wait("roundEnded")).toMatchObject({
      nativeRootTurnId: root,
      outcome: { reason: "completed" },
    });
    expect(s.control.countFor("stopReceived", q.native)).toBe(1);
    expect(s.control.countFor("interrupt", q.native)).toBe(0);
  } finally {
    await s.close();
  }
}, 60000);

test("A member that finished before the stop keeps its result", async () => {
  const s = await site("workflow");
  try {
    const q = await s.open(),
      root = await q.send("Run the release workflows");
    await s.control.waitFor("ready", q.native, root);
    await q.wait(
      "childChanged",
      (e) => e.childId === ids.finishedMember.id && e.state === "completed",
    );
    const stop = stopChild(ids.first.id, ids.first.run);
    expect((await q.adapter.invoke(q.session, permit("stopRound"), stop)).kind).toBe("ok");
    await s.control.waitFor("stopReceived", q.native, ids.first.id);
    s.control.command(q.native, "stopped", { taskId: ids.first.id });
    await q.wait("childChanged", (e) => e.childId === ids.activeMember.id && e.state === "stopped");
    const member = { role: "member", coordinatorRun: ids.first.run };
    expect(q.children().filter((e) => e.workflow?.role === "member")).toMatchObject([
      { childId: ids.activeMember.id, parentId: ids.first.id, state: "started", workflow: member },
      { childId: ids.finishedMember.id, parentId: ids.first.id, state: "started" },
      { childId: ids.finishedMember.id, state: "completed", run: ids.finishedMember.run },
      { childId: ids.activeMember.id, state: "stopped", run: ids.activeMember.run },
    ]);
    // The environment's projection keeps each member's own outcome beside the coordinator's.
    const target = {
      threadId,
      roundId: v.parse(RoundIdSchema, "round-one"),
      attemptId: q.attemptId,
    };
    const runs = new Map<string, WorkflowActivity>();
    for (const event of q.children()) {
      if (event.workflow?.role === "coordinator") {
        const next = observeCoordinator(runs.get(event.childId) ?? null, target, event);
        if (next) runs.set(event.childId, next);
      } else if (event.workflow?.role === "member") {
        const owner = runs.get(event.parentId);
        if (owner) runs.set(event.parentId, observeMember(owner, event));
      }
    }
    expect(runs.get(ids.first.id)).toMatchObject({
      state: "stopped",
      run: ids.first.run,
      stop: null,
      members: [
        { memberId: ids.activeMember.id, state: "stopped" },
        { memberId: ids.finishedMember.id, state: "completed" },
      ],
    });
    expect(runs.get(ids.sibling.id)).toMatchObject({ state: "running", members: [] });
    s.control.command(q.native, "finish");
    await q.wait("roundEnded");
  } finally {
    await s.close();
  }
}, 60000);

async function saved(s: Awaited<ReturnType<typeof site>>, session: NativeSessionId) {
  const page = await s.adapter().invoke(instance, permit("readHistory"), {
    kind: "service",
    capability: "readHistory",
    deliveryId: delivery(),
    request: {
      kind: "discover",
      instance,
      credentialVersion: null,
      projectId: v.parse(ProjectIdSchema, "project"),
      canonicalDirectory: realpathSync.native(s.cwd),
      cursor: null,
      session,
    },
  });
  if (page.kind !== "ok" || page.value.result.kind !== "messages")
    throw Error(JSON.stringify(page));
  return page.value.result.messages.map((m) => m.text);
}
const rewind = (roots: readonly string[], keep: number, inspectOnly = false) => ({
  kind: "rewind" as const,
  capability: "rollbackRounds" as const,
  deliveryId: delivery(),
  roots: roots.map(task),
  keep,
  inspectOnly,
});

test("A file rewind cannot confirm dialogue rewind", async () => {
  const s = await site("history");
  try {
    const first = await s.round("Draft the notes"),
      second = await s.round("Shorten them", first.native);
    const roots = [first.root, second.root];
    expect(await saved(s, first.native)).toEqual([
      "Draft the notes",
      "Reply to: Draft the notes",
      "Shorten them",
      "Reply to: Shorten them",
    ]);
    // A dialogue rewind is refused while the session has a round in progress.
    const busy = await s.open(first.native),
      working = await busy.send("[hold] keep working");
    await s.control.waitFor("ready", busy.native, working);
    expect(
      await busy.adapter.invoke(busy.session, permit("rollbackRounds"), rewind(roots, 1)),
    ).toMatchObject({ kind: "rejected", reason: "invalidState" });
    s.control.command(busy.native, "finish");
    await busy.wait("roundEnded");
    await busy.close();
    const all = [...roots, working];
    // This CLI restores files and leaves the saved dialogue where it was.
    const filesOnly = await s.open(first.native, s.adapter({ KRAKA_CLAUDE_REWIND: "files-only" }));
    expect(await filesOnly.handle.rewindFiles(second.root)).toMatchObject({ canRewind: true });
    await s.control.waitFor("rewindFiles", first.native, second.root);
    expect(
      await filesOnly.adapter.invoke(filesOnly.session, permit("rollbackRounds"), rewind(all, 1)),
    ).toEqual({ kind: "ok", value: { kind: "rewind", outcome: "unknown" } });
    expect(
      await filesOnly.adapter.invoke(
        filesOnly.session,
        permit("rollbackRounds"),
        rewind(all, 1, true),
      ),
    ).toEqual({ kind: "ok", value: { kind: "rewind", outcome: "failed" } });
    await filesOnly.close();
    expect(await saved(s, first.native)).toHaveLength(6);
    // The dialogue counts as rewound once its own history ends at the kept round.
    const q = await s.open(first.native);
    expect(await q.adapter.invoke(q.session, permit("rollbackRounds"), rewind(all, 1))).toEqual({
      kind: "ok",
      value: { kind: "rewind", outcome: "succeeded" },
    });
    expect(
      await q.adapter.invoke(q.session, permit("rollbackRounds"), rewind(all, 1, true)),
    ).toEqual({ kind: "ok", value: { kind: "rewind", outcome: "succeeded" } });
    await q.close();
    expect(await saved(s, first.native)).toEqual(["Draft the notes", "Reply to: Draft the notes"]);
  } finally {
    await s.close();
  }
}, 90000);

test("A fork holds the conversation through its selected round", async () => {
  const s = await site("history");
  try {
    const first = await s.round("Draft the notes"),
      second = await s.round("Shorten them", first.native);
    const q = await s.open(first.native);
    const fork = (target: string) =>
      q.adapter.invoke(q.session, permit("forkAtRound"), {
        kind: "nativeAction",
        capability: "forkAtRound",
        action: "fork",
        deliveryId: delivery(),
        target: task(target),
      });
    expect(await fork(crypto.randomUUID())).toMatchObject({
      kind: "rejected",
      reason: "operationRejected",
    });
    const forked = await fork(first.root);
    if (forked.kind !== "ok" || forked.value.kind !== "nativeBinding") throw Error("Missing fork");
    const branch = forked.value.nativeSessionId;
    expect(branch).not.toBe(first.native);
    await q.wait("nativeActionCompleted", (e) => e.action === "fork" && e.result === "completed");
    await q.close();
    expect(await saved(s, branch)).toEqual(["Draft the notes", "Reply to: Draft the notes"]);
    // The branch continues under its own ID. The source keeps both of its rounds.
    const continued = await s.round("Take another direction", branch);
    expect(continued.native).toBe(branch);
    expect(await saved(s, branch)).toHaveLength(4);
    expect(await saved(s, first.native)).toHaveLength(4);
    expect(second.native).toBe(first.native);
  } finally {
    await s.close();
  }
}, 90000);

function operation(action: "compact" | "clear", deliveryId: string, acceptedAt: number) {
  return v.parse(ContextOperationSchema, {
    action,
    threadId,
    deliveryId,
    version: "1",
    state: { kind: "accepted", acceptedAt },
  });
}
function apply(current: ContextOperation, event: Context) {
  const next = transitionContextOperation(current, event.result);
  if (next.kind !== "ok") throw Error(next.reason);
  return next.value;
}

test("Late evidence settles only the original operation", async () => {
  const s = await site("history");
  try {
    // Compact, completed by its own manual boundary after the result was already unknown.
    const q = await s.open(),
      root = await q.send("[hold] summarize the work");
    await s.control.waitFor("ready", q.native, root);
    const compact = (deliveryId: string, instructions: string | null = null) =>
      q.adapter.invoke(q.session, permit("compactContext"), {
        kind: "service",
        capability: "compactContext",
        deliveryId: v.parse(DeliveryIdSchema, deliveryId),
        request: { kind: "compact", instructions, threadId },
      });
    expect(await compact(crypto.randomUUID(), "two\nlines")).toMatchObject({
      kind: "rejected",
      reason: "unsupported",
    });
    const compactId = crypto.randomUUID(),
      accepted = await compact(compactId);
    if (accepted.kind !== "ok" || accepted.value.result.state.kind !== "accepted")
      throw Error(JSON.stringify(accepted));
    const acceptedAt = accepted.value.result.state.acceptedAt;
    let op = operation("compact", compactId, acceptedAt);
    expect(transitionContextOperation(op, accepted.value.result)).toEqual({
      kind: "ok",
      value: op,
    });
    await s.control.until("compact", q.native);
    // A second manual compact cannot be pending on the same session.
    expect(await compact(crypto.randomUUID())).toMatchObject({ reason: "invalidState" });
    s.control.command(q.native, "commandResult", { action: "compact" });
    op = apply(op, await q.wait("contextOperation", (e) => e.result.state.kind === "unknown"));
    expect(op).toMatchObject({ version: "2", state: { kind: "unknown", acceptedAt } });
    // Neither an automatic boundary nor one for another input settles this delivery.
    s.control.command(q.native, "boundary", { trigger: "auto", key: "auto" });
    s.control.command(q.native, "boundary", { trigger: "manual", key: "other", foreign: true });
    s.control.command(q.native, "boundary", { trigger: "manual", summary: "Kept the plan" });
    const completed = await q.wait("contextOperation", (e) => e.result.state.kind === "completed");
    op = apply(op, completed);
    const settled = {
      action: "compact",
      threadId,
      deliveryId: compactId,
      version: "3",
      state: { kind: "completed", acceptedAt, summary: "Kept the plan", firstKeptEntryId: null },
    };
    expect(op).toMatchObject(settled);
    // The same boundary again changes nothing, here or in the record.
    s.control.command(q.native, "boundary", { trigger: "manual" });
    s.control.command(q.native, "finish");
    await q.wait("roundEnded");
    expect(q.events.items.filter((p) => p.kind === "contextOperation")).toHaveLength(2);
    expect(apply(op, completed)).toBe(op);
    const state = completed.result.state;
    if (completed.result.action !== "compact" || state.kind !== "completed") throw Error("Compact");
    const variant = (change: object) =>
      transitionContextOperation(
        op,
        v.parse(
          v.custom<Context["result"]>(() => true),
          { ...completed.result, ...change },
        ),
      );
    expect(variant({ state: { ...state, summary: "Another summary" } })).toMatchObject({
      reason: "idConflict",
    });
    expect(
      variant({ state: { kind: "failed", failedAt: state.completedAt, reason: "refused" } }),
    ).toMatchObject({ reason: "idConflict" });
    expect(variant({ threadId: "thread-two" })).toMatchObject({ reason: "wrongDelivery" });
    expect(variant({ deliveryId: crypto.randomUUID() })).toMatchObject({ reason: "wrongDelivery" });
    expect(op).toMatchObject(settled);
    expect(s.control.countFor("compact", q.native)).toBe(1);
    await q.close();

    // A confirmed failure settles the same way, with its reason.
    const failing = await s.open(q.native),
      failedId = crypto.randomUUID();
    const pending = await failing.adapter.invoke(failing.session, permit("compactContext"), {
      kind: "service",
      capability: "compactContext",
      deliveryId: v.parse(DeliveryIdSchema, failedId),
      request: { kind: "compact", instructions: "Keep decisions", threadId },
    });
    if (pending.kind !== "ok" || pending.value.result.state.kind !== "accepted")
      throw Error("Compact");
    let failed = operation("compact", failedId, pending.value.result.state.acceptedAt);
    expect((await s.control.until("compact", q.native, s.control.length - 1)).detail).toEqual({
      text: "/compact Keep decisions",
    });
    s.control.command(q.native, "commandResult", { action: "compact" });
    failed = apply(failed, await failing.wait("contextOperation"));
    s.control.command(q.native, "commandResult", { action: "compact", error: true });
    failed = apply(
      failed,
      await failing.wait("contextOperation", (e) => e.result.state.kind === "failed"),
    );
    expect(failed).toMatchObject({
      deliveryId: failedId,
      version: "3",
      state: { kind: "failed", reason: "error_during_execution" },
    });
    await failing.close();

    // Clear, completed only by the reset that answers this operation's own command.
    const c = await s.open(q.native),
      clearId = crypto.randomUUID();
    const cleared = await c.adapter.invoke(c.session, permit("clearSession"), {
      kind: "nativeAction",
      capability: "clearSession",
      action: "clear",
      target: null,
      threadId,
      deliveryId: v.parse(DeliveryIdSchema, clearId),
    });
    if (cleared.kind !== "ok" || cleared.value.result.state.kind !== "accepted")
      throw Error(JSON.stringify(cleared));
    let clear = operation("clear", clearId, cleared.value.result.state.acceptedAt);
    await s.control.until("clear", q.native);
    s.control.command(q.native, "commandResult", { action: "clear" });
    clear = apply(
      clear,
      await c.wait("contextOperation", (e) => e.result.state.kind === "unknown"),
    );
    expect(clear).toMatchObject({ version: "2", state: { kind: "unknown" } });
    const fresh = v.parse(NativeSessionIdSchema, crypto.randomUUID());
    s.control.command(q.native, "reset", { foreign: true });
    s.control.command(q.native, "reset", { newId: fresh });
    const reset = await c.wait("contextOperation", (e) => e.result.state.kind === "completed");
    clear = apply(clear, reset);
    const fixed = {
      action: "clear",
      deliveryId: clearId,
      version: "3",
      state: {
        kind: "completed",
        acceptedAt: cleared.value.result.state.acceptedAt,
        nativeSessionId: fresh,
      },
    };
    expect(clear).toMatchObject(fixed);
    expect(c.events.items.filter((p) => p.kind === "contextOperation")).toHaveLength(2);
    expect(apply(clear, reset)).toBe(clear);
    const resetState = reset.result.state;
    if (resetState.kind !== "completed") throw Error("Clear");
    expect(
      transitionContextOperation(
        clear,
        v.parse(
          v.custom<Context["result"]>(() => true),
          {
            ...reset.result,
            state: { ...resetState, nativeSessionId: crypto.randomUUID() },
          },
        ),
      ),
    ).toMatchObject({ reason: "idConflict" });
    expect(clear).toMatchObject(fixed);
    expect(s.control.countFor("clear", q.native)).toBe(1);
    await c.close();
    // The cleared conversation keeps its saved rounds under its old ID.
    expect(await saved(s, q.native)).toContain("[hold] summarize the work");
  } finally {
    await s.close();
  }
}, 90000);

test("All 46 rows are published and a narrowed session keeps the basic turn", async () => {
  const s = await site("history");
  try {
    const full = await s.adapter().capabilities(instance);
    if (full.kind !== "ok") throw Error("Missing declaration");
    expect(Object.keys(full.value.matrix)).toEqual([...CAPABILITY_IDS]);
    expect(CAPABILITY_IDS).toHaveLength(46);
    const kinds = (kind: string) =>
      CAPABILITY_IDS.filter((key) => full.value.matrix[key].kind === kind);
    expect(kinds("native")).toEqual([
      "startSession",
      "resumeSessionAfterProcessExit",
      "submitTextInput",
      "streamResponse",
      "reportToolActivity",
      "reportRoundEnd",
      "reportFileChanges",
      "stopRound",
      "requestCommandApproval",
      "requestFileApproval",
      "answerApprovalChoices",
      "selectPermissionMode",
      "forkAtRound",
      "rollbackRounds",
      "compactContext",
      "clearSession",
      "readHistory",
      "reportChildWork",
      "isolateAccounts",
      "declareTransport",
      "negotiateProtocol",
      "provideTools",
      "configureWorkspace",
      "configureEnvironment",
    ]);
    // The one substitute names what a restart loses. Every unavailable row gives its own reason.
    expect(kinds("substitute")).toEqual(["resumeSessionAfterHostRestart"]);
    const reasons = CAPABILITY_IDS.flatMap((key) => {
      const row = full.value.matrix[key];
      return row.kind === "native" ? [] : [row.reason];
    });
    expect(reasons).toHaveLength(22);
    expect(reasons.every((reason) => reason.length > 20)).toBe(true);
    expect(canonicalJson(full.value.matrix.resumeSessionAfterHostRestart)).toContain(
      "pending approvals are not taken over",
    );
    expect(full.value.childWork).toBe("nativeTaskAndWorkflow");

    // A CLI that lists neither command narrows two rows and nothing else.
    const narrow = s.adapter({ KRAKA_CLAUDE_COMMANDS: "none" }, []),
      narrowed = await narrow.capabilities(instance);
    if (narrowed.kind !== "ok") throw Error("Missing declaration");
    const changed = CAPABILITY_IDS.filter(
      (key) => canonicalJson(narrowed.value.matrix[key]) !== canonicalJson(full.value.matrix[key]),
    );
    expect(changed).toEqual(["compactContext", "clearSession"]);
    expect(narrowed.value.matrix.compactContext).toEqual({
      kind: "unsupported",
      reason: "This CLI did not advertise /compact",
    });
    const q = await s.open(null, narrow),
      root = await q.send("[hold] a plain turn");
    await s.control.waitFor("ready", q.native, root);
    // The account directory, the stdio child and the negotiated versions are those of this instance.
    expect((await s.control.waitFor("init", q.native, root)).detail).toMatchObject({
      configuration: s.config,
      claude_code_version: q.handle.cliVersion,
      slash_commands: [],
    });
    expect(q.handle.processId).toEqual(expect.any(Number));
    expect(q.handle.sdkVersion).toBe("0.3.332");
    expect(
      await q.adapter.invoke(q.session, permit("compactContext"), {
        kind: "service",
        capability: "compactContext",
        deliveryId: delivery(),
        request: { kind: "compact", instructions: null, threadId },
      }),
    ).toEqual({
      kind: "rejected",
      reason: "unsupported",
      message: "This CLI did not advertise /compact",
    });
    s.control.command(q.native, "finish");
    expect(await q.wait("roundEnded")).toMatchObject({ outcome: { reason: "completed" } });
    await q.close();
    expect(s.control.countFor("compact", q.native)).toBe(0);
    expect(await saved(s, q.native)).toEqual([
      "[hold] a plain turn",
      "Reply to: [hold] a plain turn",
    ]);
    // After the process exit, and again from a new host-side adapter, the same ID continues.
    const again = await s.round("Continue", q.native);
    expect(again.native).toBe(q.native);
    expect(await saved(s, q.native)).toHaveLength(4);
  } finally {
    await s.close();
  }
}, 90000);

test("A provided tool reaches the environment under the attempt's signature", async () => {
  const s = await site("workflow");
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicKey = keys.publicKey;
  const hello = {
    environmentId: "environment-one",
    instanceId: "writer-one",
    connectionId: crypto.randomUUID(),
    challengeId: crypto.randomUUID(),
    challenge: "fake-challenge-0123456789abcdef0123456789abcdef",
  };
  const requests: Record<string, unknown>[] = [];
  const listener = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, server) {
      if (server.upgrade(req, { data: null })) return;
      return new Response(null, { status: 400 });
    },
    websocket: {
      data: null as null,
      open(ws) {
        ws.send(JSON.stringify(hello));
      },
      message(ws, raw) {
        const request = v.parse(v.record(v.string(), v.unknown()), JSON.parse(String(raw)));
        const { signature, ...body } = request;
        const valid = verify(
          "sha256",
          Buffer.from(canonicalJson(body)),
          { key: publicKey, dsaEncoding: "ieee-p1363" },
          Buffer.from(String(signature), "base64url"),
        );
        requests.push({ ...body, valid });
        ws.send(
          JSON.stringify({
            kind: "rejected",
            commandId: request.commandId,
            failure: { kind: "notFound" },
          }),
        );
      },
    },
  });
  try {
    const q = await s.open();
    const configuration = {
      environmentId: hello.environmentId,
      instanceId: hello.instanceId,
      attemptId: q.attemptId,
      endpoint: "ws://127.0.0.1:" + listener.port + "/tools",
      signer: { kind: "executor", principalId: "executor-one", keyId: "key-one" },
      privateKey: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    };
    expect(
      await q.adapter.invoke(q.session, permit("provideTools"), {
        kind: "service",
        capability: "provideTools",
        deliveryId: delivery(),
        request: { kind: "provideTools", tools: [{ name: "stopWorkflow", configuration }] },
      }),
    ).toEqual({ kind: "ok", value: { kind: "service", result: { added: ["kraka"] } } });
    const root = await q.send("Run the release workflows");
    await s.control.waitFor("ready", q.native, root);
    const commandId = crypto.randomUUID(),
      payload = {
        threadId,
        attemptId: q.attemptId,
        coordinatorId: ids.first.id,
        expectedRun: ids.first.run,
      };
    s.control.command(q.native, "callTool", {
      name: "stopWorkflow",
      arguments: { commandId, payload },
    });
    // The CLI reads back the environment's own receipt for its call.
    expect((await s.control.waitFor("toolResult", q.native, commandId)).detail).toEqual({
      kind: "rejected",
      commandId,
      failure: { kind: "notFound" },
    });
    expect(requests).toEqual([
      {
        kind: "signedRequest",
        protocolVersion: { major: 1, minor: 0 },
        environmentId: hello.environmentId,
        connectionId: hello.connectionId,
        challengeId: hello.challengeId,
        challenge: hello.challenge,
        signer: configuration.signer,
        sequence: 1,
        commandId,
        method: "thread.stopWorkflow",
        payload,
        valid: true,
      },
    ]);
    // A tool call is not a stop. The CLI received no task stop for it.
    expect(s.control.countFor("stopReceived", q.native)).toBe(0);
    s.control.command(q.native, "finish");
    await q.wait("roundEnded");
  } finally {
    try {
      await s.close();
    } finally {
      await listener.stop(true);
    }
  }
}, 60000);

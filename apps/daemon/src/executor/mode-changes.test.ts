import { afterEach, expect, test } from "bun:test";
import * as v from "valibot";
import {
  applyInputCommand,
  readRound,
  readThread,
  type AdapterEventPayload,
  type CapabilityDeclaration,
} from "@kraka/environment";
import {
  CommandIdSchema,
  NativeRequestIdSchema,
  ObjectVersionSchema,
  ThreadSchema,
  type CommandReceipt,
  type InstancePermission,
  type PermissionMode,
  type RequestResult,
  type RoundId,
  type SignedRequest,
  type ThreadId,
} from "@kraka/protocol";
import * as registered from "../executor-families/registry";
import { scheduledTasks } from "../writer-features/scheduled-tasks";
import type { RecoveryContext } from "../writer-features/types";
import {
  dispatchSite,
  type DispatchSite,
  type Script,
  type ScriptContext,
} from "../../testing/dispatch-script";
import type { ActiveModes } from "./mode-endpoints";
import { setThreadMode } from "./mode-changes";

const TIMEOUT = 15000;
const native = { kind: "native" } as const;
const command = () => v.parse(CommandIdSchema, crypto.randomUUID());
type SendInput = Extract<SignedRequest, { method: "input.send" }>;

let site: DispatchSite | undefined;
afterEach(async () => {
  await site?.close();
  site = undefined;
}, TIMEOUT);

const started = (c: ScriptContext): AdapterEventPayload => ({
  kind: "roundStarted",
  attemptId: c.attemptId,
  nativeRootTurnId: c.root,
  at: 10,
});
const ended = (c: ScriptContext): AdapterEventPayload => ({
  kind: "roundEnded",
  attemptId: c.attemptId,
  nativeRootTurnId: c.root,
  endedAt: 20,
  endTimeEvidence: {
    source: "environmentObserved",
    executorEndedAt: null,
    environmentObservedAt: 20,
  },
  outcome: { reason: "completed", nativeReason: null },
});
const applied = (
  c: ScriptContext,
  mode: string,
  effectiveAt: "now" | "nextTool",
): AdapterEventPayload => ({
  kind: "permissionApplied",
  attemptId: c.attemptId,
  effectiveAt,
  toolId: null,
  mode,
  enforcement: "native",
});
const live: (d: CapabilityDeclaration) => CapabilityDeclaration = (d) => ({
  ...d,
  matrix: { ...d.matrix, changePermissionDuringRun: native, answerApprovalChoices: native },
  permission: { ...d.permission, changeEffective: "nextTool" },
});

function accepted<K extends RequestResult["kind"]>(receipt: CommandReceipt, kind: K) {
  if (receipt.kind !== "accepted" || receipt.result.kind !== kind)
    throw Error(`Expected ${kind}, got ${JSON.stringify(receipt)}`);
  return receipt.result as Extract<RequestResult, { kind: K }>;
}

type Setup = {
  permission?: InstancePermission;
  modes?: readonly string[];
  declare?: (d: CapabilityDeclaration) => CapabilityDeclaration;
  events?: Script["events"];
  invoke?: Script["invoke"];
};

async function modeSite(setup: Setup = {}) {
  await site?.close();
  site = undefined;
  const opened: string[] = [];
  const changed: ThreadId[] = [];
  const endpoints: ActiveModes = new Map();
  const made = await dispatchSite(
    {
      base: registered.codex,
      declare: (d) => {
        const wide = {
          ...d,
          permission: { ...d.permission, modes: setup.modes ?? ["ask", "edits", "open"] },
        };
        return setup.declare?.(wide) ?? wide;
      },
      view: (_c, session) => {
        opened.push(session.permission.selected);
        return {};
      },
      events:
        setup.events ?? ((c) => [started(c), applied(c, opened.at(-1) ?? "ask", "now"), ended(c)]),
      ...(setup.invoke ? { invoke: setup.invoke } : {}),
    },
    setup.permission ?? { ceiling: "open", selected: "ask" },
  );
  site = made;
  const thread = await made.start();
  const change = (
    mode: PermissionMode,
    options: { baseVersion?: string; grant?: PermissionMode | null; threadId?: ThreadId } = {},
  ) => {
    const threadId = options.threadId ?? thread.threadId;
    const current = readThread(made.store.db, threadId);
    return setThreadMode({
      store: made.store,
      executors: made.instances,
      actor: made.actor,
      commandId: command(),
      payload: {
        threadId,
        mode,
        baseVersion: v.parse(ObjectVersionSchema, options.baseVersion ?? current?.version ?? "1"),
      },
      grant: () => (options.grant === undefined ? "open" : options.grant),
      modes: { live: endpoints, changed: (id) => changed.push(id) },
    });
  };
  async function finish(roundId: RoundId) {
    const round = readRound(made.store.db, roundId);
    if (!round) throw Error("Missing round");
    await made.store.services.captures.finish(round, false);
  }
  function send(text: string) {
    const input: Pick<SendInput, "method" | "commandId" | "payload"> = {
      method: "input.send",
      commandId: command(),
      payload: { threadId: thread.threadId, content: { text, references: [], attachments: [] } },
    };
    const receipt = applyInputCommand({
      actor: made.actor,
      transaction: made.store,
      command: input as SendInput,
    });
    return accepted(receipt, "inputScheduled");
  }
  return { made, thread, opened, changed, endpoints, change, finish, send };
}

async function until(check: () => boolean) {
  for (let tries = 0; tries < 400 && !check(); tries++) await Bun.sleep(5);
  if (!check()) throw Error("The condition never held");
}

test(
  "a change with no round running is written to the thread and the next round starts in it",
  async () => {
    const s = await modeSite();
    await s.made.dispatch(s.thread);
    expect(s.made.round(s.thread.roundId).executor?.selectedMode).toBe("ask");
    await s.finish(s.thread.roundId);
    const before = readThread(s.made.store.db, s.thread.threadId);
    const { receipt, applied: done } = s.change("edits");
    await done;
    expect<unknown>(accepted(receipt, "threadModeSet")).toEqual({
      kind: "threadModeSet",
      threadId: s.thread.threadId,
      mode: "edits",
      version: String(BigInt(before?.version ?? "0") + 1n),
      effectiveAt: "nextTurn",
    });
    const after = readThread(s.made.store.db, s.thread.threadId);
    expect(after).toEqual(
      v.parse(ThreadSchema, {
        ...before,
        requestedMode: "edits",
        version: String(BigInt(before?.version ?? "0") + 1n),
      }),
    );
    expect(s.changed).toEqual([s.thread.threadId]);
    const synced = s.made
      .rows("sync_rows", "payload")
      .filter(
        (row): row is { objectType: string; value: { id: string; requestedMode?: string } } =>
          typeof row === "object" && row !== null && "objectType" in row,
      )
      .filter((row) => row.objectType === "thread" && row.value.id === s.thread.threadId);
    expect(synced.at(-1)?.value.requestedMode).toBe("edits");
    const next = s.send("Second");
    await s.made.dispatch({ threadId: s.thread.threadId, roundId: next.roundId });
    expect(s.opened).toEqual(["ask", "edits"]);
    expect(s.made.round(next.roundId).executor?.selectedMode).toBe("edits");
  },
  TIMEOUT,
);

test(
  "a stale thread version is refused and nothing changes",
  async () => {
    const s = await modeSite();
    const before = readThread(s.made.store.db, s.thread.threadId);
    const { receipt } = s.change("edits", { baseVersion: "9" });
    expect(receipt).toMatchObject({
      kind: "rejected",
      failure: {
        kind: "threadVersionConflict",
        threadId: s.thread.threadId,
        currentVersion: before?.version,
      },
    });
    expect(readThread(s.made.store.db, s.thread.threadId)).toEqual(before);
    expect(s.changed).toEqual([]);
  },
  TIMEOUT,
);

test(
  "each ceiling limits a raise: the grant, the executor instance and its session policy",
  async () => {
    const limited = (receipt: CommandReceipt) =>
      receipt.kind === "rejected" && receipt.failure.kind === "modeLimited"
        ? { limitedBy: receipt.failure.limitedBy, allowed: receipt.failure.allowedModes }
        : receipt;

    let s = await modeSite();
    expect(limited(s.change("open", { grant: "edits" }).receipt)).toEqual({
      limitedBy: "grant",
      allowed: ["ask", "edits"],
    });
    expect(accepted(s.change("edits", { grant: "edits" }).receipt, "threadModeSet").mode).toBe(
      "edits",
    );

    s = await modeSite({ permission: { ceiling: "edits", selected: "ask" } });
    expect(limited(s.change("open").receipt)).toEqual({
      limitedBy: "executor",
      allowed: ["ask", "edits"],
    });

    s = await modeSite({ modes: ["ask", "edits"] });
    expect(limited(s.change("open").receipt)).toEqual({
      limitedBy: "session",
      allowed: ["ask", "edits"],
    });
    expect(readThread(s.made.store.db, s.thread.threadId)?.requestedMode).toBeUndefined();
  },
  TIMEOUT,
);

test(
  "lowering is always allowed and a delegated child thread keeps its rules",
  async () => {
    const s = await modeSite();
    accepted(s.change("open").receipt, "threadModeSet");
    expect(accepted(s.change("edits", { grant: "ask" }).receipt, "threadModeSet").mode).toBe(
      "edits",
    );
    expect(accepted(s.change("ask", { grant: "ask" }).receipt, "threadModeSet").mode).toBe("ask");
    const thread = readThread(s.made.store.db, s.thread.threadId);
    const child = v.parse(ThreadSchema, {
      ...thread,
      lineage: { kind: "child", parentThreadId: crypto.randomUUID(), effectiveMode: "ask" },
    });
    s.made.store.db.run("UPDATE threads SET data=? WHERE id=?", [JSON.stringify(child), child.id]);
    for (const mode of ["edits", "ask"] as const)
      expect(s.change(mode).receipt).toMatchObject({
        kind: "rejected",
        failure: { kind: "modeLimited", limitedBy: "delegation", allowedModes: [] },
      });
    expect(readThread(s.made.store.db, s.thread.threadId)).toEqual(child);
  },
  TIMEOUT,
);

test(
  "a running round of an executor that changes permission during a run takes the mode as it declares",
  async () => {
    const gate = Promise.withResolvers<void>();
    const pushed: AdapterEventPayload[] = [];
    const s = await modeSite({
      declare: live,
      events: async function* (c) {
        yield started(c);
        yield applied(c, "ask", "now");
        await gate.promise;
        yield* pushed.splice(0);
        yield ended(c);
      },
      invoke: (cmd, c) => {
        if (cmd.kind !== "setPermission") return undefined;
        pushed.push(applied(c, cmd.selected, "nextTool"));
        return { kind: "ok", value: { kind: "written", deliveryId: cmd.deliveryId } };
      },
    });
    const running = s.made.dispatch(s.thread, { modes: s.endpoints });
    await until(() => s.endpoints.has(s.thread.threadId));
    const { receipt, applied: done } = s.change("edits");
    expect(accepted(receipt, "threadModeSet").effectiveAt).toBe("nextTool");
    await done;
    gate.resolve();
    await running;
    expect(s.made.log.commands.filter((cmd) => cmd.kind === "setPermission")).toMatchObject([
      { kind: "setPermission", capability: "changePermissionDuringRun", selected: "edits" },
    ]);
    expect(s.made.round(s.thread.roundId).executor?.selectedMode).toBe("edits");
    expect(readThread(s.made.store.db, s.thread.threadId)?.requestedMode).toBe("edits");
    expect(s.endpoints.size).toBe(0);
  },
  TIMEOUT,
);

test(
  "a running round of an executor that cannot change permission during a run keeps its mode until the next round",
  async () => {
    for (const declare of [
      undefined,
      (d: CapabilityDeclaration): CapabilityDeclaration => ({
        ...live(d),
        permission: { ...d.permission, changeEffective: "restart" },
      }),
    ]) {
      const gate = Promise.withResolvers<void>();
      const s = await modeSite({
        ...(declare ? { declare } : {}),
        events: async function* (c) {
          yield started(c);
          yield applied(c, "ask", "now");
          await gate.promise;
          yield ended(c);
        },
      });
      const running = s.made.dispatch(s.thread, { modes: s.endpoints });
      await until(() => s.made.round(s.thread.roundId).executor !== undefined);
      expect(s.endpoints.size).toBe(0);
      const { receipt, applied: done } = s.change("edits");
      expect(accepted(receipt, "threadModeSet").effectiveAt).toBe("nextTurn");
      await done;
      gate.resolve();
      await running;
      expect(s.made.log.commands.some((cmd) => cmd.kind === "setPermission")).toBe(false);
      expect(s.made.round(s.thread.roundId).executor?.selectedMode).toBe("ask");
      await s.finish(s.thread.roundId);
      const next = s.send("Second");
      await s.made.dispatch({ threadId: s.thread.threadId, roundId: next.roundId });
      expect(s.opened).toEqual(["ask", "edits"]);
    }
  },
  TIMEOUT,
);

test(
  "an approval already waiting is left for the person and the change waits for the next round",
  async () => {
    const gate = Promise.withResolvers<void>();
    const requestId = v.parse(NativeRequestIdSchema, "approval");
    const s = await modeSite({
      declare: live,
      events: async function* (c) {
        yield started(c);
        yield applied(c, "ask", "now");
        yield {
          kind: "requestOpened",
          attemptId: c.attemptId,
          requestId,
          recovery: "liveOnly",
          body: {
            kind: "approval",
            tool: "command",
            choices: [{ key: "allow", scope: "once", allowsEdit: false }],
          },
        };
        await gate.promise;
        yield ended(c);
      },
    });
    const running = s.made.dispatch(s.thread, { modes: s.endpoints });
    await until(() => s.made.rows("todo_requests").length > 0);
    expect(s.endpoints.has(s.thread.threadId)).toBe(true);
    const { receipt, applied: done } = s.change("open");
    expect(accepted(receipt, "threadModeSet").effectiveAt).toBe("nextTurn");
    await done;
    expect(s.made.rows("todo_requests")).toMatchObject([
      { roundId: s.thread.roundId, body: { kind: "approval" }, state: { kind: "open" } },
    ]);
    expect(
      s.made.log.commands.filter(
        (cmd) => cmd.kind === "setPermission" || cmd.kind === "deliverAnswer",
      ),
    ).toEqual([]);
    gate.resolve();
    await running;
    expect(s.made.round(s.thread.roundId).executor?.selectedMode).toBe("ask");
  },
  TIMEOUT,
);

test(
  "a scheduled run of the thread starts in the new mode",
  async () => {
    const s = await modeSite();
    await s.made.dispatch(s.thread);
    await s.finish(s.thread.roundId);
    accepted(s.change("edits").receipt, "threadModeSet");
    const scheduled: ThreadId[] = [];
    scheduledTasks.register({
      store: s.made.store,
      replay: false,
      inspections: new Map(),
      resume() {},
      schedule: (threadId) => scheduled.push(threadId),
      access: {
        store: { ceiling: () => "open", ensureThread: () => true, provisionProject() {} },
      } as unknown as RecoveryContext["access"],
      executors: s.made.instances,
      replayModel: null,
    });
    const tasks = s.made.store.services.scheduledTasks;
    const context = { actor: s.made.actor, transaction: s.made.store, commandId: command() };
    const task = accepted(
      tasks.create(context, {
        projectId: s.made.projectId,
        title: "Nightly check",
        prompt: "Run the check",
        enabled: false,
        target: { kind: "continueThread", threadId: s.thread.threadId },
        rule: { kind: "interval", everyMs: 60_000 },
      }),
      "scheduledTask",
    ).task;
    const { trigger } = accepted(
      tasks.runNow({ actor: s.made.actor, taskId: task.id, commandId: command(), now: Date.now() }),
      "scheduledTrigger",
    );
    expect(trigger.selection?.mode).toBe("edits");
    expect(scheduled).toEqual([s.thread.threadId]);
    if (trigger.dispatch.kind !== "queued") throw Error("The run was not queued");
    await s.made.dispatch({ threadId: s.thread.threadId, roundId: trigger.dispatch.roundId });
    expect(s.opened).toEqual(["ask", "edits"]);
    expect(s.made.round(trigger.dispatch.roundId).executor?.selectedMode).toBe("edits");
  },
  TIMEOUT,
);

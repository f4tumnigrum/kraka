// Live cases 5; required groups ["1.", "2.", "3.", "4.", "5."]
import { expect, test } from "bun:test";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  ChildReceiptSchema,
  ChildResultTransferSchema,
  DelegatedChildRecordSchema,
  type CommandId,
  type DelegatedChildRecord,
  type PermissionMode,
} from "@kraka/protocol";
import { readManaged, readRound, readThread } from "@kraka/environment";
import { accepted } from "../fixtures/common/writer-fixture";
import {
  fixtureGit,
  toolScenario,
  type ToolScenario,
} from "../fixtures/executor/executor-tools-scenario";
import { commandId as id } from "../fixtures/shared/command-id";
import { sealObservationMs } from "../fixtures/common/observation";

type Parent = Awaited<ReturnType<typeof startParent>>;
type Receipt = v.InferOutput<typeof ChildReceiptSchema>;
type Item = {
  childCommandId: CommandId;
  projectId: string;
  instruction: string;
  checkout: "shared" | "isolated";
  instanceId?: string;
  model?: { id: string; options: Record<string, string> };
  requestedMode?: PermissionMode;
};
const item = (f: ToolScenario, instruction: string, extra: Partial<Item> = {}): Item => ({
  childCommandId: id(),
  projectId: f.project.id,
  instruction,
  checkout: "shared",
  ...extra,
});
/** Each parent has its own attempt and its own registered tool scope. */
async function startParent(f: ToolScenario, text: string, requestedMode?: PermissionMode) {
  const started = accepted(
    (
      await f.send("thread.start", {
        projectId: f.project.id,
        worktreeId: null,
        ...(requestedMode && { requestedMode }),
        content: { text, references: [], attachments: [] },
      })
    ).receipt,
    "threadStarted",
  );
  await f.until("installed", { attempt: started.attemptId });
  await f.until("start", { attempt: started.attemptId });
  return started;
}
async function launch(
  f: ToolScenario,
  parent: Parent,
  mode: "topLevel" | "delegate",
  items: Item[],
  command = id(),
) {
  return accepted(
    await f.callTool(
      parent.attemptId,
      "launchChildren",
      { threadId: parent.threadId, mode, items },
      command,
    ),
    "childrenAccepted",
  ).items;
}
/** Waits for the peer to open and start the accepted child, then names its attempt. */
async function running(f: ToolScenario, receipt: Receipt | undefined) {
  if (receipt?.kind !== "accepted")
    throw Error("Expected an accepted child, got " + JSON.stringify(receipt));
  const round = f.read((db) => readRound(db, receipt.roundId));
  if (!round) throw Error("Missing recorded child round " + receipt.roundId);
  const attempt = round.attempt.attemptId;
  const opened = await f.until("open", { attempt });
  await f.until("installed", { attempt });
  await f.until("start", { attempt });
  return { ...receipt, attempt, opened };
}
const starts = (f: ToolScenario, attempt?: string) =>
  f.log.items.filter((x) => x.event === "start" && (!attempt || x.attempt === attempt)).length;
const stops = (f: ToolScenario, attempt: string) =>
  f.log.items.filter((x) => x.event === "stop" && x.attempt === attempt).length;
function savedChild(f: ToolScenario, task: string) {
  return f.read((db) => {
    const row = db
      .query<{ data: string }, [string]>("SELECT data FROM delegated_children WHERE task=?")
      .get(task);
    return row ? v.parse(DelegatedChildRecordSchema, JSON.parse(row.data)) : null;
  });
}
function transfer(f: ToolScenario, child: DelegatedChildRecord) {
  return f.read((db) => {
    const row = db
      .query<{ data: string }, [string]>("SELECT data FROM child_result_transfers WHERE id=?")
      .get(child.returnTransferId);
    return row ? v.parse(ChildResultTransferSchema, JSON.parse(row.data)) : null;
  });
}
const counts = (f: ToolScenario) =>
  f.read((db) =>
    Object.fromEntries(
      ["threads", "child_launches", "delegated_children", "child_launch_plans", "managed_worktrees"]
        .map((table) => [
          table,
          db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()?.n,
        ])
        .concat([["starts", starts(f)]]),
    ),
  );
const status = (f: ToolScenario, parent: { attemptId: string; threadId: string }, taskId: string) =>
  f.callTool(parent.attemptId as Parent["attemptId"], "readChild", {
    threadId: parent.threadId,
    taskId,
    waitMs: 0,
  });
const refusedAs = (kind: string) => ({ kind: "rejected", failure: { kind } });

test(
  "1. Independent and delegated work (J-2.1)",
  async () =>
    toolScenario(async (f) => {
      console.log("Local delegation fixture", fixtureGit(f.cwd, "--version"));
      // The worktrees share this setting, so no platform rewrites the bytes the case compares.
      fixtureGit(f.cwd, "config", "core.autocrlf", "false");
      const parent = await startParent(f, "parent"),
        other = await startParent(f, "other parent");
      const base = fixtureGit(f.cwd, "rev-parse", "HEAD");
      const marker = "parent-marker.txt";
      writeFileSync(join(f.cwd, marker), "left by the parent");
      const explicit = {
        instanceId: "secondary",
        model: { id: "model-b", options: { effort: "high" } },
        requestedMode: "ask" as const,
      };
      const rootItems = [
          item(f, "independent shared"),
          item(f, "independent isolated", { checkout: "isolated" }),
        ],
        childItems = [
          item(f, "delegated shared", explicit),
          item(f, "delegated isolated", { checkout: "isolated", ...explicit }),
        ];
      const initial = starts(f);
      const rootBatch = id(),
        childBatch = id();
      // Both batches go out together, and each puts a shared and an isolated checkout on one
      // instance: the default one for the roots, the named one for the children. Four threads
      // then start at once in three directories on two instances.
      const [roots, children] = await Promise.all([
        launch(f, parent, "topLevel", rootItems, rootBatch),
        launch(f, parent, "delegate", childItems, childBatch),
      ]);
      for (const [receipts, items] of [
        [roots, rootItems],
        [children, childItems],
      ] as const)
        expect(receipts.map((receipt) => [receipt.kind, receipt.childCommandId])).toEqual(
          items.map((entry) => ["accepted", entry.childCommandId]),
        );
      const tasks = new Set<string>();
      for (const [receipts, items, delegated] of [
        [roots, rootItems, false],
        [children, childItems, true],
      ] as const)
        for (const [index, receipt] of receipts.entries()) {
          const wanted = items[index];
          if (!wanted) throw Error("Missing launch item");
          const child = await running(f, receipt);
          tasks.add(child.taskId);
          const thread = f.read((db) => readThread(db, child.threadId)),
            round = f.read((db) => readRound(db, child.roundId)),
            projectRoot = f.project.root?.realPath;
          if (!thread?.directory || !projectRoot) throw Error("Missing child thread directory");
          const record = savedChild(f, child.taskId);
          expect(thread.lineage).toEqual(
            delegated ? { kind: "child", parentThreadId: parent.threadId } : { kind: "root" },
          );
          expect(String(round?.place)).toBe("1");
          // Only a delegated child is bound to the round that launched it.
          if (delegated)
            expect(record).toMatchObject({
              childCommandId: wanted.childCommandId,
              parentThreadId: parent.threadId,
              parentRoundId: parent.roundId,
              childThreadId: child.threadId,
              childRoundId: child.roundId,
              state: { kind: "queued" },
            });
          else expect(record).toBeNull();
          const chosen = wanted.instanceId
            ? { instance: "secondary", model: explicit.model, mode: "ask" }
            : { instance: "primary", model: { id: "model-a", options: {} }, mode: "edits" };
          expect(child.opened.instanceId).toBe(chosen.instance);
          expect(child.opened.setup).toMatchObject({
            model: chosen.model,
            permission: { selected: chosen.mode },
          });
          if (record)
            expect(record).toMatchObject({
              instanceId: chosen.instance,
              model: chosen.model,
              requestedMode: chosen.mode,
              effectiveMode: chosen.mode,
            });
          else expect(thread.requestedMode).toBe(chosen.mode as PermissionMode);

          const checkout = accepted(
            await f.callTool(child.attempt, "inspectCheckout", { threadId: child.threadId }),
            "checkoutObserved",
          ).checkout;
          if (checkout.kind !== "available")
            throw Error("Missing checkout for " + wanted.instruction);
          expect(checkout.binding).toEqual(thread.directory);
          expect(child.opened.setup?.workingDirectory).toBe(checkout.path);
          expect(fixtureGit(checkout.path, "rev-parse", "HEAD")).toBe(base);
          const branch = fixtureGit(checkout.path, "branch", "--show-current");
          if (wanted.checkout === "shared") {
            expect(checkout.path).toBe(projectRoot);
            expect(checkout.shared).toBe(true);
            expect(branch).toBe("main");
            expect(existsSync(join(checkout.path, marker))).toBe(true);
          } else {
            const claim = f.read((db) =>
              thread.worktreeId ? readManaged(db, thread.worktreeId) : null,
            );
            expect(claim?.claim).toMatchObject({
              threadId: child.threadId,
              branch,
              phase: { kind: "ready", origin: { commit: base } },
            });
            expect(claim?.directory.realPath).toBe(checkout.path);
            expect(checkout.path).not.toBe(projectRoot);
            expect(checkout.shared).toBe(false);
            expect(branch).toMatch(/^kraka\/wt-/);
            // The pinned tree only: the parent's uncommitted marker never reaches it.
            expect(readdirSync(checkout.path).filter((name) => name !== ".git")).toEqual(
              fixtureGit(checkout.path, "ls-tree", "-r", "--name-only", base).split("\n"),
            );
            expect(fixtureGit(checkout.path, "status", "--porcelain")).toBe("");
          }
        }
      expect(tasks.size).toBe(4);

      // New defaults do not move a command that already has its receipt.
      await f.config("secondary", "model-a", "1");
      await f.control("default", { project: f.project.id, instance: "secondary" });
      expect(await launch(f, parent, "topLevel", rootItems, rootBatch)).toEqual(roots);
      expect(await launch(f, parent, "delegate", childItems, childBatch)).toEqual(children);
      expect(await launch(f, parent, "delegate", [...childItems].reverse())).toEqual(
        [...children].reverse(),
      );
      await f.control("fence");
      expect(starts(f)).toBe(initial + 4);
      for (const receipt of [...roots, ...children]) {
        const child = await running(f, receipt);
        expect(starts(f, child.attempt)).toBe(1);
      }
      expect(f.read((db) => db.query("SELECT count(*) AS n FROM managed_worktrees").get())).toEqual(
        { n: 2 },
      );
      const [root] = roots,
        [child] = children;
      if (root?.kind !== "accepted" || child?.kind !== "accepted") throw Error("Missing receipts");
      // An independent root is not a child of its launcher, and a task belongs to one parent.
      expect(await status(f, parent, root.taskId)).toMatchObject(refusedAs("notFound"));
      expect(await status(f, other, child.taskId)).toMatchObject(refusedAs("notFound"));
      expect(accepted(await status(f, parent, child.taskId), "childStatus").child).toMatchObject({
        taskId: child.taskId,
        threadId: child.threadId,
        state: { kind: "working" },
      });
    }),
  120000,
);

test(
  "2. Whole-batch authorization (S-AUTO-019)",
  async () =>
    toolScenario(async (f) => {
      const parent = await startParent(f, "limited parent", "ask"),
        other = await startParent(f, "other parent");
      const before = counts(f);
      for (const mode of ["delegate", "topLevel"] as const)
        for (const wide of [
          item(f, "wider than the parent", { requestedMode: "open" }),
          item(f, "wider isolated", { requestedMode: "edits", checkout: "isolated" }),
        ]) {
          const refusal = await f.callTool(parent.attemptId, "launchChildren", {
            threadId: parent.threadId,
            mode,
            items: [item(f, "fits"), wide, item(f, "fits isolated", { checkout: "isolated" })],
          });
          expect(refusal).toMatchObject(refusedAs("invalidState"));
          // The fence answers after every launch the writer had queued before it.
          await f.control("fence");
          expect(counts(f)).toEqual(before);
        }
      // The same parent, with its ceiling unchanged, still launches what fits it.
      const [fits] = await launch(f, parent, "delegate", [
        item(f, "fits", { requestedMode: "ask" }),
      ]);
      const child = await running(f, fits);
      expect(savedChild(f, child.taskId)).toMatchObject({
        requestedMode: "ask",
        effectiveMode: "ask",
      });
      expect(child.opened.setup).toMatchObject({ permission: { selected: "ask" } });
      // The other parent's wider scope does not lend its ceiling to this one.
      const [wider] = await launch(f, other, "delegate", [
        item(f, "wider under its own parent", { requestedMode: "edits" }),
      ]);
      expect(savedChild(f, (await running(f, wider)).taskId)).toMatchObject({
        effectiveMode: "edits",
      });
      await f.control("fence");
      expect(counts(f)).toEqual({
        ...before,
        threads: (before.threads ?? 0) + 2,
        child_launches: (before.child_launches ?? 0) + 2,
        delegated_children: (before.delegated_children ?? 0) + 2,
        child_launch_plans: (before.child_launch_plans ?? 0) + 2,
        starts: (before.starts ?? 0) + 2,
      });
    }),
  120000,
);

test(
  "3. Pending approval (S-AUTO-020)",
  async () =>
    toolScenario(async (f) => {
      const parent = await startParent(f, "parent"),
        other = await startParent(f, "other parent");
      const [asks, independent] = await Promise.all(
        (
          await launch(f, parent, "delegate", [item(f, "asks first"), item(f, "keeps working")])
        ).map((receipt) => running(f, receipt)),
      );
      if (!asks || !independent) throw Error("Missing children");
      const childDevice = await f.device("owner", asks.threadId),
        parentDevice = await f.device("owner", parent.threadId);
      const approval = () => {
        const row = Object.values(childDevice.cache.read().rows)
          .map((r) => r.row)
          .find((r) => r?.objectType === "todoRequest" && r.value.body.kind === "approval");
        return row?.objectType === "todoRequest" ? row.value : null;
      };
      const parentPhase = () =>
        Object.values(parentDevice.cache.read().rows)
          .map((r) => r.row)
          .flatMap((r) =>
            r?.objectType === "round" && r.value.id === parent.roundId
              ? [r.value.attempt.phase.kind]
              : [],
          )[0];
      const target = { threadId: parent.threadId, taskId: asks.taskId };
      const waiting = f.callTool(parent.attemptId, "readChild", { ...target, waitMs: 45000 });
      await f.until("waitRegistered", { taskId: asks.taskId });
      await f.control("approval", { attempt: asks.attempt, text: "" });
      await childDevice.until(() => !!approval(), "sealed child approval");
      const open = approval();
      if (!open) throw Error("Missing child approval");
      expect(accepted(await waiting, "childStatus").child).toEqual({
        taskId: asks.taskId,
        childCommandId: asks.childCommandId,
        threadId: asks.threadId,
        state: { kind: "waitingApproval", roundId: asks.roundId, requestId: open.id },
      });
      expect(open).toMatchObject({
        threadId: asks.threadId,
        roundId: asks.roundId,
        state: { kind: "open" },
      });
      expect(await status(f, other, asks.taskId)).toMatchObject(refusedAs("notFound"));

      // The second wait blocks on a child that keeps working while the parent goes on.
      const since = f.log.items.length,
        blockedCommand = id();
      const blocked = f.callTool(
        parent.attemptId,
        "readChild",
        { threadId: parent.threadId, taskId: independent.taskId, waitMs: 45000 },
        blockedCommand,
      );
      await f.until(
        "waitRegistered",
        { taskId: independent.taskId, commandId: blockedCommand },
        since,
      );
      const activity = "parent progress while a child wait is pending";
      await f.control("activity", { attempt: parent.attemptId, text: activity });
      const parentActivity = () =>
        Object.values(parentDevice.cache.read().rows)
          .map((r) => r.row)
          .filter((r) => r?.objectType === "message" && r.value.text === activity);
      await parentDevice.until(() => parentActivity().length === 1, "committed parent activity");
      expect(parentActivity()[0]?.value).toMatchObject({
        threadId: parent.threadId,
        roundId: parent.roundId,
      });
      expect(parentPhase()).toBe("working");
      expect(f.log.items.some((x) => x.event === "completed" && x.id === blockedCommand)).toBe(
        false,
      );
      const result = "independent child finished";
      await f.control("finish", { attempt: independent.attempt, text: result });
      expect(accepted(await blocked, "childStatus").child.state).toEqual({
        kind: "completed",
        result,
      });

      // Neither wait answered the approval. It stays open until the authorized owner decides.
      await f.control("fence");
      expect(f.log.items.filter((x) => x.event === "reply")).toHaveLength(0);
      expect(approval()).toMatchObject({ id: open.id, state: { kind: "open" } });
      expect(accepted(await status(f, parent, asks.taskId), "childStatus").child.state).toEqual({
        kind: "waitingApproval",
        roundId: asks.roundId,
        requestId: open.id,
      });
      expect(parentPhase()).toBe("working");
      const todo = { threadId: asks.threadId, todoRequestId: open.id };
      accepted(
        await childDevice.client.rpc("todo.decide", {
          ...todo,
          decision: { kind: "approval", choiceKey: "allow", scope: "once", decision: "allow" },
        }),
        "todoAnswerStored",
      );
      await f.until("reply", { attempt: asks.attempt });
      expect(f.log.items.filter((x) => x.event === "reply")).toHaveLength(1);
      await childDevice.until(() => approval()?.state.kind !== "open", "decided child approval");
      expect(accepted(await status(f, parent, asks.taskId), "childStatus").child.state).toEqual({
        kind: "working",
      });
      expect(parentPhase()).toBe("working");
    }),
  120000,
);

test(
  "4. Result and cancellation (S-THREAD-034, S-THREAD-038, S-WORK-048)",
  async () =>
    toolScenario(async (f) => {
      const parent = await startParent(f, "parent"),
        other = await startParent(f, "other parent");
      const [root] = await launch(f, parent, "topLevel", [item(f, "independent root")]);
      const independent = await running(f, root);
      const [completes, sibling, raised, cancelled] = await Promise.all(
        (
          await launch(f, parent, "delegate", [
            item(f, "completes"),
            item(f, "keeps working"),
            item(f, "raised by the owner"),
            item(f, "cancelled by its parent"),
          ])
        ).map((receipt) => running(f, receipt)),
      );
      if (!completes || !sibling || !raised || !cancelled) throw Error("Missing children");
      const text = "the known result";
      await f.control("finish", { attempt: completes.attempt, text });
      const original = savedChild(f, completes.taskId);
      if (!original) throw Error("Missing completed child");
      await f.until("returnCommitted", { transferId: original.returnTransferId });
      const completed = savedChild(f, completes.taskId);
      expect(completed?.state).toEqual({ kind: "completed", result: text });
      const returned = completed && transfer(f, completed);
      if (returned?.state.kind !== "returned") throw Error("Expected a returned result");

      // A valid explicit cancel while the parent is active stops that child once.
      const cancel = id(),
        target = { threadId: parent.threadId, taskId: cancelled.taskId };
      const first = accepted(
        await f.callTool(parent.attemptId, "cancelChild", target, cancel),
        "childStatus",
      );
      await f.until("stop", { attempt: cancelled.attempt });
      expect(
        accepted(await f.callTool(parent.attemptId, "cancelChild", target, cancel), "childStatus"),
      ).toEqual(first);
      expect(
        accepted(
          await f.callTool(parent.attemptId, "readChild", { ...target, waitMs: 45000 }),
          "childStatus",
        ).child.state,
      ).toEqual({ kind: "cancelled" });

      // The owner raises one child above its parent. The genuine task ID no longer stops it.
      await f.control("raiseMode", { threadId: raised.threadId, mode: "open" });
      const refused = await f.callTool(parent.attemptId, "cancelChild", {
        threadId: parent.threadId,
        taskId: raised.taskId,
      });
      expect(refused).toEqual({
        kind: "rejected",
        commandId: refused.commandId,
        failure: {
          kind: "missingPermission",
          permission: "thread.send",
          target: { kind: "thread", threadId: raised.threadId },
        },
      });
      // Another parent's scope reaches none of these tasks, and a late cancel keeps the result.
      for (const task of [completes, sibling, raised])
        expect(
          await f.callTool(other.attemptId, "cancelChild", {
            threadId: other.threadId,
            taskId: task.taskId,
          }),
        ).toMatchObject(refusedAs("notFound"));
      expect(
        accepted(
          await f.callTool(parent.attemptId, "cancelChild", {
            threadId: parent.threadId,
            taskId: completes.taskId,
          }),
          "childStatus",
        ).child.state,
      ).toEqual({ kind: "completed", result: text });
      await f.control("fence");
      expect([raised, sibling, completes, independent].map((x) => stops(f, x.attempt))).toEqual([
        0, 0, 0, 0,
      ]);
      expect(stops(f, cancelled.attempt)).toBe(1);

      // Stopping the parent stops the one running child it still owns and may act on.
      accepted(
        (
          await f.send("round.stop", {
            threadId: parent.threadId,
            attemptId: parent.attemptId,
          })
        ).receipt,
        "actionAccepted",
      );
      await f.until("stop", { attempt: parent.attemptId });
      await f.until("stop", { attempt: sibling.attempt });

      // Reopen the parent with a new attempt and read the delegation back.
      const next = await f.input(parent.threadId, "reopen the parent");
      await f.until("installed", { attempt: next.attemptId });
      await f.until("start", { attempt: next.attemptId });
      const reopened = { attemptId: next.attemptId, threadId: parent.threadId };
      expect(
        accepted(
          await f.callTool(next.attemptId, "readChild", {
            threadId: parent.threadId,
            taskId: sibling.taskId,
            waitMs: 45000,
          }),
          "childStatus",
        ).child.state,
      ).toEqual({ kind: "cancelled" });
      expect(accepted(await status(f, reopened, completes.taskId), "childStatus").child).toEqual({
        taskId: completes.taskId,
        childCommandId: completes.childCommandId,
        threadId: completes.threadId,
        state: { kind: "completed", result: text },
      });
      expect(accepted(await status(f, reopened, raised.taskId), "childStatus").child.state).toEqual(
        { kind: "working" },
      );
      await f.control("fence");
      expect(
        [sibling, cancelled, raised, completes, independent].map((x) => stops(f, x.attempt)),
      ).toEqual([1, 1, 0, 0, 0]);
      expect(stops(f, parent.attemptId)).toBe(1);
      // The independent root was never the parent's to stop.
      expect(f.read((db) => readRound(db, independent.roundId))?.attempt.phase.kind).toBe(
        "working",
      );
      expect(await status(f, reopened, independent.taskId)).toMatchObject(refusedAs("notFound"));

      expect(completed && transfer(f, completed)).toEqual(returned);
      expect(savedChild(f, completes.taskId)).toEqual(completed);
      const reader = await f.device("mobile", parent.threadId);
      const seen = () =>
        Object.values(reader.cache.read().childTransfers ?? {}).find((t) => t.id === returned.id);
      await reader.until(() => seen()?.state.kind === "returned", "sealed parent return");
      expect(seen()).toEqual(returned);
      const messages = Object.values(reader.cache.read().rows)
        .map((r) => r.row)
        .filter((r) => r?.objectType === "message" && r.value.text === text);
      expect(messages).toHaveLength(1);
      expect(messages[0]?.value).toMatchObject({
        id: returned.state.parentMessageId,
        threadId: parent.threadId,
        roundId: parent.roundId,
        text,
      });
    }),
  150000,
);

async function recoverAfter(stop: "childSettled" | "parentMessageCommitted" | "returnCommitted") {
  await toolScenario(async (f) => {
    const parent = await startParent(f, "parent"),
      other = await startParent(f, "other parent");
    const child = await running(f, (await launch(f, parent, "delegate", [item(f, "child")]))[0]);
    expect(await status(f, other, child.taskId)).toMatchObject(refusedAs("notFound"));
    // Both parents end before the crash, so the restarts only have the child's return to recover.
    const owner = await f.device("owner", parent.threadId),
      second = await f.device("owner", other.threadId);
    for (const [device, done] of [
      [owner, parent],
      [second, other],
    ] as const) {
      await f.control("finish", { attempt: done.attemptId, text: "parent finished" });
      await device.until(
        () =>
          Object.values(device.cache.read().rows).some(
            (r) =>
              r.row?.objectType === "round" &&
              r.row.value.id === done.roundId &&
              r.row.value.attempt.phase.kind === "finished",
          ),
        "sealed parent round " + done.roundId,
        sealObservationMs,
      );
    }
    const text = "result kept across " + stop;
    await f.control("finish", { attempt: child.attempt, text });
    const boundary = await f.until(stop);
    const original = savedChild(f, child.taskId);
    if (!original) throw Error("Missing child record at " + stop);
    expect(original.state).toEqual({ kind: "completed", result: text });
    const before = transfer(f, original);
    if (!before) throw Error("Missing transfer at " + stop);
    expect(before).toMatchObject({
      id: original.returnTransferId,
      result: text,
      version: stop === "returnCommitted" ? "2" : "1",
      state: { kind: stop === "returnCommitted" ? "returned" : "pending" },
    });
    const stored = () =>
      f.read((db) =>
        db
          .query<{ message: string; returned_at: number }, [string]>(
            "SELECT message,returned_at FROM parent_result_messages WHERE transfer=?",
          )
          .all(before.id),
      );
    expect(stored()).toHaveLength(stop === "childSettled" ? 0 : 1);
    const ledger = { all: starts(f), child: starts(f, child.attempt) };
    expect(ledger.child).toBe(1);

    // Only the daemon dies. The peer ledger and the state directory stay.
    await f.restart(true);
    expect(transfer(f, original)).toEqual(before);
    await f.restart(true);
    expect(transfer(f, original)).toEqual(before);
    const since = f.log.items.length;
    await f.control("release");
    if (stop === "returnCommitted")
      // Redelivering the notice for a result that already returned changes nothing.
      expect(await f.control("return", { transferId: before.id })).toEqual(before);
    else await f.until("returnCommitted", { transferId: before.id }, since);

    const winner = transfer(f, original);
    if (winner?.state.kind !== "returned") throw Error("Expected a returned result after " + stop);
    expect(winner).toMatchObject({ id: before.id, version: "2", result: text });
    expect(winner).toMatchObject({
      parentThreadId: parent.threadId,
      parentRoundId: parent.roundId,
    });
    if (boundary.parentMessageId)
      expect({ id: boundary.parentMessageId, at: boundary.returnedAt }).toEqual({
        id: winner.state.parentMessageId,
        at: winner.state.returnedAt,
      });
    if (before.state.kind === "returned") expect(winner).toEqual(before);
    expect(stored()).toEqual([
      { message: winner.state.parentMessageId, returned_at: winner.state.returnedAt },
    ]);
    expect(savedChild(f, child.taskId)).toEqual(original);

    const reader = await f.device("mobile", parent.threadId);
    const seen = () =>
      Object.values(reader.cache.read().childTransfers ?? {}).find((t) => t.id === before.id);
    await reader.until(() => seen()?.state.kind === "returned", "sealed parent return");
    expect(seen()).toEqual(winner);
    const messages = Object.values(reader.cache.read().rows)
      .map((r) => r.row)
      .filter((r) => r?.objectType === "message" && r.value.text === text);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.value).toMatchObject({
      id: winner.state.parentMessageId,
      threadId: parent.threadId,
      roundId: parent.roundId,
    });
    await f.control("fence");
    expect({ all: starts(f), child: starts(f, child.attempt) }).toEqual(ledger);
    expect(f.read((db) => db.query("SELECT count(*) AS n FROM delegated_children").get())).toEqual({
      n: 1,
    });
  }, stop);
}
test("5. Recovery at each commit", async () => {
  for (const stop of ["childSettled", "parentMessageCommitted", "returnCommitted"] as const) {
    await recoverAfter(stop);
    console.log("Recovered at " + stop);
  }
}, 300000);

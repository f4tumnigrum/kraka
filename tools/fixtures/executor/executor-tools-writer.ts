import * as v from "valibot";
import { startWriter } from "@kraka/daemon/testing";
import {
  worktreeWorkerCommand,
  runWorktreeWorker,
  prepareChildResultTransfer,
  readThread,
  type EnvironmentStore,
} from "@kraka/environment";
import {
  AttemptIdSchema,
  ChildResultTransferIdSchema,
  ChildTaskIdSchema,
  MessageIdSchema,
  PermissionModeSchema,
  ProjectIdSchema,
  ThreadIdSchema,
  ThreadSchema,
  ExecutorInstanceIdSchema,
} from "@kraka/protocol";
import { toolFamily, nativeEvent } from "@kraka/adapter-replay/testing";
if (process.argv[2] === worktreeWorkerCommand) {
  await runWorktreeWorker(process.argv[3]);
  process.exit(0);
}
const [dir, stop, hold] = process.argv.slice(2);
if (!dir || !process.send) throw Error("Expected private writer");
const publish = process.send.bind(process);
const recovery = Promise.withResolvers<void>();
const barrier = Promise.withResolvers<void>();
let fixtureNow = Date.now();
let dropReceiptCommand: string | null = null;
let refuseInputCommand: string | null = null;
let store: EnvironmentStore;
const family = await toolFamily(publish);
const writer = await startWriter(dir, null, {
  options: { families: [family] },
  probe: {
    opened(s) {
      store = s;
      s.services.attachments.clock = () => fixtureNow;
      s.services.attachments.observer = (event) => publish({ event: event.kind, ...event });
      s.services.childTransfers.afterCommit = async (event) => {
        publish({ event: event.kind, ...event });
        if (event.kind === stop) await barrier.promise;
      };
      if (hold === "hold") s.services.childTransfers.beforeRecovery = () => recovery.promise;
      s.services.delegation.observer = (event) => publish({ event: event.kind, ...event });
    },
    beforeInputReceipt(request, receipt, deliver) {
      if (
        request.method === "input.send" &&
        receipt.kind === "accepted" &&
        receipt.result.kind === "inputScheduled" &&
        request.commandId === dropReceiptCommand
      ) {
        dropReceiptCommand = null;
        const claims = request.payload.content.attachments.map((reference) => {
          const attachment = store.services.attachments.record(reference.id);
          return { reference, claim: attachment?.claim };
        });
        publish({
          event: "claimCommitted",
          commandId: request.commandId,
          messageId: receipt.result.messageId,
          references: request.payload.content.attachments,
          claims,
        });
        return;
      }
      deliver();
    },
    threadCommand(request) {
      if (request.method === "input.send" && request.commandId === refuseInputCommand) {
        refuseInputCommand = null;
        return {
          kind: "rejected",
          commandId: request.commandId,
          failure: { kind: "invalidState" },
        };
      }
      return null;
    },
  },
});
if (writer.kind !== "ready") throw Error("Expected owned writer");
publish({ event: "ready", publication: writer.instance });
const control = v.variant("action", [
  v.object({
    action: v.picklist(["question", "approval", "finish", "activity"]),
    attempt: AttemptIdSchema,
    text: v.string(),
  }),
  v.object({ action: v.picklist(["release", "fence", "close"]) }),
  v.object({ action: v.literal("dropReceipt"), commandId: v.string() }),
  v.object({ action: v.literal("refuseInput"), commandId: v.string() }),
  v.object({ action: v.literal("advanceClock"), at: v.number() }),
  v.object({
    action: v.literal("default"),
    project: ProjectIdSchema,
    instance: ExecutorInstanceIdSchema,
  }),
  v.object({ action: v.literal("replay"), taskId: ChildTaskIdSchema }),
  v.object({
    action: v.literal("raiseMode"),
    threadId: ThreadIdSchema,
    mode: PermissionModeSchema,
  }),
  v.object({ action: v.literal("return"), transferId: ChildResultTransferIdSchema }),
  v.object({ action: v.literal("conflict"), transferId: ChildResultTransferIdSchema }),
]);
process.on("message", async (raw) => {
  const { id } = v.parse(v.object({ id: v.string() }), raw);
  try {
    const msg = v.parse(control, raw);
    let result: unknown = true;
    switch (msg.action) {
      case "question":
      case "approval":
      case "finish":
      case "activity":
        nativeEvent(msg.attempt, msg.action, msg.text);
        break;
      case "raiseMode": {
        // No signed request changes a thread's mode yet. This stands in for the owner doing so.
        const thread = readThread(store.db, msg.threadId);
        if (!thread) throw Error("Missing thread");
        const raised = v.parse(ThreadSchema, {
          ...thread,
          requestedMode: msg.mode,
          version: String(BigInt(thread.version) + 1n),
        });
        store.db.transaction(() => {
          store.db.run("UPDATE threads SET data=? WHERE id=?", [JSON.stringify(raised), raised.id]);
          store.sync.record([{ objectType: "thread", value: raised }]);
        })();
        store.sync.notify();
        break;
      }
      case "release":
        recovery.resolve();
        break;
      case "dropReceipt":
        dropReceiptCommand = msg.commandId;
        break;
      case "refuseInput":
        refuseInputCommand = msg.commandId;
        break;
      case "advanceClock":
        fixtureNow = msg.at;
        result = store.services.attachments.expire(fixtureNow);
        break;
      case "fence":
        break;
      case "default":
        store.db.run("UPDATE project_executor_defaults SET instance=? WHERE project=?", [
          msg.instance,
          msg.project,
        ]);
        break;
      case "replay": {
        const r = await store.services.childTransfers.read(msg.taskId);
        if (!r) throw Error("Missing child");
        const t = prepareChildResultTransfer(r);
        if (t.kind !== "ok") throw Error("Missing completion");
        result = await store.services.childTransfers.settle(r, t.value);
        break;
      }
      case "conflict": {
        const t = await store.services.childTransfers.readTransfer(msg.transferId);
        if (!t) throw Error("Missing transfer");
        result = await store.services.childTransfers.markReturned(
          t.id,
          v.parse(MessageIdSchema, "conflict"),
          0,
          t.version,
        );
        break;
      }
      case "return":
        result = await store.services.childTransfers.returnToParent(msg.transferId);
        break;
      case "close":
        recovery.resolve();
        barrier.resolve();
        await writer.close();
        break;
    }
    publish({ event: "ack", id, result });
    if (msg.action === "close") process.disconnect?.();
  } catch (e) {
    publish({ event: "error", id, reason: e instanceof Error ? e.message : "fixture failure" });
  }
});
process.on("disconnect", () => process.exit(0));

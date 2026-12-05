import { ownerForUpload } from "./attachments";
import { isTerminalRoundPhase } from "@kraka/protocol";
import { changeThreadLifecycle } from "./thread-lifecycle";
import * as v from "valibot";
import {
  ThreadSchema,
  ThreadIdSchema,
  RoundIdSchema,
  MessageSchema,
  MessageIdSchema,
  RoundSchema,
  type CommandId,
  type CommandReceipt,
  type ExecutorInstanceId,
  type SignedRequest,
  REQUEST_METHODS,
  type Thread,
  type ThreadId,
  type ThreadModeRequest,
} from "@kraka/protocol";
import { type EnvironmentStore, readProject, readThread } from "../store/store";
import { allocateScratch } from "../project/project-registration";

import {
  recordCommand,
  reject,
  type CommandContext,
  type LocalActor,
} from "../store/command-receipts";
import { acceptIsolatedStart } from "../worktree/isolated-start";
import { selection } from "../worktree/worktree-storage";
import { threadDirectory } from "../worktree/thread-directory";
type Start = Extract<SignedRequest, { method: "thread.start" }>["payload"];
export function acceptFirstInput({
  verifiedActor,
  commandId,
  threadStart,
  transaction,
  validate,
  selected,
  independentRoot = false,
}: {
  verifiedActor: LocalActor;
  commandId: CommandId;
  threadStart: Start;
  independentRoot?: boolean;
  selected?: (roundId: string) => void;
  validate?: () =>
    | "notFound"
    | "invalidState"
    | "unsupported"
    | { kind: "executorDisabled"; instanceId: ExecutorInstanceId }
    | null;
  transaction: EnvironmentStore;
}) {
  const { projectId, worktreeId, content } = threadStart;
  return recordCommand(
    { actor: verifiedActor, commandId, transaction },
    REQUEST_METHODS.startThread,
    threadStart,
    { kind: "project", projectId },
    () => {
      const invalid = validate?.();
      if (typeof invalid === "string") return reject(commandId, invalid);
      if (invalid) return { kind: "rejected" as const, commandId, failure: invalid };
      const project = readProject(transaction.db, projectId);
      const scratch = project?.source?.kind === "scratch" && worktreeId === null;
      if (
        !project ||
        (!project.root && !scratch) ||
        project.environmentId !== verifiedActor.environmentId
      )
        return reject(commandId, "notFound");
      if (content.references.some((ref) => ref.kind !== "mention"))
        return reject(commandId, "unsupported");
      const root = project.root;
      if (worktreeId === null && root && transaction.services.rollbacks.reserves(root.realPath))
        return reject(commandId, "invalidState");
      const threadId = v.parse(ThreadIdSchema, crypto.randomUUID()),
        roundId = v.parse(RoundIdSchema, crypto.randomUUID());
      const messageId = v.parse(MessageIdSchema, crypto.randomUUID());
      const claim = transaction.services.attachments.prepareClaim(
        content.attachments.map((reference) => ({ reference })),
        {
          owner: ownerForUpload(verifiedActor),
          threadId,
          projectId,
          address: { commandId, threadId, messageId },
        },
        transaction.services.attachments.clock(),
      );
      if (claim.kind === "rejected")
        return {
          kind: "rejected",
          commandId,
          failure: {
            kind: "attachmentRefused",
            attachmentId: claim.attachmentId,
            reason: claim.reason,
          },
        };
      const directory =
        worktreeId !== null
          ? acceptIsolatedStart({
              actor: verifiedActor,
              commandId,
              transaction,
              project,
              threadId,
              roundId,
              worktreeId,
              selectedOrigin: selection(transaction.db, verifiedActor.id, projectId, worktreeId),
            })
          : root
            ? { kind: "projectRoot", directoryId: root.directoryId, generation: root.generation }
            : allocateScratch(transaction.db, transaction.writer, project, threadId);
      if (!directory) return reject(commandId, "invalidState");
      const held =
        directory.kind === "managedWorktree" &&
        "ownerThreadId" in directory &&
        directory.ownerThreadId === threadId;
      const thread = v.parse(ThreadSchema, {
        id: threadId,
        projectId,
        worktreeId,
        title: content.text,
        ...((threadStart.requestedMode ?? threadStart.permission)
          ? { requestedMode: threadStart.requestedMode ?? threadStart.permission }
          : {}),
        version: "1",
        lineage:
          verifiedActor.executor && !independentRoot
            ? { kind: "child", parentThreadId: verifiedActor.executor.threadId }
            : { kind: "root" },
        lifecycle: {
          archivedAt: null,
          state: {
            kind: "active",
            pinnedAt: null,
            pinPosition: null,
            manualPosition: null,
            snoozedUntil: null,
          },
        },
        directory,
      });
      if (!held && !threadDirectory(transaction, thread)) return reject(commandId, "invalidState");

      claim.commit();
      const message = v.parse(MessageSchema, {
        id: messageId,
        threadId: thread.id,
        roundId,
        ...content,
        createdAt: Date.now(),
        version: "1",
        author: verifiedActor.executor
          ? { kind: "executor", id: verifiedActor.executor.executorInstanceId }
          : { kind: "person", id: verifiedActor.id },
      });
      const round = v.parse(RoundSchema, {
        id: roundId,
        threadId: thread.id,
        messageId: message.id,
        place: "1",
        version: "1",
        attempt: {
          attemptId: crypto.randomUUID(),
          deliveryId: crypto.randomUUID(),
          phase: { kind: "filed", gate: held ? "held" : "eligible" },
        },
      });
      transaction.sync.record([
        { objectType: "thread", value: thread },
        { objectType: "message", value: message },
        { objectType: "round", value: round },
      ]);
      selected?.(round.id);
      const { attemptId, deliveryId } = round.attempt;
      transaction.db
        .query("INSERT INTO threads VALUES(?,?)")
        .run(thread.id, JSON.stringify(thread));
      transaction.db
        .query("INSERT INTO messages VALUES(?,?)")
        .run(message.id, JSON.stringify(message));
      transaction.db
        .query("INSERT INTO rounds VALUES(?,?,'person')")
        .run(round.id, JSON.stringify(round));
      transaction.db
        .query("INSERT INTO deliveries VALUES(?,?,?,NULL)")
        .run(deliveryId, round.id, Number(!held));
      return {
        kind: "threadStarted",
        threadId: thread.id,
        messageId: message.id,
        roundId: round.id,
        attemptId,
        deliveryId,
      };
    },
    worktreeId === null ? [] : ["workspace.change"],
  );
}
export function renameThread(context: CommandContext & { threadId: ThreadId; title: string }) {
  const { threadId, title, transaction, commandId } = context;
  return recordCommand(
    context,
    REQUEST_METHODS.renameThread,
    { threadId, title },
    { kind: "thread", threadId },
    () => {
      const thread = readThread(transaction.db, threadId);
      if (!thread) return reject(commandId, "notFound");
      if (!title || thread.title === title) return reject(commandId, "invalidState");
      const changed = v.parse(ThreadSchema, {
        ...thread,
        title,
        version: String(BigInt(thread.version) + 1n),
      });
      transaction.db
        .query("UPDATE threads SET data=? WHERE id=?")
        .run(JSON.stringify(changed), threadId);
      transaction.sync.record([{ objectType: "thread", value: changed }]);
      return { kind: "threadRenamed", threadId, version: changed.version };
    },
  );
}

export function changeThreadMode(
  context: CommandContext & { payload: ThreadModeRequest },
  decide: (
    thread: Thread,
  ) => CommandReceipt | { readonly effectiveAt: "now" | "nextTool" | "nextTurn" },
) {
  const { payload, transaction, commandId } = context;
  const { threadId, mode, baseVersion } = payload;
  return recordCommand(
    context,
    REQUEST_METHODS.setThreadMode,
    payload,
    { kind: "thread", threadId },
    () => {
      const thread = readThread(transaction.db, threadId);
      if (!thread || thread.deletedAt !== undefined) return reject(commandId, "notFound");
      if (thread.version !== baseVersion)
        return {
          kind: "rejected",
          commandId,
          failure: { kind: "threadVersionConflict", threadId, currentVersion: thread.version },
        };
      const decided = decide(thread);
      if ("kind" in decided) return decided;
      const changed = v.parse(ThreadSchema, {
        ...thread,
        requestedMode: mode,
        version: String(BigInt(thread.version) + 1n),
      });
      transaction.db
        .query("UPDATE threads SET data=? WHERE id=?")
        .run(JSON.stringify(changed), threadId);
      transaction.sync.record([{ objectType: "thread", value: changed }]);
      return {
        kind: "threadModeSet",
        threadId,
        mode,
        version: changed.version,
        effectiveAt: decided.effectiveAt,
      };
    },
  );
}

export function applyThreadChange(
  context: CommandContext,
  payload: Extract<SignedRequest, { method: "thread.changeLifecycle" }>["payload"],
  visibility: string,
) {
  const { transaction: store, commandId, actor } = context;
  const { threadId, baseVersion, change } = payload,
    target = { kind: "thread" as const, threadId };
  return recordCommand(context, REQUEST_METHODS.changeThreadLifecycle, payload, target, () => {
    const thread = readThread(store.db, threadId);
    if (!thread) return reject(commandId, "notFound");
    if (thread.version !== baseVersion)
      return {
        kind: "rejected",
        commandId,
        failure: { kind: "threadVersionConflict", threadId, currentVersion: thread.version },
      };
    const source = () =>
      store.sync
        .readList(
          { kind: "list", projectId: thread.projectId },
          visibility,
          actor.id,
          (id) => actor.allows("thread.view", { kind: "thread", threadId: id }),
          () => false,
        )
        .sources.get(threadId);
    const old = source();
    if (!old) return reject(commandId, "notFound");
    const blocked =
      old.facts.requests.some(
        (r) => r.request.state.kind === "open" && r.request.body.kind === "approval",
      ) || old.facts.rounds.some((r) => !r.quota && !isTerminalRoundPhase(r.round.attempt.phase));
    const lifecycle = changeThreadLifecycle(old.summary.lifecycle, change, Date.now(), blocked);
    if (!lifecycle) return reject(commandId, "invalidState");
    if (
      lifecycle.archivedAt === null &&
      lifecycle.state.kind === "active" &&
      store.services.rollbacks.reserves(threadDirectory(store, thread), thread.id)
    )
      return reject(commandId, "invalidState");
    const updated = v.parse(ThreadSchema, {
      ...thread,
      lifecycle,
      version: String(BigInt(thread.version) + 1n),
    });
    store.db.query("UPDATE threads SET data=? WHERE id=?").run(JSON.stringify(updated), threadId);
    store.sync.record([{ objectType: "thread", value: updated }]);
    const result = source();
    if (!result) throw Error("Committed lifecycle is missing its summary");
    return { kind: "threadChanged", summary: result.summary };
  });
}

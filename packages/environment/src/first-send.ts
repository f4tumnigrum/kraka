import { ownerForUpload } from "./attachments";
import { isTerminalRoundPhase } from "@kraka/protocol";
import { changeThreadLifecycle } from "./thread-lifecycle";
import * as v from "valibot";
import {
  DirectoryRecordSchema,
  ProjectSchema,
  ThreadSchema,
  ThreadIdSchema,
  RoundIdSchema,
  MessageSchema,
  MessageIdSchema,
  RoundSchema,
  type CommandId,
  type EnvironmentId,
  type SignedRequest,
  REQUEST_METHODS,
  type ThreadId,
} from "@kraka/protocol";
import { type FirstSendStore, readProject, readThread } from "./first-send-store";
import { physicalDirectory, projectRoot } from "./project-directory";

import { recordCommand, reject, type FirstSendContext, type LocalActor } from "./command-receipts";
import { acceptIsolatedStart } from "./isolated-start";
import { selection } from "./worktree-storage";
type Start = Extract<SignedRequest, { method: "thread.start" }>["payload"];
export function registerProject(
  context: FirstSendContext & { environmentId: EnvironmentId; realPath: string },
) {
  const { transaction, environmentId, commandId } = context;
  if (environmentId !== transaction.writer.environmentId) return reject(commandId, "notFound");
  const physical = physicalDirectory(context.realPath);
  const realPath = physical?.realPath ?? context.realPath;
  return recordCommand(
    context,
    REQUEST_METHODS.registerProject,
    { realPath },
    { kind: "environment", environmentId },
    () => {
      if (!physical) return reject(commandId, "notFound");
      const old = transaction.db
        .query<{ identity: string; data: string }, [string, string]>(
          "SELECT identity,data FROM projects WHERE environment=? AND path=?",
        )
        .get(environmentId, realPath);
      if (old)
        return old.identity === physical.identity
          ? { kind: "projectRegistered", project: v.parse(ProjectSchema, JSON.parse(old.data)) }
          : reject(commandId, "invalidState");
      const root = projectRoot(realPath);
      const project = v.parse(ProjectSchema, {
        id: crypto.randomUUID(),
        environmentId,
        version: "1",
        root,
      });
      const directory = v.parse(DirectoryRecordSchema, {
        environmentId,
        projectId: project.id,
        realPath,
        binding: {
          kind: "projectRoot",
          directoryId: root.directoryId,
          generation: root.generation,
        },
      });
      transaction.db
        .query("INSERT INTO projects VALUES(?,?,?,?,?,?)")
        .run(
          project.id,
          environmentId,
          realPath,
          physical.identity,
          JSON.stringify(project),
          JSON.stringify(directory),
        );
      return { kind: "projectRegistered", project };
    },
  );
}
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
  /** An executor may start work that belongs to no parent. Its message keeps the executor as author. */
  independentRoot?: boolean;
  selected?: (roundId: string) => void;
  validate?: () => "notFound" | "invalidState" | "unsupported" | null;
  transaction: FirstSendStore;
}) {
  const { projectId, worktreeId, content } = threadStart;
  return recordCommand(
    { actor: verifiedActor, commandId, transaction },
    REQUEST_METHODS.startThread,
    threadStart,
    { kind: "project", projectId },
    () => {
      const invalid = validate?.();
      if (invalid) return reject(commandId, invalid);
      const project = readProject(transaction.db, projectId);
      if (!project?.root || project.environmentId !== verifiedActor.environmentId)
        return reject(commandId, "notFound");
      if (content.references.some((ref) => ref.kind !== "mention"))
        return reject(commandId, "unsupported");
      if (worktreeId === null && transaction.services.rollbacks.reserves(project.root.realPath))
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
          : {
              kind: "projectRoot",
              directoryId: project.root.directoryId,
              generation: project.root.generation,
            };
      if (!directory) return reject(commandId, "invalidState");
      // Only the thread that claims a new checkout waits for its preparation.
      const held = "ownerThreadId" in directory && directory.ownerThreadId === threadId;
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
      if (!held && !transaction.directory(thread)) return reject(commandId, "invalidState");

      claim.commit();
      const message = v.parse(MessageSchema, {
        id: messageId,
        threadId: thread.id,
        roundId,
        ...content,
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
export function renameThread(context: FirstSendContext & { threadId: ThreadId; title: string }) {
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

export function applyThreadChange(
  context: FirstSendContext,
  payload: Extract<SignedRequest, { method: "thread.changeLifecycle" }>["payload"],
  visibility: string,
) {
  const { transaction: store, commandId, actor } = context;
  const { threadId, baseVersion, change } = payload,
    target = { kind: "thread" as const, threadId };
  return recordCommand(
    context,
    REQUEST_METHODS.changeThreadLifecycle,
    payload,
    target,
    () => {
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
        store.services.rollbacks.reserves(store.directory(thread), thread.id)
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
    },
    ["thread.view"],
  );
}

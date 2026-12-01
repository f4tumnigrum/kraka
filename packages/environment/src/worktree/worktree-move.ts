import type { Database } from "bun:sqlite";
import { join } from "node:path";
import * as v from "valibot";
import {
  CommandIdSchema,
  DirectoryBindingSchema,
  PrincipalIdSchema,
  REQUEST_METHODS,
  RoundIdSchema,
  ThreadSchema,
  WorkspaceMoveSchema,
  WorktreeGenerationSchema,
  WorktreeIdSchema,
  canonicalJson,
  isTerminalRoundPhase,
  type CommandId,
  type CommandReceipt,
  type RequestResult,
  type ThreadId,
  type WorkspaceMove,
  type WorkspaceMoveRequest,
  type WorkspaceMoveStatus,
} from "@kraka/protocol";
import { recordCommand, type CommandContext, type LocalActor } from "../store/command-receipts";
import { ExecutorBindingSchema, replaceBinding, savedBinding } from "../executor/executor-bindings";
import { readProject, readThread, type EnvironmentStore } from "../store/store";
import { nextVersion, threadRounds } from "../thread/input-store";
import { writableDirectory } from "./isolated-start";
import { settingsSnapshot } from "../settings/setting-store";
import { commonDirectory, exists, gitRead, managedView, pinned, validBranch } from "./worktree-git";
import {
  hashId,
  managedWorktreesTable,
  policy,
  readManaged,
  registeredRoot,
  saveManaged,
  touchWorktree,
  worktreeName,
  type Managed,
} from "./worktree-storage";
import { reserveWorktree } from "./worktrees";
import { threadDirectory } from "./thread-directory";

/** Claims created before a thread could hold several get the table without the single-owner rule. */
export function workspaceMoveSchema(db: Database) {
  const old = db
    .query<{ sql: string }, []>(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='managed_worktrees'",
    )
    .get();
  if (old && /thread TEXT UNIQUE/.test(old.sql))
    db.exec(
      `ALTER TABLE managed_worktrees RENAME TO single_owner_worktrees;${managedWorktreesTable}
INSERT INTO managed_worktrees SELECT id,thread,path,unfinished,data FROM single_owner_worktrees;
DROP TABLE single_owner_worktrees;`,
    );
  db.exec(`
CREATE TABLE IF NOT EXISTS workspace_moves(command TEXT PRIMARY KEY,thread TEXT NOT NULL,settled INTEGER NOT NULL,data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS unsettled_moves ON workspace_moves(command) WHERE settled=0;
`);
}

const uuid = v.pipe(
  v.string(),
  v.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
);
/** The public operation plus what the commit compares against. Nothing here is a test flag. */
const recordSchema = v.strictObject({
  move: WorkspaceMoveSchema,
  intent: v.string(),
  actor: PrincipalIdSchema,
  /** The complete binding the thread held when the operation was accepted. */
  sourceBinding: DirectoryBindingSchema,
  sourceWorktreeId: v.nullable(WorktreeIdSchema),
  /** The session of the attempt that asked. Its epoch is the one the commit fences. */
  session: v.lazy(() => ExecutorBindingSchema),
  roundId: RoundIdSchema,
  stopCommandId: CommandIdSchema,
});
type MoveRecord = v.InferOutput<typeof recordSchema>;

function readRecord(db: Database, operationId: string) {
  const row = db
    .query<{ data: string }, [string]>("SELECT data FROM workspace_moves WHERE command=?")
    .get(operationId);
  return row ? v.parse(recordSchema, JSON.parse(row.data)) : null;
}
function saveRecord(db: Database, record: MoveRecord) {
  db.run(
    "INSERT INTO workspace_moves VALUES(?,?,?,?) ON CONFLICT(command) DO UPDATE SET settled=excluded.settled,data=excluded.data",
    [
      record.move.operationId,
      record.move.threadId,
      Number(record.move.status.kind !== "preparing"),
      JSON.stringify(record),
    ],
  );
}
function settle(store: EnvironmentStore, record: MoveRecord, status: WorkspaceMoveStatus) {
  record.move = { ...record.move, status };
  saveRecord(store.db, record);
  store.sync.notify();
  return record.move;
}
const result = (move: WorkspaceMove): RequestResult => ({ kind: "workspaceMove", move });

/**
 * Record the operation and reserve its target in one commit. Nothing changes the thread here.
 * The same command and request return the operation as it stands now, for any attempt that
 * currently holds the thread.
 */
export function moveExecutorCheckout({
  actor,
  commandId,
  transaction,
  threadId,
  source,
  worktreeId,
  branch,
}: CommandContext & WorkspaceMoveRequest): CommandReceipt {
  const { db, writer } = transaction,
    operation = REQUEST_METHODS.moveCheckout,
    target = { kind: "thread" as const, threadId },
    payload: WorkspaceMoveRequest = { threadId, source, worktreeId, branch };
  const refuse = (
    kind: "notFound" | "expired" | "idConflict" | "invalidState",
  ): CommandReceipt => ({ kind: "rejected", commandId, failure: { kind } });
  return db
    .transaction((): CommandReceipt => {
      const missing = [operation.permission, ...operation.additionalPermissions].find(
        (right) => actor.environmentId !== writer.environmentId || !actor.allows(right, target),
      );
      if (missing)
        return {
          kind: "rejected",
          commandId,
          failure: { kind: "missingPermission", permission: missing, target },
        };
      // Only the attempt that currently runs the thread learns its source or an earlier result.
      const executor = actor.executor,
        session = savedBinding(transaction, threadId);
      if (!executor || executor.threadId !== threadId) return refuse("notFound");
      const round = threadRounds(transaction, threadId).find(
        (row) => row.attempt.attemptId === executor.attemptId,
      );
      if (
        !session ||
        session.attemptId !== executor.attemptId ||
        session.instanceId !== executor.executorInstanceId ||
        !round ||
        isTerminalRoundPhase(round.attempt.phase)
      )
        return refuse("expired");
      const intent = canonicalJson(payload);
      const saved = readRecord(db, commandId);
      if (saved)
        return saved.move.threadId === threadId && saved.intent === intent
          ? { kind: "accepted", commandId, result: result(saved.move) }
          : refuse("idConflict");
      return recordCommand(
        { actor, commandId, transaction },
        operation,
        payload,
        target,
        () => {
          const thread = readThread(db, threadId);
          if (!thread || thread.deletedAt !== undefined) return refuse("notFound");
          const project = readProject(db, thread.projectId);
          const root =
            project && project.environmentId === actor.environmentId
              ? registeredRoot(db, project)
              : null;
          if (!project || !root) return refuse("notFound");
          const held = thread.directory;
          if (
            !held ||
            held.directoryId !== source.directoryId ||
            held.generation !== source.generation ||
            // A projectless directory has no repository. A thread that owns its checkout is already isolated.
            held.kind === "temporary" ||
            (held.kind === "managedWorktree" && held.ownerThreadId === threadId)
          )
            return refuse("invalidState");
          const sourcePath = threadDirectory(transaction, thread);
          if (!sourcePath || !v.is(uuid, worktreeId)) return refuse("invalidState");
          if (readManaged(db, worktreeId)) return refuse("idConflict");
          const snapshot = settingsSnapshot(transaction, {
            target: {
              kind: "project",
              environmentId: project.environmentId,
              projectId: project.id,
            },
            checkout: null,
          });
          if (!snapshot) return refuse("invalidState");
          const config = policy(writer.stateDirectory, project, snapshot);
          const name = branch ?? worktreeName(worktreeId, config.settings.worktreeBranchNaming);
          const commit = pinned(sourcePath, "HEAD");
          if (
            !commit ||
            !validBranch(root.realPath, name) ||
            gitRead(root.realPath, "show-ref", "--exists", `refs/heads/${name}`).exitCode !== 2
          )
            return refuse("invalidState");
          const common = commonDirectory(root.realPath);
          const location = config.settings.worktreeLocation;
          const customRoot = location.kind === "custom" ? writableDirectory(location.path) : null;
          if (location.kind === "custom" && !customRoot) return refuse("invalidState");
          const path = join(
            customRoot?.realPath ?? join(writer.stateDirectory, "worktrees"),
            hashId(project.id),
            hashId(worktreeId),
          );
          if (!common || exists(path) || transaction.services.rollbacks.reserves(path))
            return refuse("invalidState");
          const generation = v.parse(WorktreeGenerationSchema, "1");
          const claim = reserveWorktree(
            { environmentId: project.environmentId, projectId: project.id, threadId, worktreeId },
            name,
            generation,
            commandId,
            held.kind === "projectRoot"
              ? { kind: "projectHead", ref: "HEAD", commit, prior: { kind: "first" } }
              : { kind: "selected", ref: commit, commit, prior: { kind: "first" } },
            config.settings,
          );
          saveManaged(db, {
            claim: { ...claim, settings: config.settings },
            directory: {
              environmentId: project.environmentId,
              projectId: project.id,
              binding: {
                kind: "managedWorktree",
                ownerThreadId: threadId,
                worktreeId,
                directoryId: crypto.randomUUID(),
                generation,
              },
              realPath: path,
            },
            firstCommand: commandId,
            roundId: round.id,
            root,
            common,
            setup: config.setup,
            parent: null,
            disk: null,
            admin: null,
            active: null,
            inspection: false,
            branchOwned: false,
            children: [],
            ...(customRoot && { location: customRoot }),
          });
          const record: MoveRecord = {
            move: {
              operationId: commandId,
              threadId,
              projectId: project.id,
              source,
              worktreeId,
              generation,
              branch: name,
              commit,
              status: { kind: "preparing" },
            },
            intent,
            actor: actor.id,
            sourceBinding: held,
            sourceWorktreeId: thread.worktreeId,
            session,
            roundId: round.id,
            stopCommandId: v.parse(CommandIdSchema, crypto.randomUUID()),
          };
          saveRecord(db, record);
          return result(record.move);
        },
        [...operation.additionalPermissions],
      );
    })
    .immediate();
}

/** Any current reader of the thread can follow the operation after the asking attempt is gone. */
export function readWorkspaceMove(
  store: EnvironmentStore,
  actor: LocalActor,
  threadId: ThreadId,
  operationId: CommandId,
) {
  if (
    actor.environmentId !== store.writer.environmentId ||
    !actor.allows("thread.view", { kind: "thread", threadId })
  )
    return null;
  const record = readRecord(store.db, operationId);
  return record?.move.threadId === threadId ? record.move : null;
}
export function unsettledMoves(store: EnvironmentStore) {
  return store.db
    .query<{ command: string }, []>("SELECT command FROM workspace_moves WHERE settled=0")
    .all()
    .map((row) => v.parse(CommandIdSchema, row.command));
}

export type MoveStep =
  | { step: "settled"; move: WorkspaceMove }
  | { step: "prepare"; claim: Managed }
  | { step: "commit"; claim: Managed };
/**
 * Decide what the operation needs next from its saved target. Only the generation the operation
 * reserved continues. A target that cannot become ready settles the operation as failed.
 */
export function moveProgress(store: EnvironmentStore, operationId: CommandId): MoveStep | null {
  return store.db
    .transaction((): MoveStep | null => {
      const record = readRecord(store.db, operationId);
      if (!record) return null;
      if (record.move.status.kind !== "preparing") return { step: "settled", move: record.move };
      const claim = readManaged(store.db, record.move.worktreeId);
      const failed = (
        reason: Extract<WorkspaceMoveStatus, { kind: "failed" }>["reason"],
      ): MoveStep => ({ step: "settled", move: settle(store, record, { kind: "failed", reason }) });
      if (
        !claim ||
        claim.claim.generation !== record.move.generation ||
        claim.claim.operationId !== operationId
      )
        return failed("targetUnavailable");
      if (claim.inspection) return failed("ownershipUnconfirmed");
      const phase = claim.claim.phase;
      switch (phase.kind) {
        case "building":
          return { step: "prepare", claim };
        case "preparing":
          if (phase.script.kind === "failed") return failed("setupFailed");
          if (phase.script.kind === "unknown") return failed("setupUnknown");
          return { step: "prepare", claim };
        case "ready":
          return managedView(claim).availability === "usable"
            ? { step: "commit", claim }
            : failed("ownershipUnconfirmed");
        default:
          return failed("targetUnavailable");
      }
    })
    .immediate();
}

export type MoveCommit = {
  move: WorkspaceMove;
  /** Set when the thread moved. The attempt that asked still runs in the source until it ends. */
  stop: {
    actor: LocalActor["id"];
    attemptId: MoveRecord["session"]["attemptId"];
    commandId: CommandId;
  } | null;
};
/**
 * Replace the thread's directory and fence its session in one commit, or change nothing.
 * `context` is the identity a session in the target directory resumes under.
 */
export function commitMove(
  store: EnvironmentStore,
  operationId: CommandId,
  context: string | null,
): MoveCommit | null {
  const { db } = store;
  return db
    .transaction((): MoveCommit | null => {
      const record = readRecord(db, operationId);
      if (!record) return null;
      const { move, session } = record;
      if (move.status.kind !== "preparing") return { move, stop: null };
      const claim = readManaged(db, move.worktreeId);
      if (
        !claim ||
        claim.claim.generation !== move.generation ||
        claim.claim.operationId !== operationId ||
        claim.claim.phase.kind !== "ready" ||
        managedView(claim).availability !== "usable"
      )
        return {
          move: settle(store, record, { kind: "failed", reason: "targetUnavailable" }),
          stop: null,
        };
      const thread = readThread(db, move.threadId);
      if (
        !thread ||
        thread.deletedAt !== undefined ||
        thread.worktreeId !== record.sourceWorktreeId ||
        !Bun.deepEquals(thread.directory, record.sourceBinding) ||
        !Bun.deepEquals(savedBinding(store, move.threadId), session)
      )
        return {
          move: settle(store, record, { kind: "superseded", binding: thread?.directory ?? null }),
          stop: null,
        };
      const binding = claim.directory.binding;
      const moved = v.parse(ThreadSchema, {
        ...thread,
        worktreeId: move.worktreeId,
        directory: binding,
        version: nextVersion(thread.version),
      });
      // The old session keeps running where it was opened. Its epoch no longer names the thread.
      if (
        !replaceBinding(store, session, {
          ...session,
          epoch: session.epoch + 1,
          context: context ?? session.context,
        })
      )
        throw Error("Session binding changed during the move");
      db.run("UPDATE threads SET data=? WHERE id=?", [JSON.stringify(moved), moved.id]);
      store.sync.record([{ objectType: "thread", value: moved }]);
      touchWorktree(store, move.worktreeId);
      return {
        move: settle(store, record, {
          kind: "moved",
          binding,
          path: claim.directory.realPath,
        }),
        stop: {
          actor: record.actor,
          attemptId: session.attemptId,
          commandId: record.stopCommandId,
        },
      };
    })
    .immediate();
}

export type WorkspaceMoveDriver = {
  /** Continue an accepted operation outside its request. Resolves when its receipt may be sent. */
  accepted(operationId: CommandId): void | Promise<void>;
  /** Continue every operation a previous writer left unsettled. */
  recover(): void;
  readonly draining: Iterable<Promise<unknown>>;
};
export class WorkspaceMoves {
  /** Installed by the writer that can prepare checkouts and stop attempts. */
  driver?: WorkspaceMoveDriver;
  constructor(private readonly store: EnvironmentStore) {}
  unsettled() {
    return unsettledMoves(this.store);
  }
}

import * as v from "valibot";
import {
  DelegatedChildRecordSchema,
  PermissionModeSchema,
  isTerminalRoundPhase,
  type CommandId,
  type DelegatedChildRecord,
  type PermissionMode,
  type ThreadId,
} from "@kraka/protocol";
import { readRound, readThread, type FirstSendStore } from "../store/first-send-store";

type TaskId = DelegatedChildRecord["taskId"];
export type LaunchMode = "topLevel" | "delegate";
export type DelegationEvent = {
  kind: "waitRegistered";
  parentThreadId: ThreadId;
  taskId: TaskId;
  commandId: CommandId;
};

export const delegationTables = `
CREATE TABLE IF NOT EXISTS child_launch_plans(
  parent TEXT NOT NULL, batch TEXT NOT NULL, position INTEGER NOT NULL,
  command TEXT NOT NULL, mode TEXT NOT NULL, ceiling TEXT NOT NULL,
  PRIMARY KEY(parent,batch,position), UNIQUE(parent,batch,command)
);
CREATE INDEX IF NOT EXISTS child_launch_plan_command ON child_launch_plans(parent,command);`;

const rank = { ask: 0, edits: 1, open: 2 } satisfies Record<PermissionMode, number>;
export function lowerMode(a: PermissionMode, b: PermissionMode) {
  return rank[a] <= rank[b] ? a : b;
}
function higherMode(a: PermissionMode, b: PermissionMode | undefined) {
  return b && rank[b] > rank[a] ? b : a;
}

/** The launch ledger for one environment. Each parent orders its own batches and child commands. */
export class LocalDelegation {
  /** Reports a registered wait after its subscription exists and before the first status read. */
  observer?: (event: DelegationEvent) => void;
  constructor(private readonly store: FirstSendStore) {}

  /** Record the ordered plan before any child work exists. A batch ID keeps its first plan. */
  plan(
    parent: ThreadId,
    batch: CommandId,
    mode: LaunchMode,
    items: readonly { command: CommandId; ceiling: PermissionMode }[],
  ): "stored" | "unchanged" | "conflict" {
    const { db } = this.store;
    return db.transaction(() => {
      const original = db
        .query<{ command: string; mode: string; ceiling: string }, [string, string]>(
          "SELECT command,mode,ceiling FROM child_launch_plans WHERE parent=? AND batch=? ORDER BY position",
        )
        .all(parent, batch);
      const next = items.map((item) => ({ ...item, mode }));
      if (original.length) return Bun.deepEquals(original, next) ? "unchanged" : "conflict";
      for (const [position, item] of items.entries())
        db.run("INSERT INTO child_launch_plans VALUES(?,?,?,?,?,?)", [
          parent,
          batch,
          position,
          item.command,
          mode,
          item.ceiling,
        ]);
      return "stored";
    })();
  }

  /** The first plan that named a child command fixes how it launches and the parent ceiling it ran under. */
  planned(parent: ThreadId, command: CommandId) {
    const row = this.store.db
      .query<{ mode: string; ceiling: string }, [string, string]>(
        "SELECT mode,ceiling FROM child_launch_plans WHERE parent=? AND command=? ORDER BY rowid LIMIT 1",
      )
      .get(parent, command);
    const ceiling = v.safeParse(PermissionModeSchema, row?.ceiling);
    return row && ceiling.success && (row.mode === "topLevel" || row.mode === "delegate")
      ? { mode: row.mode, ceiling: ceiling.output }
      : null;
  }

  /** Delegated children of one parent, in launch order. A row that cannot be verified is left for inspection. */
  owned(parent: ThreadId) {
    return this.store.db
      .query<{ data: string }, [string]>(
        "SELECT data FROM delegated_children WHERE parent=? ORDER BY rowid",
      )
      .all(parent)
      .flatMap(({ data }) => {
        const record = v.safeParse(DelegatedChildRecordSchema, JSON.parse(data));
        return record.success && record.output.parentThreadId === parent ? [record.output] : [];
      });
  }

  /** The highest mode the child thread or its task round holds now. The accepted record keeps its launch mode. */
  currentMode(record: DelegatedChildRecord): PermissionMode {
    const round = readRound(this.store.db, record.childRoundId),
      phase = round?.attempt.phase;
    return [
      readThread(this.store.db, record.childThreadId)?.requestedMode,
      round?.executor?.selectedMode,
      phase && "root" in phase ? phase.root.toolPolicy?.effectiveMode : undefined,
    ].reduce<PermissionMode>(higherMode, record.effectiveMode);
  }

  /** A parent acts on a child only while the child's current mode stays within the parent's own authority. */
  within(record: DelegatedChildRecord, authority: PermissionMode | null) {
    if (!authority) return false;
    const frozen = this.planned(record.parentThreadId, record.childCommandId)?.ceiling;
    return (
      rank[this.currentMode(record)] <= rank[lowerMode(authority, frozen ?? record.effectiveMode)]
    );
  }

  /** The child's task round while it can still be stopped or withdrawn. */
  unfinished(record: DelegatedChildRecord) {
    if (["completed", "cancelled", "failed"].includes(record.state.kind)) return null;
    const round = readRound(this.store.db, record.childRoundId);
    return round &&
      round.threadId === record.childThreadId &&
      !isTerminalRoundPhase(round.attempt.phase)
      ? round
      : null;
  }
}

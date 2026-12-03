import * as v from "valibot";
import {
  CHILD_INSTRUCTION_LIMIT,
  ChildModelSchema,
  ChildOverviewSchema,
  DelegatedChildRecordSchema,
  ExecutorInstanceIdSchema,
  comparePositions,
  isTerminalRoundPhase,
  type ChildActivity,
  type ChildOverview,
  type DelegatedChildRecord,
  type ObjectChange,
  type Round,
  type SyncPosition,
  type Thread,
  type AttemptId,
  type ExecutorInstanceId,
  type ProjectId,
  type ThreadId,
  type ThreadLineage,
  type TodoRequest,
} from "@kraka/protocol";
import { readMessage, readRound, readThread, type EnvironmentStore } from "../store/store";
import { decodeJournalRow } from "./journal-row";

type JournalKind = "thread" | "round" | "todoRequest";
type Stamp = { created: string; changed: string };
type Saved = Stamp & { payload: string };

const range = (kind: JournalKind) => [`["${kind}",`, `["${kind}"-`] as const;
const later = (a: string, b: string | undefined | null) =>
  b && comparePositions(a, b) < 0 ? b : a;

function latest(store: EnvironmentStore, source: ThreadId, kind: JournalKind) {
  return store.db
    .query<Stamp, [string, string, string]>(
      "SELECT created,changed FROM sync_rows WHERE source=? AND key>=? AND key<? ORDER BY length(changed) DESC,changed DESC LIMIT 1",
    )
    .get(source, ...range(kind));
}

function rounds(store: EnvironmentStore, source: ThreadId) {
  return store.db
    .query<Saved, [string, string, string]>(
      "SELECT payload,created,changed FROM sync_rows WHERE source=? AND key>=? AND key<? AND payload IS NOT NULL",
    )
    .all(source, ...range("round"))
    .flatMap((saved): Round[] => {
      const row = decodeJournalRow(JSON.parse(saved.payload));
      return row.objectType === "round" ? [row.value] : [];
    });
}

function answerTarget(store: EnvironmentStore, projectId: ProjectId, request: TodoRequest) {
  if (request.state.kind !== "open" || request.state.route.kind !== "live") return {};
  let binding: { attemptId: AttemptId; instanceId: ExecutorInstanceId } | undefined;
  try {
    binding = store.services.todos.get(request.id)?.binding;
  } catch {
    return {};
  }
  return binding
    ? { answerTarget: { projectId, attemptId: binding.attemptId, instanceId: binding.instanceId } }
    : {};
}
function requests(store: EnvironmentStore, source: ThreadId, after: SyncPosition | null) {
  const saved =
    after === null
      ? store.db
          .query<Saved, [string, string, string]>(
            "SELECT payload,created,changed FROM sync_rows WHERE source=? AND key>=? AND key<? AND json_extract(payload,'$.value.state.kind')='open'",
          )
          .all(source, ...range("todoRequest"))
      : store.db
          .query<Saved, [string, string, string, string]>(
            "SELECT payload,created,changed FROM sync_rows WHERE source=? AND key>=? AND key<? AND payload IS NOT NULL AND CAST(changed AS INTEGER)>CAST(? AS INTEGER)",
          )
          .all(source, ...range("todoRequest"), after);
  return saved
    .sort((a, b) => comparePositions(a.created, b.created))
    .flatMap((item): TodoRequest[] => {
      const row = decodeJournalRow(JSON.parse(item.payload));
      return row.objectType === "todoRequest" ? [row.value] : [];
    });
}

const launchSchema = v.object({
  item: v.object({ instruction: v.string(), checkout: v.picklist(["shared", "isolated"]) }),
});

function launched(store: EnvironmentStore, record: DelegatedChildRecord) {
  const row = store.db
    .query<{ intent: string }, [string, string]>(
      "SELECT intent FROM child_launches WHERE parent=? AND command=?",
    )
    .get(record.parentThreadId, record.childCommandId);
  const launch = row && v.safeParse(launchSchema, JSON.parse(row.intent));
  return launch?.success ? launch.output.item : null;
}

function executor(store: EnvironmentStore, record: DelegatedChildRecord) {
  const row = store.db
    .query<{ instance: string; model: string }, [string]>(
      "SELECT e.instance,e.model FROM round_executors e JOIN rounds r ON r.id=e.round WHERE json_extract(r.data,'$.threadId')=? ORDER BY r.rowid DESC LIMIT 1",
    )
    .get(record.childThreadId);
  const instance = v.safeParse(ExecutorInstanceIdSchema, row?.instance);
  const model = v.safeParse(ChildModelSchema, row ? JSON.parse(row.model) : null);
  return instance.success && model.success
    ? { instanceId: instance.output, model: model.output }
    : { instanceId: record.instanceId, model: record.model };
}

function times(store: EnvironmentStore, record: DelegatedChildRecord) {
  const round = readRound(store.db, record.childRoundId);
  const phase = round?.attempt.phase;
  if (!round || !phase || phase.kind === "filed" || phase.kind === "notDelivered")
    return { startedAt: null, endedAt: null };
  const root =
    "root" in phase
      ? phase.root
      : phase.kind === "unobserved" && phase.seen.kind === "root"
        ? phase.seen.root
        : null;
  const ended = isTerminalRoundPhase(phase);
  const sent = root || ended ? (readMessage(store.db, round.messageId)?.createdAt ?? null) : null;
  return {
    startedAt: root?.beganAt ?? sent,
    endedAt: !ended
      ? null
      : "endedAt" in phase
        ? phase.endedAt
        : phase.kind === "interrupted"
          ? phase.observedAt
          : phase.kind === "handled"
            ? phase.handledAt
            : null,
  };
}

function activity(store: EnvironmentStore, thread: ThreadId): ChildActivity {
  const [waiting] = requests(store, thread, null);
  if (waiting) return { kind: "waiting", roundId: waiting.roundId, requestId: waiting.id };
  const [working] = rounds(store, thread)
    .filter((round) => !isTerminalRoundPhase(round.attempt.phase))
    .sort((a, b) => comparePositions(a.place, b.place));
  return working ? { kind: "working", roundId: working.id } : { kind: "idle" };
}

function overview(
  store: EnvironmentStore,
  record: DelegatedChildRecord,
  createdPosition: string,
  version: string,
): ChildOverview | null {
  const thread = readThread(store.db, record.childThreadId);
  const status = store.services.childTransfers.status(record.taskId, record.parentThreadId);
  if (!thread || !status) return null;
  const launch = launched(store, record);
  const instruction =
    launch?.instruction ??
    readMessage(store.db, readRound(store.db, record.childRoundId)?.messageId ?? "")?.text ??
    "";
  return v.parse(ChildOverviewSchema, {
    taskId: record.taskId,
    parentThreadId: record.parentThreadId,
    parentRoundId: record.parentRoundId,
    childThreadId: record.childThreadId,
    title: thread.title,
    instruction: instruction.slice(0, CHILD_INSTRUCTION_LIMIT),
    state: status.state,
    activity: activity(store, record.childThreadId),
    ...executor(store, record),
    effectiveMode: record.effectiveMode,
    checkout: launch?.checkout ?? (thread.worktreeId === null ? "shared" : "isolated"),
    ...times(store, record),
    deletedAt: thread.deletedAt ?? null,
    createdPosition,
    version,
  });
}

export function childChanges(options: {
  store: EnvironmentStore;
  threadId: ThreadId;
  after: SyncPosition | null;
  canRead(thread: ThreadId): boolean;
  canAnswer(request: TodoRequest): boolean;
}): ObjectChange[] {
  const { store, threadId, after, canRead, canAnswer } = options;
  const { delegation } = store.services;
  const newer = (position: string) => after === null || comparePositions(position, after) > 0;
  const changes: ObjectChange[] = [];
  const owned = delegation.owned(threadId);
  for (const record of owned) {
    if (!canRead(record.childThreadId)) continue;
    try {
      const origin = latest(store, record.childThreadId, "thread");
      if (!origin) continue;
      const returned = store.db
        .query<{ changed: string }, [string, string]>(
          "SELECT changed FROM sync_child_returns WHERE source=? AND id=?",
        )
        .get(threadId, record.returnTransferId);
      const version = [
        latest(store, record.childThreadId, "round")?.changed,
        latest(store, record.childThreadId, "todoRequest")?.changed,
        returned?.changed,
      ].reduce<string>(later, origin.changed);
      if (!newer(version)) continue;
      const value = overview(store, record, origin.created, version);
      if (value) changes.push({ kind: "child.overview", overview: value });
    } catch (error) {
      console.error("Could not describe delegated child", record.taskId, error);
    }
  }
  const seen = new Set<ThreadId>([threadId]);
  const pending = owned.map((record) => ({ thread: record.childThreadId, task: record.taskId }));
  for (const { thread, task } of pending) {
    if (seen.has(thread)) continue;
    seen.add(thread);
    for (const record of delegation.owned(thread))
      pending.push({ thread: record.childThreadId, task });
    if (!canRead(thread)) continue;
    try {
      const origin = latest(store, thread, "thread");
      const held = readThread(store.db, thread);
      const title = held?.title;
      if (!origin || !held || title === undefined) continue;
      const found = new Map<string, TodoRequest>();
      if (after === null || newer(origin.changed))
        for (const request of requests(store, thread, null)) found.set(request.id, request);
      if (after !== null)
        for (const request of requests(store, thread, after)) found.set(request.id, request);
      for (const request of found.values())
        changes.push({
          kind: "descendant.request",
          request: {
            ancestorThreadId: threadId,
            childTaskId: task,
            threadId: thread,
            title,
            answerable: request.state.kind === "open" && canAnswer(request),
            request,
            ...answerTarget(store, held.projectId, request),
          },
        });
    } catch (error) {
      console.error("Could not read the requests of delegated thread", thread, error);
    }
  }
  return changes;
}

export function delegatedLineage(
  store: EnvironmentStore,
  threadId: ThreadId,
  lineage: ThreadLineage,
): ThreadLineage {
  if (lineage.kind !== "child") return lineage;
  const launch = store.db
    .query<{ parent: string; command: string }, [string]>(
      "SELECT parent,command FROM child_launches WHERE child=?",
    )
    .get(threadId);
  const row =
    launch &&
    store.db
      .query<{ data: string }, [string, string]>(
        "SELECT data FROM delegated_children WHERE parent=? AND command=?",
      )
      .get(launch.parent, launch.command);
  const record = row && v.safeParse(DelegatedChildRecordSchema, JSON.parse(row.data));
  if (
    !record?.success ||
    record.output.childThreadId !== threadId ||
    record.output.parentThreadId !== lineage.parentThreadId
  )
    return lineage;
  const { taskId, parentRoundId, effectiveMode } = record.output;
  return { ...lineage, taskId, parentRoundId, effectiveMode };
}

export function delegatedOrigin(store: EnvironmentStore, thread: Thread): Thread {
  const lineage = delegatedLineage(store, thread.id, thread.lineage);
  return lineage === thread.lineage ? thread : { ...thread, lineage };
}

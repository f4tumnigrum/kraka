import {
  type Conversation,
  type Environment,
  type ListChange,
  type ListLifecycle,
  type ListRow,
  type ListThread,
  type RowState,
  type ThreadState,
  projectName,
  Refusal,
  removalInterrupts,
  rowState,
  snoozedUntil,
} from "@kraka/interface-core";
import { Store } from "../lib/store";
import type { EnvironmentClient, ThreadList, ThreadListClient } from "./contract";

const day = 86_400_000;
const recentSettled = 25;

const attention: Readonly<Record<RowState, ThreadState>> = {
  approval: "approval",
  question: "answer",
  stopping: "work",
  running: "work",
  waiting_agents: "wait",
  unbound: "unknown",
  interrupted: "unknown",
  failed: "failure",
  held: "preparation",
  done: "check",
};

const needing: ReadonlySet<ThreadState> = new Set([
  "approval",
  "answer",
  "failure",
  "quota",
  "unknown",
  "plan",
  "check",
]);

const blocking: ReadonlySet<ThreadState> = new Set(["approval", "work", "preparation"]);

function seed(conversation: Conversation, now: number): ListLifecycle {
  const archivedAt = conversation.archived ? conversation.last_activity_ts_ms : null;
  const idle =
    conversation.status === "idle" &&
    !conversation.unread &&
    !conversation.pinned &&
    now - conversation.last_activity_ts_ms > 7 * day;
  return idle
    ? {
        archivedAt,
        state: { kind: "settled", at: conversation.last_activity_ts_ms + 7 * day, reason: "idle" },
      }
    : {
        archivedAt,
        state: {
          kind: "active",
          pinnedAt: conversation.pinned ? conversation.created_ts_ms : null,
          pinPosition: null,
          manualPosition: null,
          snoozedUntil: null,
        },
      };
}

function position(value: string | null): bigint | null {
  return value === null ? null : BigInt(value);
}

function compare(a: ListThread, b: ListThread): number {
  const x = a.lifecycle.state;
  const y = b.lifecycle.state;
  if (x.kind !== y.kind) return x.kind === "active" ? -1 : 1;
  if (x.kind === "settled" && y.kind === "settled" && x.at !== y.at) return y.at - x.at;
  if (x.kind === "active" && y.kind === "active") {
    if ((x.pinnedAt === null) !== (y.pinnedAt === null)) return x.pinnedAt === null ? 1 : -1;
    const pinned = x.pinnedAt !== null;
    const u = position(pinned ? x.pinPosition : x.manualPosition);
    const v = position(pinned ? y.pinPosition : y.manualPosition);
    if (u !== v) {
      if (u === null) return pinned ? 1 : -1;
      if (v === null) return pinned ? -1 : 1;
      return u < v ? -1 : 1;
    }
    const time = pinned ? b.createdAt - a.createdAt : b.lastActivityAt - a.lastActivityAt;
    if (time !== 0) return time;
  }
  return a.threadId < b.threadId ? -1 : a.threadId > b.threadId ? 1 : 0;
}

function changed(
  current: ListLifecycle,
  change: ListChange,
  now: number,
  blocked: boolean,
): ListLifecycle | null {
  switch (change.kind) {
    case "archive":
      return { ...current, archivedAt: current.archivedAt ?? now };
    case "unarchive":
      return { ...current, archivedAt: null };
    case "settle":
      return current.state.kind === "settled"
        ? current
        : { ...current, state: { kind: "settled", reason: "manual", at: now } };
    case "reopen":
      return current.state.kind === "active"
        ? current
        : {
            ...current,
            state: {
              kind: "active",
              pinnedAt: null,
              pinPosition: null,
              manualPosition: null,
              snoozedUntil: null,
            },
          };
  }
  const state = current.state;
  if (state.kind !== "active") return null;
  switch (change.kind) {
    case "pin":
      return {
        ...current,
        state: { ...state, pinnedAt: state.pinnedAt ?? now, pinPosition: change.position },
      };
    case "unpin":
      return { ...current, state: { ...state, pinnedAt: null, pinPosition: null } };
    case "order":
      return { ...current, state: { ...state, manualPosition: change.position } };
    case "wake":
      return { ...current, state: { ...state, snoozedUntil: null } };
    case "snooze":
      return change.until > now && !blocked
        ? { ...current, state: { ...state, snoozedUntil: change.until } }
        : null;
  }
}

export function legacyThreads(
  environment: EnvironmentClient,
  clock: () => number = Date.now,
): ThreadListClient {
  const lifecycles = new Map<string, ListLifecycle>();
  const versions = new Map<string, bigint>();
  let earlierPages = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const lifecycleOf = (conversation: Conversation, now: number): ListLifecycle => {
    const known = lifecycles.get(conversation.conv_id);
    if (known !== undefined) return known;
    const first = seed(conversation, now);
    lifecycles.set(conversation.conv_id, first);
    return first;
  };
  const versionOf = (id: string) => String(versions.get(id) ?? 1n);
  const rowOf = (
    conversation: Conversation,
    now: number,
    known: ReadonlySet<string>,
    branches: ReadonlyMap<string, string>,
  ): ListRow => {
    const id = conversation.conv_id;
    const origin = conversation.parent?.conv_id ?? conversation.forked_from_conv_id ?? null;
    const parent = origin !== null && known.has(origin) ? origin : null;
    const version = versionOf(id);
    const legacy = rowState(conversation);
    const state = legacy === null ? "ready" : attention[legacy];
    return {
      summary: {
        threadId: id,
        projectId: conversation.project_id,
        parentThreadId: parent,
        version,
        threadVersion: version,
        lineage:
          conversation.parent !== undefined
            ? "child"
            : conversation.forked_from_conv_id !== undefined
              ? "fork"
              : "root",
        title: conversation.title ?? "",
        createdAt: conversation.created_ts_ms,
        lastActivityAt: conversation.last_activity_ts_ms,
        lifecycle: lifecycleOf(conversation, now),
        openTodos: conversation.pending.approvals + conversation.pending.questions,
        activeRounds: conversation.running_turn === undefined ? 0 : 1,
        branch: branches.get(conversation.workspace_id) ?? null,
        executor: conversation.executor ?? null,
        model: conversation.model?.model_id ?? conversation.native_model ?? null,
      },
      state,
      needsHuman: needing.has(state) || legacy === "held",
    };
  };

  const summaries = (snapshot: Environment, now: number) => {
    const known = new Set(snapshot.conversations.map((conversation) => conversation.conv_id));
    const branches = new Map(
      snapshot.workspaces.flatMap((workspace) =>
        workspace.git?.branch === undefined
          ? []
          : [[workspace.workspace_id, workspace.git.branch] as const],
      ),
    );
    return snapshot.conversations.map((conversation) => rowOf(conversation, now, known, branches));
  };

  const build = (snapshot: Environment): ThreadList => {
    const now = clock();
    const all = summaries(snapshot, now);
    const byId = new Map(all.map((row) => [row.summary.threadId, row]));
    const counts = { active: 0, pinned: 0, snoozed: 0, settled: 0, archived: 0 };
    const members = new Set<string>();
    const settled: ListRow[] = [];
    for (const row of all) {
      const { lifecycle, threadId } = row.summary;
      if (lifecycle.archivedAt !== null) {
        counts.archived++;
      } else if (lifecycle.state.kind === "active") {
        counts.active++;
        if (lifecycle.state.pinnedAt !== null) counts.pinned++;
        if (snoozedUntil(row.summary, now) !== null) counts.snoozed++;
        members.add(threadId);
      } else {
        counts.settled++;
        settled.push(row);
      }
    }
    settled.sort((a, b) => compare(a.summary, b.summary));
    const roots = settled.filter((row) => row.summary.parentThreadId === null);
    for (const row of roots.slice(0, recentSettled)) members.add(row.summary.threadId);
    for (const id of [...members]) {
      const parent = byId.get(id)?.summary.parentThreadId ?? null;
      if (parent !== null && byId.get(parent)?.summary.lifecycle.archivedAt === null)
        members.add(parent);
    }
    const earlier = roots.filter((row) => !members.has(row.summary.threadId));
    const shown = earlier.slice(0, earlierPages * recentSettled);
    const workspaces = new Map(snapshot.workspaces.map((w) => [w.workspace_id, w]));
    if (timer !== null) clearTimeout(timer);
    const wakes = all
      .map((row) => snoozedUntil(row.summary, now))
      .filter((until): until is number => until !== null);
    timer =
      wakes.length === 0
        ? null
        : setTimeout(publish, Math.min(Math.min(...wakes) - now + 1, 2_147_000_000));
    return {
      link:
        snapshot.link === "connected"
          ? "current"
          : snapshot.link === "offline"
            ? "offline"
            : "connecting",
      rows: all
        .filter((row) => members.has(row.summary.threadId))
        .sort((a, b) => compare(a.summary, b.summary)),
      counts,
      earlier: shown.map((row) => row.summary),
      moreEarlier: shown.length < earlier.length,
      projects: new Map(
        snapshot.projects.map((project) => [project.project_id, projectName(project, workspaces)]),
      ),
    };
  };

  const state = new Store<ThreadList>(build(environment.state.get()));
  function publish(): void {
    state.set(build(environment.state.get()));
  }
  environment.state.subscribe(publish);

  const find = (threadId: string) =>
    environment.state.get().conversations.find((row) => row.conv_id === threadId);

  return {
    state,
    canSend: () => environment.state.get().link === "connected",
    change: async (thread, change) => {
      const conversation = find(thread.threadId);
      if (conversation === undefined) throw new Refusal("local.threads.invalid");
      if (thread.threadVersion !== versionOf(thread.threadId))
        throw new Refusal("local.threads.conflict");
      const now = clock();
      const row = summaries(environment.state.get(), now).find(
        (candidate) => candidate.summary.threadId === thread.threadId,
      );
      if (row === undefined) throw new Refusal("local.threads.invalid");
      const next = changed(row.summary.lifecycle, change, now, blocking.has(row.state));
      if (next === null) throw new Refusal("local.threads.invalid");
      lifecycles.set(thread.threadId, next);
      versions.set(thread.threadId, BigInt(versionOf(thread.threadId)) + 1n);
      publish();
    },
    rename: (thread, title) => environment.setConversationMeta(thread.threadId, { title }),
    remove: async (thread) => {
      const conversation = find(thread.threadId);
      if (conversation === undefined) throw new Refusal("local.threads.invalid");
      await environment.removeConversation(thread.threadId, removalInterrupts(conversation));
    },
    readEarlier: async () => {
      earlierPages++;
      publish();
    },
    readArchived: async () =>
      summaries(environment.state.get(), clock())
        .map((row) => row.summary)
        .filter((thread) => thread.lifecycle.archivedAt !== null)
        .sort((a, b) => (b.lifecycle.archivedAt ?? 0) - (a.lifecycle.archivedAt ?? 0)),
    search: async (text) => {
      const names = state.get().projects;
      const wanted = text.trim().toLocaleLowerCase();
      return {
        threads: summaries(environment.state.get(), clock())
          .map((row) => row.summary)
          .filter(
            (thread) =>
              thread.lineage !== "sideChat" &&
              thread.lifecycle.archivedAt === null &&
              (thread.title.toLocaleLowerCase().includes(wanted) ||
                (names.get(thread.projectId) ?? "").toLocaleLowerCase().includes(wanted)),
          )
          .sort((a, b) => b.lastActivityAt - a.lastActivityAt),
        complete: true,
      };
    },
  };
}

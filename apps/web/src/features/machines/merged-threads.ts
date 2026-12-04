import {
  type ListRow,
  type ListThread,
  Refusal,
  keyedBy,
  machineKey,
  splitMachineKey,
} from "@kraka/interface-core";
import { joined } from "../../lib/joined";
import type {
  Machine,
  Readable,
  ThreadList,
  ThreadListClient,
  ThreadSearch,
} from "../../platform/contract";

const keyedThreads = new Map<string, WeakMap<ListThread, ListThread>>();
const keyedRows = new Map<string, WeakMap<ListRow, ListRow>>();

function cacheOf<K extends object>(caches: Map<string, WeakMap<K, K>>, machine: string) {
  const found = caches.get(machine) ?? new WeakMap<K, K>();
  caches.set(machine, found);
  return found;
}

export function keyThread(machine: string, thread: ListThread): ListThread {
  const cache = cacheOf(keyedThreads, machine);
  const found = cache.get(thread);
  if (found !== undefined) return found;
  const keyed: ListThread = {
    ...thread,
    threadId: machineKey(machine, thread.threadId),
    projectId: machineKey(machine, thread.projectId),
    parentThreadId:
      thread.parentThreadId === null ? null : machineKey(machine, thread.parentThreadId),
  };
  cache.set(thread, keyed);
  return keyed;
}

function keyRow(machine: string, row: ListRow): ListRow {
  const cache = cacheOf(keyedRows, machine);
  const found = cache.get(row);
  if (found !== undefined) return found;
  const keyed: ListRow = { ...row, summary: keyThread(machine, row.summary) };
  cache.set(row, keyed);
  return keyed;
}

export interface Unkeyed {
  readonly machine: string;
  readonly thread: ListThread;
}

export function unkeyThread(thread: ListThread): Unkeyed | null {
  const parts = splitMachineKey(thread.threadId);
  if (parts === null) return null;
  const projectId = keyedBy(thread.projectId, parts.machine);
  const parent =
    thread.parentThreadId === null ? null : keyedBy(thread.parentThreadId, parts.machine);
  if (projectId === null || (thread.parentThreadId !== null && parent === null)) return null;
  return {
    machine: parts.machine,
    thread: { ...thread, threadId: parts.id, projectId, parentThreadId: parent },
  };
}

function position(value: string | null): bigint | null {
  if (value === null) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

export function listOrder(a: ListThread, b: ListThread): number {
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

function linkOf(lists: readonly ThreadList[]): ThreadList["link"] {
  if (lists.length === 0) return "offline";
  if (lists.some((list) => list.link === "current")) return "current";
  return lists.some((list) => list.link === "connecting") ? "connecting" : "offline";
}

export function mergeLists(entries: readonly (readonly [string, ThreadList])[]): ThreadList {
  const single = entries.length === 1;
  const rows = entries.flatMap(([machine, list]) => list.rows.map((row) => keyRow(machine, row)));
  const earlier = entries.flatMap(([machine, list]) =>
    list.earlier.map((thread) => keyThread(machine, thread)),
  );
  return {
    link: linkOf(entries.map(([, list]) => list)),
    rows: single ? rows : rows.sort((a, b) => listOrder(a.summary, b.summary)),
    counts: entries.reduce(
      (sum, [, list]) => ({
        active: sum.active + list.counts.active,
        pinned: sum.pinned + list.counts.pinned,
        snoozed: sum.snoozed + list.counts.snoozed,
        settled: sum.settled + list.counts.settled,
        archived: sum.archived + list.counts.archived,
      }),
      { active: 0, pinned: 0, snoozed: 0, settled: 0, archived: 0 },
    ),
    earlier: single ? earlier : earlier.sort(listOrder),
    moreEarlier: entries.some(([, list]) => list.moreEarlier),
  };
}

async function gather<T>(
  machines: readonly Machine[],
  read: (machine: Machine) => Promise<T>,
): Promise<{ readonly found: readonly (readonly [Machine, T])[]; readonly missed: number }> {
  const settled = await Promise.allSettled(machines.map(read));
  const found: (readonly [Machine, T])[] = [];
  let missed = 0;
  let failure: unknown = null;
  settled.forEach((result, index) => {
    const machine = machines[index];
    if (machine === undefined) return;
    if (result.status === "fulfilled") found.push([machine, result.value]);
    else {
      missed += 1;
      failure ??= result.reason;
    }
  });
  if (found.length === 0 && missed > 0) throw failure;
  return { found, missed };
}

export interface MergedThreads extends ThreadListClient {
  readonly machineOf: (key: string) => Machine | undefined;
}

export function mergedThreads(list: Readable<readonly Machine[]>): MergedThreads {
  const state = joined(
    list,
    (machine) => machine.threads.state,
    (entries) => mergeLists(entries.map(([machine, value]) => [machine.id, value] as const)),
  );
  const machineOf = (key: string): Machine | undefined => {
    const parts = splitMachineKey(key);
    return parts === null ? undefined : list.get().find((machine) => machine.id === parts.machine);
  };
  const owner = (
    thread: ListThread,
  ): { readonly client: ThreadListClient; readonly thread: ListThread } => {
    const unkeyed = unkeyThread(thread);
    const machine = unkeyed === null ? undefined : machineOf(thread.threadId);
    if (unkeyed === null || machine === undefined) throw new Refusal("local.threads.invalid");
    return { client: machine.threads, thread: unkeyed.thread };
  };
  return {
    state,
    machineOf,
    change: async (thread, change) => {
      const held = owner(thread);
      await held.client.change(held.thread, change);
    },
    rename: async (thread, title) => {
      const held = owner(thread);
      await held.client.rename(held.thread, title);
    },
    remove: async (thread) => {
      const held = owner(thread);
      await held.client.remove(held.thread);
    },
    readEarlier: async () => {
      const wanting = list.get().filter((machine) => machine.threads.state.get().moreEarlier);
      await gather(wanting, (machine) => machine.threads.readEarlier());
    },
    readArchived: async () => {
      const { found } = await gather(list.get(), (machine) => machine.threads.readArchived());
      const threads = found.flatMap(([machine, threads]) =>
        threads.map((thread) => keyThread(machine.id, thread)),
      );
      return found.length === 1
        ? threads
        : threads.sort((a, b) => (b.lifecycle.archivedAt ?? 0) - (a.lifecycle.archivedAt ?? 0));
    },
    search: async (text): Promise<ThreadSearch> => {
      const { found, missed } = await gather(list.get(), (machine) => machine.threads.search(text));
      const threads = found.flatMap(([machine, result]) =>
        result.threads.map((thread) => keyThread(machine.id, thread)),
      );
      return {
        threads:
          found.length === 1
            ? threads
            : threads.sort((a, b) => b.lastActivityAt - a.lastActivityAt),
        complete: missed === 0 && found.every(([, result]) => result.complete),
      };
    },
  };
}

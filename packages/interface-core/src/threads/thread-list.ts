export const threadStates = [
  "approval",
  "answer",
  "failure",
  "quota",
  "unknown",
  "wait",
  "preparation",
  "work",
  "plan",
  "check",
  "ready",
] as const;
export type ThreadState = (typeof threadStates)[number];

export const threadActions = [
  "rename",
  "pin",
  "unpin",
  "moveUp",
  "moveDown",
  "snooze",
  "wake",
  "settle",
  "unsettle",
  "archive",
  "unarchive",
  "copyLink",
  "copyId",
  "remove",
] as const;
export type ThreadAction = (typeof threadActions)[number];

export const threadReasons = ["permission", "outdated", "busy"] as const;
export type ThreadReason = (typeof threadReasons)[number];

export const snoozeChoices = ["hour", "hours", "tomorrow", "week"] as const;
export type SnoozeChoice = (typeof snoozeChoices)[number];

export const threadShelves = ["working", "snoozed", "settled"] as const;
export type ThreadShelf = (typeof threadShelves)[number];

export type ListLifecycle = {
  readonly archivedAt: number | null;
  readonly state:
    | {
        readonly kind: "active";
        readonly pinnedAt: number | null;
        readonly pinPosition: string | null;
        readonly manualPosition: string | null;
        readonly snoozedUntil: number | null;
      }
    | { readonly kind: "settled"; readonly at: number; readonly reason: string };
};

export interface ListExecutor {
  readonly instanceId: string;
  readonly model: string | null;
}

export interface ListThread {
  readonly threadId: string;
  readonly projectId: string;
  readonly parentThreadId: string | null;
  readonly version: string;
  readonly threadVersion?: string;
  readonly lineage?: "root" | "child" | "fork" | "sideChat";
  readonly title: string;
  readonly createdAt: number;
  readonly lastActivityAt: number;
  readonly lifecycle: ListLifecycle;
  readonly openTodos: number;
  readonly activeRounds: number;
  readonly branch?: string | null;
  readonly executor?: ListExecutor | null;
}

export interface ListRow {
  readonly summary: ListThread;
  readonly state: ThreadState;
  readonly needsHuman: boolean;
}

export type ListChange =
  | { readonly kind: "pin"; readonly position: string | null }
  | { readonly kind: "order"; readonly position: string | null }
  | { readonly kind: "snooze"; readonly until: number }
  | { readonly kind: "archive" | "unarchive" | "settle" | "reopen" | "unpin" | "wake" };

export interface ListCounts {
  readonly active: number;
  readonly pinned: number;
  readonly snoozed: number;
  readonly settled: number;
  readonly archived: number;
}

export interface ThreadSections<R extends ListRow> {
  readonly pinned: readonly R[];
  readonly active: readonly R[];
  readonly working: readonly R[];
  readonly snoozed: readonly R[];
  readonly settled: readonly R[];
}

const hour = 3_600_000;
const busyStates: ReadonlySet<ThreadState> = new Set(["work", "wait", "preparation"]);
const blockingStates: ReadonlySet<ThreadState> = new Set(["approval", "work", "preparation"]);

function atNine(date: Date): number {
  const next = new Date(date);
  next.setHours(9, 0, 0, 0);
  return next.getTime();
}

export function snoozeUntil(choice: SnoozeChoice, now: number): number {
  switch (choice) {
    case "hour":
      return now + hour;
    case "hours":
      return now + 3 * hour;
    case "tomorrow": {
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      return atNine(tomorrow);
    }
    case "week": {
      const monday = new Date(now);
      monday.setDate(monday.getDate() + ((8 - monday.getDay()) % 7 || 7));
      return atNine(monday);
    }
  }
}

export function snoozedUntil(thread: ListThread, now: number): number | null {
  const state = thread.lifecycle.state;
  return state.kind === "active" && state.snoozedUntil !== null && state.snoozedUntil > now
    ? state.snoozedUntil
    : null;
}

export function shownInList(thread: ListThread, present: ReadonlySet<string>): boolean {
  if (thread.lineage === "sideChat") return false;
  return !(
    thread.lineage === "child" &&
    thread.parentThreadId !== null &&
    present.has(thread.parentThreadId)
  );
}

function byActivity(a: ListRow, b: ListRow): number {
  return b.summary.lastActivityAt - a.summary.lastActivityAt;
}

export function threadSections<R extends ListRow>(
  rows: readonly R[],
  now: number,
  scope: string | null = null,
): ThreadSections<R> {
  const present = new Set(
    rows.flatMap((row) =>
      row.summary.lifecycle.archivedAt === null ? [row.summary.threadId] : [],
    ),
  );
  const pinned: R[] = [];
  const active: R[] = [];
  const working: R[] = [];
  const snoozed: R[] = [];
  const settled: R[] = [];
  for (const row of rows) {
    const thread = row.summary;
    if (thread.lifecycle.archivedAt !== null || !shownInList(thread, present)) continue;
    if (scope !== null && thread.projectId !== scope) continue;
    const state = thread.lifecycle.state;
    if (state.kind === "settled") settled.push(row);
    else if (snoozedUntil(thread, now) !== null) snoozed.push(row);
    else if (state.pinnedAt !== null) pinned.push(row);
    else if (!row.needsHuman && busyStates.has(row.state)) working.push(row);
    else active.push(row);
  }
  snoozed.sort((a, b) => (snoozedUntil(a.summary, now) ?? 0) - (snoozedUntil(b.summary, now) ?? 0));
  working.sort(byActivity);
  active.sort(byActivity);
  return { pinned, active, working, snoozed, settled };
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface Placement {
  readonly thread: ListThread;
  readonly change: ListChange;
}

export function moveThread(
  section: readonly ListThread[],
  threadId: string,
  step: -1 | 1,
  pinned: boolean,
): readonly Placement[] {
  const at = section.findIndex((thread) => thread.threadId === threadId);
  const moved = section[at];
  return moved === undefined || section[at + step] === undefined
    ? []
    : placeThread(section, moved, at + step, pinned);
}

export function placeThread(
  section: readonly ListThread[],
  moved: ListThread,
  index: number,
  pinned: boolean,
): readonly Placement[] {
  const at = section.findIndex((thread) => thread.threadId === moved.threadId);
  const order = section.filter((thread) => thread.threadId !== moved.threadId);
  const target = Math.min(order.length, Math.max(0, index));
  if (at === target) return [];
  order.splice(target, 0, moved);
  const key = (thread: ListThread): bigint | null => {
    const state = thread.lifecycle.state;
    const value =
      state.kind !== "active" ? null : pinned ? state.pinPosition : state.manualPosition;
    return value === null ? null : BigInt(value);
  };
  const natural = (a: ListThread, b: ListThread) =>
    (pinned ? b.createdAt - a.createdAt : b.lastActivityAt - a.lastActivityAt) ||
    compareIds(a.threadId, b.threadId);
  const free = (index: number, neighbor: number) => {
    const thread = order[index];
    const beside = order[neighbor];
    if (thread === undefined || key(thread) !== null) return false;
    if (beside === undefined) return true;
    return index < neighbor ? natural(thread, beside) < 0 : natural(beside, thread) < 0;
  };
  let start = 0;
  let end = order.length;
  if (pinned) while (end > 0 && free(end - 1, end)) end--;
  else while (start < order.length && free(start, start - 1)) start++;
  const place = (thread: ListThread, next: bigint): Placement => {
    const position = String(next);
    return { thread, change: pinned ? { kind: "pin", position } : { kind: "order", position } };
  };
  const entering =
    pinned && at < 0 && !(target >= start && target < end)
      ? [{ thread: moved, change: { kind: "pin", position: null } } satisfies Placement]
      : [];
  if (target >= start && target < end) {
    const before = target - 1 >= start ? order[target - 1] : undefined;
    const after = target + 1 < end ? order[target + 1] : undefined;
    const lower = before === undefined ? -1n : key(before);
    const upper = after === undefined ? undefined : key(after);
    const single =
      lower === null || upper === null
        ? null
        : upper === undefined
          ? lower + 1024n
          : upper - lower > 1n
            ? lower + (upper - lower) / 2n
            : null;
    let last = -1n;
    const fits =
      single !== null &&
      order.slice(start, end).every((thread, offset) => {
        const value = start + offset === target ? single : key(thread);
        if (value === null || value <= last) return false;
        last = value;
        return true;
      });
    if (fits) return [place(moved, single)];
  }
  const placed: Placement[] = [...entering];
  let previous = -1n;
  for (let index = start; index < end; index++) {
    const thread = order[index];
    if (thread === undefined) continue;
    const own = key(thread);
    if (own !== null && own > previous) {
      previous = own;
      continue;
    }
    let next = previous + 1024n;
    for (let ahead = index + 1; ahead < end; ahead++) {
      const later = order[ahead];
      const bound = later === undefined ? null : key(later);
      const gap = BigInt(ahead - index);
      if (bound !== null && bound > previous + gap) {
        next = previous + (bound - previous) / (gap + 1n);
        break;
      }
    }
    previous = next;
    placed.push(place(thread, next));
  }
  return placed;
}

export interface ThreadOffer {
  readonly action: ThreadAction;
  readonly reason: ThreadReason | null;
}

export interface OfferContext {
  readonly canSend: boolean;
  readonly now: number;
  readonly up: boolean;
  readonly down: boolean;
}

const unversioned: ReadonlySet<ThreadAction> = new Set(["rename", "copyLink", "copyId"]);

export function threadOffers(
  thread: ListThread,
  state: ThreadState | null,
  context: OfferContext,
): readonly ThreadOffer[] {
  const { lifecycle } = thread;
  const actions: ThreadAction[] = ["rename"];
  if (lifecycle.archivedAt !== null) actions.push("unarchive");
  else if (lifecycle.state.kind === "settled") actions.push("unsettle", "archive");
  else {
    actions.push(lifecycle.state.pinnedAt === null ? "pin" : "unpin");
    if (context.up) actions.push("moveUp");
    if (context.down) actions.push("moveDown");
    actions.push(
      snoozedUntil(thread, context.now) === null ? "snooze" : "wake",
      "settle",
      "archive",
    );
  }
  actions.push("copyLink", "copyId", "remove");
  return actions.map((action) => ({
    action,
    reason:
      action === "copyLink" || action === "copyId"
        ? null
        : !context.canSend
          ? "permission"
          : !unversioned.has(action) && thread.threadVersion === undefined
            ? "outdated"
            : action === "snooze" && state !== null && blockingStates.has(state)
              ? "busy"
              : null,
  }));
}

export function lifecycleChange(action: ThreadAction): ListChange | null {
  switch (action) {
    case "pin":
      return { kind: "pin", position: null };
    case "unpin":
    case "wake":
    case "settle":
    case "archive":
    case "unarchive":
      return { kind: action };
    case "unsettle":
      return { kind: "reopen" };
    default:
      return null;
  }
}

export function alertsBetween(
  before: readonly ListRow[],
  after: readonly ListRow[],
): readonly ListRow[] {
  const earlier = new Map(before.map((row) => [row.summary.threadId, row]));
  return after.filter((row) => {
    const previous = earlier.get(row.summary.threadId);
    return (
      previous !== undefined &&
      row.needsHuman &&
      row.summary.lifecycle.archivedAt === null &&
      !(previous.needsHuman && previous.state === row.state)
    );
  });
}

export function working(rows: readonly ListRow[]): boolean {
  return rows.some(
    (row) =>
      row.summary.lifecycle.archivedAt === null &&
      (row.state === "work" || row.state === "preparation" || row.state === "wait"),
  );
}

export function wantsAttention(rows: readonly ListRow[], selected: string | null): boolean {
  return rows.some(
    (row) =>
      row.needsHuman &&
      row.summary.threadId !== selected &&
      row.summary.lifecycle.archivedAt === null &&
      row.summary.lifecycle.state.kind === "active",
  );
}

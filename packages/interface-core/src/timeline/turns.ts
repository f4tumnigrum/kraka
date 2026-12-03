import type { Bulk } from "./scroll";
import {
  type ThreadChild,
  type ThreadItem,
  type ThreadMark,
  type ThreadMessage,
  type ThreadNote,
  type ThreadPlan,
  type ThreadRequest,
  type ThreadRound,
  type ThreadSnapshot,
  type ThreadThought,
  type ThreadTool,
  type ToolKind,
  toolKinds,
} from "./thread";
import { delegationTool, quietTool } from "./tool-view";

export type WorkItem = ThreadTool | ThreadThought;
export type WorkKind = ToolKind | "thought";

export interface WorkCount {
  readonly kind: WorkKind;
  readonly count: number;
}

export interface WorkSummary {
  readonly counts: readonly WorkCount[];
  readonly lead: WorkKind;
  readonly failed: number;
}

export type Entry =
  | { readonly type: "text"; readonly key: string; readonly message: ThreadMessage }
  | {
      readonly type: "replies";
      readonly key: string;
      readonly messages: readonly ThreadMessage[];
      readonly children: readonly (ThreadChild | null)[];
    }
  | {
      readonly type: "steer";
      readonly key: string;
      readonly message: ThreadMessage;
      readonly read: boolean;
    }
  | {
      readonly type: "work";
      readonly key: string;
      readonly items: readonly WorkItem[];
      readonly nested: readonly ThreadTool[];
      readonly summary: WorkSummary;
      readonly live: boolean;
    }
  | { readonly type: "plan"; readonly key: string; readonly plan: ThreadPlan }
  | { readonly type: "request"; readonly key: string; readonly request: ThreadRequest }
  | { readonly type: "children"; readonly key: string; readonly children: readonly ThreadChild[] }
  | { readonly type: "note"; readonly key: string; readonly note: ThreadNote };

export type TurnPhase = "queued" | "live" | "settled";
export type Waiting = "approval" | "question" | "secret" | "agents";

export interface Turn {
  readonly key: string;
  readonly round: ThreadRound;
  readonly prompt: ThreadMessage | null;
  readonly phase: TurnPhase;
  readonly folded: readonly Entry[];
  readonly shown: readonly Entry[];
  readonly answer: ThreadMessage | null;
  readonly elapsed: number | null;
  readonly waiting: Waiting | null;
}

export type Block =
  | { readonly type: "turn"; readonly key: string; readonly turn: Turn }
  | { readonly type: "mark"; readonly key: string; readonly mark: ThreadMark }
  | { readonly type: "note"; readonly key: string; readonly note: ThreadNote }
  | { readonly type: "undone"; readonly key: string; readonly turns: readonly Turn[] };

export interface Timeline {
  readonly blocks: readonly Block[];
  readonly queue: readonly Turn[];
  readonly live: Turn | null;
}

export const emptyTimeline: Timeline = { blocks: [], queue: [], live: null };

export function phaseOf(round: ThreadRound): TurnPhase {
  switch (round.state) {
    case "queued":
    case "held":
      return "queued";
    case "sending":
    case "working":
    case "stopping":
      return "live";
    default:
      return "settled";
  }
}

const leads: readonly WorkKind[] = [...toolKinds, "thought"];

export function summarize(items: readonly WorkItem[]): WorkSummary {
  const tally = new Map<WorkKind, number>();
  let failed = 0;
  const done = items.filter((item) => item.type !== "tool" || item.status !== "running");
  for (const item of done.length === 0 ? items : done) {
    const kind: WorkKind = item.type === "thought" ? "thought" : item.kind;
    tally.set(kind, (tally.get(kind) ?? 0) + 1);
    if (item.type === "tool" && item.status === "failed") {
      failed += 1;
    }
  }
  const counts = leads.flatMap((kind) => {
    const count = tally.get(kind);
    return count === undefined ? [] : [{ kind, count }];
  });
  return { counts, lead: counts[0]?.kind ?? "other", failed };
}

interface Placed {
  readonly order: number;
  readonly rank: number;
  readonly id: string;
  readonly entry:
    | { readonly type: "text"; readonly message: ThreadMessage }
    | {
        readonly type: "reply";
        readonly message: ThreadMessage;
        readonly child: ThreadChild | null;
      }
    | { readonly type: "steer"; readonly message: ThreadMessage; readonly read: boolean }
    | { readonly type: "item"; readonly item: WorkItem }
    | { readonly type: "plan"; readonly plan: ThreadPlan }
    | { readonly type: "request"; readonly request: ThreadRequest }
    | { readonly type: "child"; readonly child: ThreadChild }
    | { readonly type: "note"; readonly note: ThreadNote };
}

function byPlace(first: Placed, second: Placed): number {
  return (
    first.order - second.order ||
    first.rank - second.rank ||
    (first.id < second.id ? -1 : first.id > second.id ? 1 : 0)
  );
}

function sameList(first: readonly unknown[], second: readonly unknown[]): boolean {
  return first.length === second.length && first.every((value, index) => value === second[index]);
}

function sameEntry(first: Entry, second: Entry): boolean {
  if (first.type !== second.type || first.key !== second.key) {
    return false;
  }
  switch (first.type) {
    case "text":
      return first.message === (second as typeof first).message;
    case "replies": {
      const other = second as typeof first;
      return sameList(first.messages, other.messages) && sameList(first.children, other.children);
    }
    case "steer": {
      const other = second as typeof first;
      return first.message === other.message && first.read === other.read;
    }
    case "work": {
      const other = second as typeof first;
      return (
        first.live === other.live &&
        sameList(first.items, other.items) &&
        sameList(first.nested, other.nested)
      );
    }
    case "plan":
      return first.plan === (second as typeof first).plan;
    case "request":
      return first.request === (second as typeof first).request;
    case "children":
      return sameList(first.children, (second as typeof first).children);
    case "note":
      return first.note === (second as typeof first).note;
  }
}

function settleEntries(next: readonly Entry[], before: readonly Entry[]): readonly Entry[] {
  const known = new Map(before.map((entry) => [entry.key, entry]));
  const settled = next.map((entry) => {
    const prior = known.get(entry.key);
    return prior !== undefined && sameEntry(prior, entry) ? prior : entry;
  });
  return sameList(settled, before) ? before : settled;
}

function nestedUnder(
  items: readonly WorkItem[],
  inner: ReadonlyMap<string, readonly ThreadTool[]>,
): readonly ThreadTool[] {
  const found: ThreadTool[] = [];
  const visit = (id: string): void => {
    for (const tool of inner.get(id) ?? []) {
      found.push(tool);
      visit(tool.id);
    }
  };
  for (const item of items) {
    visit(item.id);
  }
  return found;
}

function entriesOf(
  placed: readonly Placed[],
  live: boolean,
  inner: ReadonlyMap<string, readonly ThreadTool[]>,
): Entry[] {
  const entries: Entry[] = [];
  let work: WorkItem[] | null = null;
  let children: ThreadChild[] | null = null;
  let replies: { messages: ThreadMessage[]; children: (ThreadChild | null)[] } | null = null;
  const close = (): void => {
    if (replies !== null) {
      entries.push({
        type: "replies",
        key: `replies:${replies.messages[0]?.id ?? ""}`,
        messages: replies.messages,
        children: replies.children,
      });
      replies = null;
    }
    if (work !== null) {
      const [head] = work;
      entries.push({
        type: "work",
        key: `work:${head?.id ?? ""}`,
        items: work,
        nested: nestedUnder(work, inner),
        summary: summarize(work),
        live: false,
      });
      work = null;
    }
    if (children !== null) {
      entries.push({
        type: "children",
        key: `children:${children[0]?.id ?? ""}`,
        children,
      });
      children = null;
    }
  };
  for (const { entry } of placed) {
    if (entry.type === "reply") {
      if (work !== null || children !== null) {
        close();
      }
      replies ??= { messages: [], children: [] };
      replies.messages.push(entry.message);
      replies.children.push(entry.child);
      continue;
    }
    if (entry.type === "item") {
      if (children !== null || replies !== null) {
        close();
      }
      work ??= [];
      work.push(entry.item);
      continue;
    }
    if (entry.type === "child") {
      if (work !== null || replies !== null) {
        close();
      }
      children ??= [];
      children.push(entry.child);
      continue;
    }
    close();
    switch (entry.type) {
      case "text":
        entries.push({ type: "text", key: `text:${entry.message.id}`, message: entry.message });
        break;
      case "steer":
        entries.push({
          type: "steer",
          key: `steer:${entry.message.id}`,
          message: entry.message,
          read: entry.read,
        });
        break;
      case "plan":
        entries.push({ type: "plan", key: `plan:${entry.plan.id}`, plan: entry.plan });
        break;
      case "request":
        entries.push({
          type: "request",
          key: `request:${entry.request.id}`,
          request: entry.request,
        });
        break;
      case "note":
        entries.push({ type: "note", key: `note:${entry.note.id}`, note: entry.note });
        break;
    }
  }
  close();
  const tail = entries.at(-1);
  if (live && tail?.type === "work") {
    entries[entries.length - 1] = { ...tail, live: true };
  }
  return entries;
}

function stays(entry: Entry): boolean {
  return (
    entry.type === "children" &&
    entry.children.some(
      (child) => child.state === "queued" || child.state === "working" || child.state === "waiting",
    )
  );
}

function waitingOf(
  round: ThreadRound,
  entries: readonly Entry[],
  requests: readonly ThreadRequest[],
): Waiting | null {
  const rank: Readonly<Record<Waiting, number>> = {
    approval: 3,
    question: 2,
    secret: 1,
    agents: 0,
  };
  let found: Waiting | null = round.state === "working" && entries.some(stays) ? "agents" : null;
  for (const request of requests) {
    if (request.state === "open" && (found === null || rank[request.body.kind] > rank[found])) {
      found = request.body.kind;
    }
  }
  return found;
}

interface Gathered {
  readonly texts: ThreadMessage[];
  readonly steers: ThreadMessage[];
  readonly items: ThreadItem[];
  readonly requests: ThreadRequest[];
  readonly children: ThreadChild[];
}

function turnOf(
  round: ThreadRound,
  prompt: ThreadMessage | null,
  gathered: Gathered | undefined,
  before: Turn | undefined,
): Turn {
  const phase = phaseOf(round);
  const placed: Placed[] = [];
  const read = new Map(round.steers.map((steer) => [steer.messageId, steer.read]));
  const kin = new Map((gathered?.children ?? []).map((child) => [child.id, child]));
  for (const message of gathered?.texts ?? []) {
    placed.push({
      order: message.order,
      rank: 1,
      id: message.id,
      entry:
        message.child === null
          ? { type: "text", message }
          : { type: "reply", message, child: kin.get(message.child) ?? null },
    });
  }
  for (const message of gathered?.steers ?? []) {
    placed.push({
      order: message.order,
      rank: 0,
      id: message.id,
      entry: { type: "steer", message, read: read.get(message.id) ?? true },
    });
  }
  let plan: ThreadPlan | null = null;
  const items = gathered?.items ?? [];
  const planned = items.some((item) => item.type === "plan" && item.steps.length > 0);
  const tools = new Set(items.flatMap((item) => (item.type === "tool" ? [item.id] : [])));
  const inner = new Map<string, ThreadTool[]>();
  for (const item of items) {
    switch (item.type) {
      case "tool":
        if ((planned && quietTool(item)) || (kin.size > 0 && delegationTool(item))) {
          break;
        }
        if (item.parentId !== null && tools.has(item.parentId)) {
          const known = inner.get(item.parentId);
          if (known === undefined) {
            inner.set(item.parentId, [item]);
          } else {
            known.push(item);
          }
          break;
        }
        placed.push({ order: item.order, rank: 2, id: item.id, entry: { type: "item", item } });
        break;
      case "thought":
        if (item.text !== "" || item.streaming) {
          placed.push({ order: item.order, rank: 2, id: item.id, entry: { type: "item", item } });
        }
        break;
      case "plan":
        if (plan === null || item.order >= plan.order) {
          plan = item;
        }
        break;
      case "note":
        placed.push({
          order: item.order,
          rank: 4,
          id: item.id,
          entry: { type: "note", note: item },
        });
        break;
    }
  }
  if (plan !== null && plan.steps.length > 0) {
    placed.push({ order: plan.order, rank: 3, id: plan.id, entry: { type: "plan", plan } });
  }
  for (const request of gathered?.requests ?? []) {
    if (request.state === "open") {
      continue;
    }
    placed.push({
      order: request.order,
      rank: 5,
      id: request.id,
      entry: { type: "request", request },
    });
  }
  const kids = [...(gathered?.children ?? [])].sort((first, second) => first.order - second.order);
  const [eldest] = kids;
  if (eldest !== undefined) {
    const busy =
      phase === "live" &&
      kids.some(
        (child) =>
          child.activity !== "idle" || child.state === "queued" || child.state === "working",
      );
    for (const child of kids) {
      placed.push({
        order: busy ? Number.POSITIVE_INFINITY : eldest.order,
        rank: 3,
        id: `${String(child.order).padStart(16, "0")}:${child.id}`,
        entry: { type: "child", child },
      });
    }
  }
  placed.sort(byPlace);
  for (const list of inner.values()) {
    list.sort((first, second) => first.order - second.order);
  }
  const entries = entriesOf(placed, phase === "live", inner);
  let last = -1;
  entries.forEach((entry, index) => {
    if (entry.type === "text") {
      last = index;
    }
  });
  const answer = last === -1 ? null : (entries[last] as Extract<Entry, { type: "text" }>).message;
  const folds = phase === "settled" && (round.state === "finished" || round.state === "stopped");
  let folded: Entry[] = [];
  let shown: Entry[] = entries;
  if (folds && last !== -1) {
    folded = entries.filter((entry, index) => index !== last && !stays(entry));
    shown = entries.filter((entry, index) => index === last || stays(entry));
  }
  const elapsed =
    round.startedAt === null || round.endedAt === null
      ? null
      : Math.max(0, round.endedAt - round.startedAt);
  const waiting = phase === "live" ? waitingOf(round, entries, gathered?.requests ?? []) : null;
  const nextFolded = settleEntries(folded, before?.folded ?? []);
  const nextShown = settleEntries(shown, before?.shown ?? []);
  if (
    before !== undefined &&
    before.round === round &&
    before.prompt === prompt &&
    before.phase === phase &&
    before.folded === nextFolded &&
    before.shown === nextShown &&
    before.answer === answer &&
    before.elapsed === elapsed &&
    before.waiting === waiting
  ) {
    return before;
  }
  return {
    key: round.id,
    round,
    prompt,
    phase,
    folded: nextFolded,
    shown: nextShown,
    answer,
    elapsed,
    waiting,
  };
}

function sameBlock(first: Block, second: Block): boolean {
  if (first.type !== second.type || first.key !== second.key) {
    return false;
  }
  switch (first.type) {
    case "turn":
      return first.turn === (second as typeof first).turn;
    case "mark":
      return first.mark === (second as typeof first).mark;
    case "note":
      return first.note === (second as typeof first).note;
    case "undone":
      return sameList(first.turns, (second as typeof first).turns);
  }
}

export function deriveTimeline(
  snapshot: ThreadSnapshot,
  before: Timeline = emptyTimeline,
): Timeline {
  const messages = new Map(snapshot.messages.map((message) => [message.id, message]));
  const prompts = new Set(snapshot.rounds.map((round) => round.messageId));
  const rounds = new Set(snapshot.rounds.map((round) => round.id));
  const gathered = new Map<string, Gathered>();
  const bucket = (round: string): Gathered => {
    const held = gathered.get(round) ?? {
      texts: [],
      steers: [],
      items: [],
      requests: [],
      children: [],
    };
    gathered.set(round, held);
    return held;
  };
  for (const message of snapshot.messages) {
    if (message.roundId === null || prompts.has(message.id) || !rounds.has(message.roundId)) {
      continue;
    }
    const held = bucket(message.roundId);
    (message.author === "executor" ? held.texts : held.steers).push(message);
  }
  const loose: ThreadNote[] = [];
  for (const item of snapshot.items) {
    if (item.roundId !== null && rounds.has(item.roundId)) {
      bucket(item.roundId).items.push(item);
    } else if (item.type === "note") {
      loose.push(item);
    }
  }
  for (const request of snapshot.requests) {
    if (request.threadId === null && rounds.has(request.roundId)) {
      bucket(request.roundId).requests.push(request);
    }
  }
  for (const child of snapshot.children) {
    if (child.roundId !== null && rounds.has(child.roundId)) {
      bucket(child.roundId).children.push(child);
    }
  }
  const known = new Map<string, Turn>();
  for (const block of before.blocks) {
    if (block.type === "turn") {
      known.set(block.turn.key, block.turn);
    } else if (block.type === "undone") {
      for (const turn of block.turns) {
        known.set(turn.key, turn);
      }
    }
  }
  for (const turn of before.queue) {
    known.set(turn.key, turn);
  }
  const placed: { order: number; rank: number; id: string; block: Block }[] = [];
  const queue: Turn[] = [];
  let live: Turn | null = null;
  for (const round of snapshot.rounds) {
    const turn = turnOf(
      round,
      messages.get(round.messageId) ?? null,
      gathered.get(round.id),
      known.get(round.id),
    );
    if (turn.phase === "queued") {
      queue.push(turn);
      continue;
    }
    if (turn.phase === "live") {
      live = turn;
    }
    placed.push({
      order: round.order,
      rank: 1,
      id: round.id,
      block: { type: "turn", key: `turn:${round.id}`, turn },
    });
  }
  for (const mark of snapshot.marks) {
    placed.push({
      order: mark.order,
      rank: 0,
      id: mark.id,
      block: { type: "mark", key: `mark:${mark.id}`, mark },
    });
  }
  for (const note of loose) {
    placed.push({
      order: note.order,
      rank: 2,
      id: note.id,
      block: { type: "note", key: `note:${note.id}`, note },
    });
  }
  placed.sort(
    (first, second) =>
      first.order - second.order ||
      first.rank - second.rank ||
      (first.id < second.id ? -1 : first.id > second.id ? 1 : 0),
  );
  queue.sort((first, second) => first.round.place - second.round.place);
  const blocks: Block[] = [];
  let undone: Turn[] | null = null;
  for (const { block } of placed) {
    if (block.type === "turn" && block.turn.round.rolledBack) {
      if (undone === null) {
        undone = [];
        blocks.push({ type: "undone", key: `undone:${block.turn.key}`, turns: undone });
      }
      undone.push(block.turn);
      continue;
    }
    undone = null;
    blocks.push(block);
  }
  const prior = new Map(before.blocks.map((block) => [block.key, block]));
  const settled = effectiveSwitches(blocks).map((block) => {
    const held = prior.get(block.key);
    return held !== undefined && sameBlock(held, block) ? held : block;
  });
  const nextBlocks = sameList(settled, before.blocks) ? before.blocks : settled;
  const nextQueue = sameList(queue, before.queue) ? before.queue : queue;
  return nextBlocks === before.blocks && nextQueue === before.queue && live === before.live
    ? before
    : { blocks: nextBlocks, queue: nextQueue, live };
}

function effectiveSwitches(blocks: readonly Block[]): readonly Block[] {
  const kept: Block[] = [];
  let pending: Extract<Block, { type: "mark" }> | null = null;
  let name: string | null = null;
  let model: string | null = null;
  for (const block of blocks) {
    if (block.type === "mark" && block.mark.kind === "switched") {
      pending = block;
      continue;
    }
    if (pending !== null && (block.type === "turn" || block.type === "undone")) {
      const next = pending.mark.detail ?? "";
      const same = next === name || next === model || (name?.endsWith(` · ${next}`) ?? false);
      if (!same) {
        kept.push(pending);
        name = next;
      }
      pending = null;
    }
    if (block.type === "turn") {
      model = block.turn.round.usage?.model ?? model;
    }
    kept.push(block);
  }
  return kept;
}

export function planProgress(plan: ThreadPlan): {
  readonly done: number;
  readonly total: number;
  readonly current: string | null;
} {
  const done = plan.steps.filter((step) => step.state === "complete").length;
  const current =
    plan.steps.find((step) => step.state === "active") ??
    plan.steps.find((step) => step.state === "pending");
  return { done, total: plan.steps.length, current: current?.text ?? null };
}

export function bulkOf(turn: Turn): Bulk {
  let chars = 0;
  let breaks = 0;
  let rows = turn.folded.length > 0 ? 1 : 0;
  const read = (text: string): void => {
    chars += text.length;
    for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) {
      breaks += 1;
    }
  };
  if (turn.prompt !== null) {
    read(turn.prompt.text);
    rows += 1;
  }
  for (const entry of turn.shown) {
    if (entry.type === "text" || entry.type === "steer") {
      read(entry.message.text);
    } else {
      rows += entry.type === "request" ? 4 : 1;
    }
  }
  return { chars, breaks, rows };
}

import type {
  ApprovalRow,
  HostedToolItem,
  ItemData,
  ItemRow,
  QuestionRow,
  SubagentRow,
  TextView,
  TimelineRow,
  ToolItem,
  TurnRow,
} from "./rows";

export type ItemRowOf<K extends ItemData["kind"]> = ItemRow & {
  readonly data: Extract<ItemData, { kind: K }>;
};

export type TempKind = "text" | "reasoning" | "tool";

interface Placed {
  readonly key: string;
  readonly slot: string;
  readonly ord: number;
}

export interface ItemNode extends Placed {
  readonly kind: "item";
  readonly row: ItemRow;
  readonly text: string | null;
  readonly block: string | null;
}

export interface ToolNode extends Placed {
  readonly kind: "tool";
  readonly row: ItemRowOf<"tool">;
  readonly block: string | null;
  readonly children: readonly ToolNode[];
  readonly approvals: readonly ApprovalRow[];
  readonly questions: readonly QuestionRow[];
  readonly subagents: readonly SubagentRow[];
}

export interface HostedNode extends Placed {
  readonly kind: "hosted";
  readonly call: ItemRowOf<"hosted_tool"> | null;
  readonly result: ItemRowOf<"hosted_tool"> | null;
}

export interface ApprovalNode extends Placed {
  readonly kind: "approval";
  readonly row: ApprovalRow;
}

export interface QuestionNode extends Placed {
  readonly kind: "question";
  readonly row: QuestionRow;
}

export interface SubagentNode extends Placed {
  readonly kind: "subagent";
  readonly row: SubagentRow;
}

export interface TempNode extends Placed {
  readonly kind: "temp";
  readonly frame: TempKind;
  readonly block: string;
  readonly name: string | null;
}

export type TimelineNode =
  | ItemNode
  | ToolNode
  | HostedNode
  | ApprovalNode
  | QuestionNode
  | SubagentNode
  | TempNode;

export interface Tally {
  readonly steps: number;
  readonly tools: number;
  readonly failed: number;
  readonly denied: number;
  readonly unapproved: number;
  readonly files: number;
  readonly asking: number;
}

export interface Bulk {
  readonly chars: number;
  readonly breaks: number;
  readonly rows: number;
}

export type FoldKind = "rewound" | "inherited";

export interface Section {
  readonly key: string;
  readonly ord: number;
  readonly fold: FoldKind | null;
  readonly turn: TurnRow | null;
  readonly input: ItemNode | null;
  readonly nodes: readonly TimelineNode[];
  readonly work: readonly boolean[];
  readonly tally: Tally;
  readonly bulk: Bulk;
}

export interface Temp {
  readonly block: string;
  readonly frame: TempKind;
  readonly name: string | null;
}

export interface SectionInput {
  readonly key: string;
  readonly members: readonly TimelineRow[];
  readonly segments: (key: string) => readonly string[];
  readonly blockOf: (key: string) => string | null;
  readonly slotOf: (key: string) => string;
  readonly temps: readonly Temp[];
}

const last = Number.MAX_SAFE_INTEGER;

function byPlace(first: Pick<Placed, "key" | "ord">, second: Pick<Placed, "key" | "ord">): number {
  return first.ord - second.ord || (first.key < second.key ? -1 : first.key > second.key ? 1 : 0);
}

export function lineage(key: string): string {
  return /^a\d+\./.exec(key)?.[0] ?? "";
}

function turnOfRow(row: TimelineRow): number | undefined {
  switch (row.type) {
    case "turn":
    case "approval":
    case "question":
    case "subagent":
      return row.data.turn_seq;
    case "item":
      return row.data.kind === "cont" ? undefined : row.data.turn_seq;
  }
}

export function sectionOfRow(row: TimelineRow): string | null {
  const turn = turnOfRow(row);
  return turn === undefined ? null : `t:${lineage(row.key)}${String(turn)}`;
}

function isKind<K extends ItemData["kind"]>(row: ItemRow, kind: K): row is ItemRowOf<K> {
  return row.data.kind === kind;
}

function joined(row: ItemRow, segments: (key: string) => readonly string[]): string | null {
  const data = row.data;
  const view: TextView | undefined =
    data.kind === "assistant_text" ||
    data.kind === "reasoning" ||
    data.kind === "plan" ||
    data.kind === "notice"
      ? data.text
      : data.kind === "tool"
        ? data.input_text
        : undefined;
  if (view === undefined) {
    return null;
  }
  return view.parts === undefined || view.parts <= 1
    ? view.text
    : view.text + segments(row.key).join("");
}

function pendingOn(node: ToolNode): boolean {
  return (
    node.row.data.state === "awaiting_approval" ||
    node.approvals.some((row) => row.data.state === "pending") ||
    node.questions.some((row) => row.data.state === "pending") ||
    node.children.some(pendingOn)
  );
}

const quietEvents: readonly string[] = [
  "attempt_error",
  "job_ended",
  "unknown_entry",
  "binding_closed",
];

function isWork(node: TimelineNode): boolean {
  switch (node.kind) {
    case "tool":
      return !pendingOn(node);
    case "hosted":
      return true;
    case "approval":
    case "question":
      return node.row.data.state !== "pending";
    case "subagent":
      return node.row.data.state !== "open";
    case "temp":
      return node.frame !== "text";
    case "item": {
      const data = node.row.data;
      switch (data.kind) {
        case "assistant_text":
          return data.superseded === true;
        case "reasoning":
        case "opaque":
        case "context_note":
        case "hook":
        case "plan":
          return true;
        case "notice":
          return data.level === "info";
        case "event":
          return quietEvents.includes(data.event);
        case "user_input":
        case "interjection":
        case "compaction":
        case "handoff":
        case "parking":
        case "rewind":
        case "tool":
        case "hosted_tool":
        case "cont":
        case "unknown":
          return false;
      }
    }
  }
}

function sameRows(first: readonly unknown[], second: readonly unknown[]): boolean {
  return first.length === second.length && first.every((row, index) => row === second[index]);
}

function sameNode(first: TimelineNode, second: TimelineNode): boolean {
  if (
    first.kind !== second.kind ||
    first.key !== second.key ||
    first.slot !== second.slot ||
    first.ord !== second.ord
  ) {
    return false;
  }
  switch (first.kind) {
    case "item": {
      const other = second as ItemNode;
      return first.row === other.row && first.text === other.text && first.block === other.block;
    }
    case "tool": {
      const other = second as ToolNode;
      return (
        first.row === other.row &&
        first.block === other.block &&
        sameRows(first.approvals, other.approvals) &&
        sameRows(first.questions, other.questions) &&
        sameRows(first.subagents, other.subagents) &&
        first.children.length === other.children.length &&
        first.children.every((child, index) => child === other.children[index])
      );
    }
    case "hosted": {
      const other = second as HostedNode;
      return first.call === other.call && first.result === other.result;
    }
    case "approval":
    case "question":
    case "subagent":
      return first.row === (second as ApprovalNode | QuestionNode | SubagentNode).row;
    case "temp": {
      const other = second as TempNode;
      return (
        first.frame === other.frame && first.block === other.block && first.name === other.name
      );
    }
  }
}

function tallyOf(nodes: readonly TimelineNode[]): Tally {
  const tally = { steps: 0, tools: 0, failed: 0, denied: 0, unapproved: 0, files: 0, asking: 0 };
  const count = (node: ToolNode): void => {
    const data: ToolItem = node.row.data;
    tally.tools += 1;
    const status = data.result?.status;
    if (status === "error" || status === "timeout") {
      tally.failed += 1;
    } else if (status === "denied") {
      tally.denied += 1;
    }
    if (data.unapproved === true) {
      tally.unapproved += 1;
    }
    tally.files += data.result?.files_count ?? data.result?.files?.length ?? 0;
    tally.asking += node.approvals.filter((row) => row.data.state === "pending").length;
    tally.asking += node.questions.filter((row) => row.data.state === "pending").length;
    node.children.forEach(count);
  };
  for (const node of nodes) {
    if (node.kind === "tool") {
      tally.steps += 1;
      count(node);
    } else if (node.kind === "hosted") {
      tally.steps += 1;
      tally.tools += 1;
    } else if (node.kind === "approval" || node.kind === "question") {
      tally.asking += node.row.data.state === "pending" ? 1 : 0;
    } else if (node.kind === "item" && node.row.data.kind === "reasoning") {
      tally.steps += 1;
    }
  }
  return tally;
}

function sameTally(first: Tally, second: Tally): boolean {
  return (
    first.steps === second.steps &&
    first.tools === second.tools &&
    first.failed === second.failed &&
    first.denied === second.denied &&
    first.unapproved === second.unapproved &&
    first.files === second.files &&
    first.asking === second.asking
  );
}

function bulkOf(
  input: ItemNode | null,
  nodes: readonly TimelineNode[],
  work: readonly boolean[],
): Bulk {
  let chars = 0;
  let breaks = 0;
  let rows = 0;
  const read = (text: string): void => {
    chars += text.length;
    for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) {
      breaks += 1;
    }
  };
  if (input !== null && input.row.data.kind === "user_input") {
    for (const part of input.row.data.parts) {
      read(part.text?.text ?? "");
    }
    rows += 1;
  }
  nodes.forEach((node, index) => {
    if (work[index] === true) {
      rows += work[index - 1] === true ? 0 : 1;
    } else if (node.kind === "item" && node.text !== null) {
      read(node.text);
    } else {
      rows += 2;
    }
  });
  return { chars, breaks, rows };
}

function inheritedRow(row: TimelineRow): boolean {
  switch (row.type) {
    case "turn":
    case "approval":
    case "question":
      return row.data.inherited === true;
    case "item":
      return row.data.kind !== "cont" && row.data.inherited === true;
    case "subagent":
      return false;
  }
}

function foldOf(
  key: string,
  turn: TurnRow | null,
  members: readonly TimelineRow[],
): FoldKind | null {
  if (lineage(key.slice(2)) !== "" || turn?.data.inherited === true) {
    return "inherited";
  }
  if (turn !== null) {
    return turn.data.rewound_by === undefined ? null : "rewound";
  }
  return members.length > 0 && members.every(inheritedRow) ? "inherited" : null;
}

export function deriveSection(input: SectionInput, previous: Section | undefined): Section {
  let turn: TurnRow | null = null;
  const items: ItemRow[] = [];
  const approvals: ApprovalRow[] = [];
  const questions: QuestionRow[] = [];
  const subagents: SubagentRow[] = [];
  for (const row of input.members) {
    switch (row.type) {
      case "turn":
        turn = row;
        break;
      case "item":
        items.push(row);
        break;
      case "approval":
        approvals.push(row);
        break;
      case "question":
        questions.push(row);
        break;
      case "subagent":
        subagents.push(row);
        break;
    }
  }

  const waiting = new Map<
    string,
    { approvals: ApprovalRow[]; questions: QuestionRow[]; subagents: SubagentRow[] }
  >();
  const toolKeys = new Set(items.filter((row) => row.data.kind === "tool").map((row) => row.key));
  const hang = (key: string) => {
    const held = waiting.get(key) ?? { approvals: [], questions: [], subagents: [] };
    waiting.set(key, held);
    return held;
  };
  const loose: TimelineNode[] = [];
  for (const row of approvals) {
    if (row.data.item !== undefined && toolKeys.has(row.data.item)) {
      hang(row.data.item).approvals.push(row);
    } else {
      loose.push({
        kind: "approval",
        key: `approval:${row.key}`,
        slot: `approval:${row.key}`,
        ord: row.ord ?? last,
        row,
      });
    }
  }
  for (const row of questions) {
    if (row.data.item !== undefined && toolKeys.has(row.data.item)) {
      hang(row.data.item).questions.push(row);
    } else {
      loose.push({
        kind: "question",
        key: `question:${row.key}`,
        slot: `question:${row.key}`,
        ord: row.ord ?? last,
        row,
      });
    }
  }
  for (const row of subagents) {
    if (row.data.item !== undefined && toolKeys.has(row.data.item)) {
      hang(row.data.item).subagents.push(row);
    } else {
      loose.push({
        kind: "subagent",
        key: `subagent:${row.key}`,
        slot: `subagent:${row.key}`,
        ord: row.ord ?? last,
        row,
      });
    }
  }

  const known = new Map<string, TimelineNode>();
  const remember = (node: TimelineNode): void => {
    known.set(node.key, node);
    if (node.kind === "tool") {
      node.children.forEach(remember);
    }
  };
  previous?.nodes.forEach(remember);
  if (previous?.input) {
    remember(previous.input);
  }
  const settle = <N extends TimelineNode>(node: N): N => {
    const before = known.get(node.key);
    return before !== undefined && sameNode(before, node) ? (before as N) : node;
  };

  const tools = items.filter((row): row is ItemRowOf<"tool"> => isKind(row, "tool"));
  const cells = new Map<number, string>();
  for (const row of tools) {
    if (row.data.call_seq !== undefined) {
      cells.set(row.data.call_seq, row.key);
    }
  }
  const nested = new Map<string, ItemRowOf<"tool">[]>();
  const top: ItemRowOf<"tool">[] = [];
  for (const row of tools) {
    const parent = row.data.parent_seq === undefined ? undefined : cells.get(row.data.parent_seq);
    if (parent === undefined || parent === row.key) {
      top.push(row);
    } else {
      nested.set(parent, [...(nested.get(parent) ?? []), row]);
    }
  }
  const toolNode = (row: ItemRowOf<"tool">, depth: number): ToolNode => {
    const held = waiting.get(row.key);
    const children =
      depth > 8
        ? []
        : (nested.get(row.key) ?? [])
            .sort(
              (first, second) =>
                (first.data.ordinal ?? 0) - (second.data.ordinal ?? 0) ||
                (first.ord ?? last) - (second.ord ?? last),
            )
            .map((child) => toolNode(child, depth + 1));
    return settle({
      kind: "tool",
      key: row.key,
      slot: input.slotOf(row.key),
      ord: row.ord ?? last,
      row,
      block: row.data.state === "composing" ? input.blockOf(row.key) : null,
      children,
      approvals: held?.approvals ?? [],
      questions: held?.questions ?? [],
      subagents: held?.subagents ?? [],
    });
  };

  const nodes: TimelineNode[] = loose.map(settle);
  for (const row of top) {
    nodes.push(toolNode(row, 0));
  }

  const itemNode = (row: ItemRow, text: string | null, block: string | null): ItemNode =>
    settle({
      kind: "item",
      key: row.key,
      slot: input.slotOf(row.key),
      ord: row.ord ?? last,
      row,
      text,
      block,
    });
  const hosted = new Map<
    string,
    { call: ItemRowOf<"hosted_tool"> | null; result: ItemRowOf<"hosted_tool"> | null }
  >();
  let inputRow: ItemRow | null = null;
  for (const row of items) {
    const data = row.data;
    if (data.kind === "tool" || data.kind === "cont") {
      continue;
    }
    if (data.kind === "hosted_tool") {
      const pair = hosted.get(data.call_id) ?? { call: null, result: null };
      hosted.set(data.call_id, pair);
      const typed = row as ItemRowOf<"hosted_tool">;
      const part: HostedToolItem["part"] = data.part;
      if (part === "call") {
        pair.call = typed;
      } else {
        pair.result = typed;
      }
      continue;
    }
    if (
      data.kind === "user_input" &&
      (inputRow === null || (row.ord ?? last) < (inputRow.ord ?? last))
    ) {
      if (inputRow !== null) {
        nodes.push(itemNode(inputRow, null, null));
      }
      inputRow = row;
      continue;
    }
    const streaming =
      (data.kind === "assistant_text" || data.kind === "reasoning" || data.kind === "plan") &&
      data.state === "streaming";
    const open = streaming || (data.kind === "notice" && data.state === "streaming");
    nodes.push(itemNode(row, joined(row, input.segments), open ? input.blockOf(row.key) : null));
  }
  for (const [call, pair] of hosted) {
    const place = pair.call ?? pair.result;
    if (place !== null) {
      const key = `hosted:${call}`;
      nodes.push(
        settle({
          kind: "hosted",
          key,
          slot: key,
          ord: place.ord ?? last,
          call: pair.call,
          result: pair.result,
        }),
      );
    }
  }
  nodes.sort(byPlace);
  for (const temp of input.temps) {
    const key = `block:${temp.block}`;
    nodes.push(
      settle({
        kind: "temp",
        key,
        slot: key,
        ord: last,
        frame: temp.frame,
        block: temp.block,
        name: temp.name,
      }),
    );
  }

  const head = inputRow === null ? null : itemNode(inputRow, null, null);
  const work = nodes.map(isWork);
  const fold = foldOf(input.key, turn, input.members);
  const ord = turn?.ord ?? head?.ord ?? nodes[0]?.ord ?? last;
  const tally = tallyOf(nodes);
  const bulk = bulkOf(head, nodes, work);

  if (
    previous !== undefined &&
    previous.key === input.key &&
    previous.ord === ord &&
    previous.fold === fold &&
    previous.turn === turn &&
    previous.input === head &&
    sameRows(previous.nodes, nodes) &&
    sameRows(previous.work, work)
  ) {
    return previous;
  }
  return {
    key: input.key,
    ord,
    fold,
    turn,
    input: head,
    nodes,
    work,
    tally: previous !== undefined && sameTally(previous.tally, tally) ? previous.tally : tally,
    bulk,
  };
}

export interface SectionPlace {
  readonly key: string;
  readonly ord: number;
  readonly loose: boolean;
}

export interface Arrangement {
  readonly order: readonly string[];
  readonly groups: ReadonlyMap<string, readonly string[]>;
}

export function arrange(placements: readonly SectionPlace[]): Arrangement {
  const sorted = [...placements].sort(byPlace);
  const order: string[] = [];
  const groups = new Map<string, string[]>();
  let open: string[] | null = null;
  for (const place of sorted) {
    if (!place.loose) {
      order.push(place.key);
      open = null;
      continue;
    }
    if (open === null) {
      open = [];
      const key = `g:${place.key}`;
      groups.set(key, open);
      order.push(key);
    }
    open.push(place.key);
  }
  return { order, groups };
}

export type Step =
  | { readonly kind: "node"; readonly key: string; readonly node: TimelineNode }
  | {
      readonly kind: "batch";
      readonly key: string;
      readonly verb: string;
      readonly nodes: readonly ToolNode[];
    };

export function verbOf(data: ToolItem): string {
  return data.display?.kind ?? data.stands_for ?? data.name ?? "";
}

function plain(node: TimelineNode): node is ToolNode {
  return (
    node.kind === "tool" &&
    node.row.data.state === "ended" &&
    node.row.data.result?.status === "ok" &&
    node.children.length === 0 &&
    node.approvals.length === 0 &&
    node.questions.length === 0 &&
    node.subagents.length === 0 &&
    node.row.data.unapproved !== true &&
    (node.row.data.anomalies ?? []).length === 0
  );
}

export function stepsOf(nodes: readonly TimelineNode[], batch: boolean): readonly Step[] {
  const steps: Step[] = [];
  let run: ToolNode[] = [];
  const close = (): void => {
    const [only] = run;
    if (only !== undefined && run.length === 1) {
      steps.push({ kind: "node", key: only.key, node: only });
    } else if (only !== undefined) {
      steps.push({
        kind: "batch",
        key: `batch:${only.key}`,
        verb: verbOf(only.row.data),
        nodes: run,
      });
    }
    run = [];
  };
  for (const node of nodes) {
    if (batch && plain(node)) {
      const [head] = run;
      if (head !== undefined && verbOf(head.row.data) !== verbOf(node.row.data)) {
        close();
      }
      run.push(node);
      continue;
    }
    close();
    steps.push({ kind: "node", key: node.key, node });
  }
  close();
  return steps;
}

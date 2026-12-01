import {
  arrange,
  deriveSection,
  sectionOfRow,
  type FoldKind,
  type SectionPlace,
  type Section,
  type Temp,
  type TempKind,
} from "./derive";
import { emptyOutput, LiveOutput, LiveText, type OutputTail } from "./live";
import {
  timelineRow,
  type Frame,
  type Progress,
  type TimelineEvent,
  type TimelineRow,
  type WireRow,
} from "./rows";

export interface Fold {
  readonly kind: FoldKind;
  readonly keys: readonly string[];
}

export interface Outline {
  readonly ready: boolean;
  readonly older: boolean;
  readonly order: readonly string[];
  readonly folds: ReadonlyMap<string, Fold>;
  readonly queued: readonly string[];
  readonly asking: readonly string[];
  readonly running: string | null;
}

export const emptyOutline: Outline = {
  ready: false,
  older: false,
  order: [],
  folds: new Map(),
  queued: [],
  asking: [],
  running: null,
};

export type Flush = (run: () => void) => void;

export interface Counters {
  derived: number;
  arranged: number;
  notified: number;
  flushed: number;
}

interface Cont {
  readonly rev: number;
  readonly text: string;
}

interface OpenTemp extends Temp {
  readonly turn: number;
}

const tempKinds: Readonly<Record<string, TempKind>> = {
  text_delta: "text",
  reasoning_delta: "reasoning",
  tool_input_delta: "tool",
};

const noSegments: readonly string[] = [];

function rowId(row: { readonly type: string; readonly key: string }): string {
  return `${row.type}:${row.key}`;
}

function sameList(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((value, index) => value === second[index]);
}

function sameFolds(first: ReadonlyMap<string, Fold>, second: ReadonlyMap<string, Fold>): boolean {
  if (first.size !== second.size) {
    return false;
  }
  for (const [key, fold] of first) {
    const other = second.get(key);
    if (other === undefined || other.kind !== fold.kind || !sameList(other.keys, fold.keys)) {
      return false;
    }
  }
  return true;
}

function attemptOf(block: string): number | null {
  const match = /^(\d+)\.\d+$/.exec(block);
  return match === null ? null : Number(match[1]);
}

export class TimelineStore {
  readonly counters: Counters = { derived: 0, arranged: 0, notified: 0, flushed: 0 };

  readonly #flush: Flush;
  readonly #listeners = new Map<string, Set<() => void>>();

  readonly #rows = new Map<string, TimelineRow>();
  readonly #home = new Map<string, string>();
  readonly #members = new Map<string, Map<string, TimelineRow>>();
  readonly #loose = new Map<string, TimelineRow>();
  readonly #conts = new Map<string, Map<number, Cont>>();
  readonly #contHome = new Map<string, { readonly of: string; readonly n: number }>();
  readonly #blockRow = new Map<string, string>();
  readonly #rowBlock = new Map<string, string>();
  readonly #slots = new Map<string, string>();
  readonly #temps = new Map<string, OpenTemp>();
  readonly #names = new Map<string, string>();
  readonly #blockTurn = new Map<string, number>();
  readonly #text = new LiveText();
  readonly #output = new LiveOutput();
  readonly #hints = new Map<string, Progress>();

  #groups: ReadonlyMap<string, readonly string[]> = new Map();
  #placed: readonly string[] = [];
  #older = false;
  #ready = false;

  #sections = new Map<string, Section>();
  #outline: Outline = emptyOutline;
  readonly #texts = new Map<string, string>();
  readonly #outputs = new Map<string, OutputTail>();
  readonly #progress = new Map<string, Progress>();

  readonly #dirtySections = new Set<string>();
  readonly #dirtyTexts = new Set<string>();
  readonly #dirtyOutputs = new Set<string>();
  readonly #dirtyHints = new Set<string>();
  #dirtyPlaces = false;
  #dirtyOutline = false;
  #pending = false;

  constructor(
    flush: Flush = (run) => {
      queueMicrotask(run);
    },
  ) {
    this.#flush = flush;
  }

  readonly subscribe = (topic: string, listener: () => void): (() => void) => {
    const set = this.#listeners.get(topic) ?? new Set<() => void>();
    this.#listeners.set(topic, set);
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) {
        this.#listeners.delete(topic);
      }
    };
  };

  readonly outline = (): Outline => this.#outline;

  readonly section = (key: string): Section | null => this.#sections.get(key) ?? null;

  readonly text = (block: string): string => this.#texts.get(block) ?? "";

  readonly output = (block: string): OutputTail => this.#outputs.get(block) ?? emptyOutput;

  readonly progress = (block: string): Progress | null => this.#progress.get(block) ?? null;

  apply(events: readonly TimelineEvent[]): void {
    for (const event of events) {
      switch (event.kind) {
        case "reset":
          this.#reset();
          this.#older = event.older;
          this.#ready = true;
          this.#dirtyOutline = true;
          for (const row of event.rows) {
            this.#take(row, false);
          }
          break;
        case "rows":
          for (const row of event.rows) {
            this.#take(row, true);
          }
          break;
        case "page":
          this.#older = event.older;
          this.#dirtyOutline = true;
          for (const row of event.rows) {
            this.#take(row, false);
          }
          break;
        case "frame":
          this.#frame(event.frame);
          break;
        case "live":
          for (const block of this.#text.keep(event.blocks)) {
            this.#dirtyTexts.add(block);
            this.#closeTemp(block);
          }
          break;
      }
    }
    this.#schedule();
  }

  settle(): void {
    if (this.#pending) {
      this.#pending = false;
      this.#publish();
    }
  }

  #schedule(): void {
    if (this.#pending) {
      return;
    }
    this.#pending = true;
    this.#flush(() => {
      this.settle();
    });
  }

  #reset(): void {
    for (const key of this.#sections.keys()) {
      this.#dirtySections.add(key);
    }
    for (const block of this.#texts.keys()) {
      this.#dirtyTexts.add(block);
    }
    for (const block of this.#outputs.keys()) {
      this.#dirtyOutputs.add(block);
    }
    for (const block of this.#progress.keys()) {
      this.#dirtyHints.add(block);
    }
    this.#rows.clear();
    this.#home.clear();
    this.#members.clear();
    this.#loose.clear();
    this.#conts.clear();
    this.#contHome.clear();
    this.#blockRow.clear();
    this.#rowBlock.clear();
    this.#temps.clear();
    this.#names.clear();
    this.#blockTurn.clear();
    this.#text.clear();
    this.#output.clear();
    this.#hints.clear();
    this.#dirtyPlaces = true;
  }

  #sectionOfItem(key: string): string | null {
    return this.#home.get(`item:${key}`) ?? null;
  }

  #touch(section: string | null): void {
    if (section !== null) {
      this.#dirtySections.add(section);
    }
  }

  #take(wire: WireRow, deletes: boolean): void {
    const id = rowId(wire);
    if (
      wire.type === "item" &&
      this.#contHome.has(id) &&
      (wire.deleted === true || !this.#isCont(wire))
    ) {
      this.#dropCont(id);
    }
    if (wire.deleted === true) {
      if (deletes) {
        this.#remove(id);
      }
      return;
    }
    const row = timelineRow(wire);
    if (row === null) {
      return;
    }
    if (row.type === "item" && row.data.kind === "cont") {
      const held = this.#conts.get(row.data.of) ?? new Map<number, Cont>();
      this.#conts.set(row.data.of, held);
      const before = held.get(row.data.n);
      if (before !== undefined && before.rev >= row.rev) {
        return;
      }
      held.set(row.data.n, { rev: row.rev, text: row.data.text });
      this.#contHome.set(id, { of: row.data.of, n: row.data.n });
      this.#touch(this.#sectionOfItem(row.data.of));
      return;
    }
    const before = this.#rows.get(id);
    if (before !== undefined && before.rev >= row.rev) {
      return;
    }
    this.#rows.set(id, row);
    const section = sectionOfRow(row);
    const home = this.#home.get(id);
    if (section === null) {
      if (home !== undefined) {
        this.#leave(id, home);
        this.#home.delete(id);
      }
      if (before?.ord !== row.ord || !this.#loose.has(id)) {
        this.#dirtyPlaces = true;
      }
      this.#loose.set(id, row);
      this.#touchGroupOf(id);
    } else {
      if (this.#loose.delete(id)) {
        this.#dirtyPlaces = true;
      }
      if (home !== undefined && home !== section) {
        this.#leave(id, home);
      }
      const members = this.#members.get(section) ?? new Map<string, TimelineRow>();
      if (!this.#members.has(section)) {
        this.#members.set(section, members);
        this.#dirtyPlaces = true;
      }
      members.set(id, row);
      this.#home.set(id, section);
      this.#touch(section);
      if (row.type === "turn") {
        if (before?.ord !== row.ord) {
          this.#dirtyPlaces = true;
        }
        if (row.data.state === "ended" || row.data.terminal === true) {
          this.#endTurn(row.data.turn_seq);
        }
      }
    }
    for (const cover of row.blocks ?? []) {
      if (row.type === "item") {
        this.#blockRow.set(cover.block_id, row.key);
        if (!cover.last) {
          this.#rowBlock.set(row.key, cover.block_id);
        } else if (this.#rowBlock.get(row.key) === cover.block_id) {
          this.#rowBlock.delete(row.key);
        }
        if (!this.#slots.has(row.key)) {
          this.#slots.set(row.key, `block:${cover.block_id}`);
        }
      }
      this.#text.cover(cover.block_id, cover.upto, cover.last);
      this.#dirtyTexts.add(cover.block_id);
      this.#closeTemp(cover.block_id);
    }
  }

  #isCont(wire: WireRow): boolean {
    return (
      typeof wire.data === "object" &&
      wire.data !== null &&
      (wire.data as { kind?: unknown }).kind === "cont"
    );
  }

  #dropCont(id: string): void {
    const home = this.#contHome.get(id);
    if (home === undefined) {
      return;
    }
    this.#contHome.delete(id);
    const held = this.#conts.get(home.of);
    held?.delete(home.n);
    if (held?.size === 0) {
      this.#conts.delete(home.of);
    }
    this.#touch(this.#sectionOfItem(home.of));
  }

  #leave(id: string, section: string): void {
    const members = this.#members.get(section);
    members?.delete(id);
    if (members?.size === 0) {
      this.#members.delete(section);
      this.#dirtyPlaces = true;
    }
    this.#touch(section);
  }

  #remove(id: string): void {
    const row = this.#rows.get(id);
    if (row === undefined) {
      return;
    }
    this.#rows.delete(id);
    const home = this.#home.get(id);
    if (home !== undefined) {
      this.#leave(id, home);
      this.#home.delete(id);
    }
    if (this.#loose.delete(id)) {
      this.#dirtyPlaces = true;
    }
    if (row.type === "item") {
      this.#rowBlock.delete(row.key);
      this.#slots.delete(row.key);
    }
  }

  #touchGroupOf(id: string): void {
    for (const [group, ids] of this.#groups) {
      if (ids.includes(id)) {
        this.#dirtySections.add(group);
        return;
      }
    }
    this.#dirtyPlaces = true;
  }

  #endTurn(turn: number): void {
    const prefix = `p${String(turn)}.`;
    for (const block of this.#hints.keys()) {
      if (block.startsWith(prefix)) {
        this.#hints.delete(block);
        this.#dirtyHints.add(block);
      }
    }
    for (const [block, owner] of this.#blockTurn) {
      if (owner === turn) {
        this.#blockTurn.delete(block);
        this.#names.delete(block);
        if (this.#text.drop(block)) {
          this.#dirtyTexts.add(block);
        }
        this.#closeTemp(block);
      }
    }
  }

  #ended(turn: number): boolean {
    const row = this.#rows.get(`turn:${String(turn)}`);
    return row?.type === "turn" && (row.data.state === "ended" || row.data.terminal === true);
  }

  #closeTemp(block: string): void {
    const temp = this.#temps.get(block);
    if (temp !== undefined) {
      this.#temps.delete(block);
      const section = `t:${String(temp.turn)}`;
      this.#dirtySections.add(section);
      if (!this.#members.has(section)) {
        this.#dirtyPlaces = true;
      }
    }
  }

  #frame(frame: Frame): void {
    const block = frame.block_id;
    if (frame.kind === "progress") {
      this.#hint(frame);
      return;
    }
    if (frame.kind === "output_delta") {
      if (this.#output.frame(frame)) {
        this.#dirtyOutputs.add(block);
      }
      return;
    }
    const kind = tempKinds[frame.kind];
    if (kind === undefined) {
      return;
    }
    if (frame.abandon === true) {
      this.#text.frame(frame);
      this.#dirtyTexts.add(block);
      this.#closeTemp(block);
      return;
    }
    if (this.#text.finished(block) || this.#ended(frame.turn_seq)) {
      return;
    }
    this.#blockTurn.set(block, frame.turn_seq);
    if (this.#text.frame(frame)) {
      this.#dirtyTexts.add(block);
    }
    if (!this.#blockRow.has(block) && !this.#temps.has(block)) {
      this.#temps.set(block, {
        block,
        frame: kind,
        name: this.#names.get(block) ?? null,
        turn: frame.turn_seq,
      });
      const section = `t:${String(frame.turn_seq)}`;
      this.#dirtySections.add(section);
      if (!this.#members.has(section) && !this.#sections.has(section)) {
        this.#dirtyPlaces = true;
      }
    }
  }

  #hint(frame: Frame): void {
    const block = frame.block_id;
    if (frame.abandon === true || frame.data === undefined || !("code" in frame.data)) {
      if (this.#hints.delete(block)) {
        this.#dirtyHints.add(block);
      }
      return;
    }
    const hint = frame.data;
    this.#hints.set(block, hint);
    this.#dirtyHints.add(block);
    if (
      hint.code === "composing" &&
      typeof hint["block_id"] === "string" &&
      typeof hint["name"] === "string"
    ) {
      this.#names.set(hint["block_id"], hint["name"]);
      const temp = this.#temps.get(hint["block_id"]);
      if (temp !== undefined && temp.name !== hint["name"]) {
        this.#temps.set(temp.block, { ...temp, name: hint["name"] });
        this.#dirtySections.add(`t:${String(temp.turn)}`);
      }
    }
  }

  #tempsOf(
    section: string,
    members: ReadonlyMap<string, TimelineRow> | undefined,
  ): readonly Temp[] {
    if (this.#temps.size === 0 || !section.startsWith("t:")) {
      return [];
    }
    const turn = members?.get(`turn:${section.slice(2)}`);
    const step = turn?.type === "turn" ? turn.data.step : undefined;
    const shown: Temp[] = [];
    for (const temp of this.#temps.values()) {
      if (`t:${String(temp.turn)}` !== section) {
        continue;
      }
      if (
        step !== undefined &&
        step.purpose !== "main" &&
        attemptOf(temp.block) === step.attempt_seq
      ) {
        continue;
      }
      shown.push({ block: temp.block, frame: temp.frame, name: temp.name });
    }
    return shown;
  }

  #place(): void {
    this.counters.arranged += 1;
    const places: SectionPlace[] = [];
    const sections = new Set([...this.#members.keys()]);
    for (const temp of this.#temps.values()) {
      sections.add(`t:${String(temp.turn)}`);
    }
    for (const key of sections) {
      const members = this.#members.get(key);
      const turn = members?.get(`turn:${key.slice(2)}`);
      let ord = turn?.ord;
      if (ord === undefined && members !== undefined) {
        for (const row of members.values()) {
          if (row.ord !== undefined && (ord === undefined || row.ord < ord)) {
            ord = row.ord;
          }
        }
      }
      places.push({ key, ord: ord ?? Number.MAX_SAFE_INTEGER, loose: false });
    }
    for (const [id, row] of this.#loose) {
      places.push({ key: id, ord: row.ord ?? Number.MAX_SAFE_INTEGER, loose: true });
    }
    const arrangement = arrange(places);
    for (const [group, ids] of arrangement.groups) {
      const before = this.#groups.get(group);
      if (before === undefined || !sameList(before, ids)) {
        this.#dirtySections.add(group);
      }
    }
    for (const group of this.#groups.keys()) {
      if (!arrangement.groups.has(group)) {
        this.#dirtySections.add(group);
      }
    }
    this.#groups = arrangement.groups;
    this.#placed = arrangement.order;
    this.#dirtyOutline = true;
  }

  #derive(key: string): boolean {
    const before = this.#sections.get(key);
    let members: readonly TimelineRow[];
    let temps: readonly Temp[] = [];
    if (key.startsWith("g:")) {
      members = (this.#groups.get(key) ?? []).flatMap((id) => {
        const row = this.#loose.get(id);
        return row === undefined ? [] : [row];
      });
    } else {
      const held = this.#members.get(key);
      members = held === undefined ? [] : [...held.values()];
      temps = this.#tempsOf(key, held);
    }
    if (members.length === 0 && temps.length === 0) {
      return this.#sections.delete(key);
    }
    this.counters.derived += 1;
    const next = deriveSection(
      {
        key,
        members,
        temps,
        segments: (of) => {
          const held = this.#conts.get(of);
          return held === undefined
            ? noSegments
            : [...held.entries()]
                .sort((first, second) => first[0] - second[0])
                .map(([, cont]) => cont.text);
        },
        blockOf: (row) => this.#rowBlock.get(row) ?? null,
        slotOf: (row) => this.#slots.get(row) ?? row,
      },
      before,
    );
    if (next === before) {
      return false;
    }
    this.#sections.set(key, next);
    return true;
  }

  #outlined(): Outline {
    const order: string[] = [];
    const folds = new Map<string, Fold>();
    const queued: string[] = [];
    const asking: string[] = [];
    let running: string | null = null;
    let open: { kind: FoldKind; keys: string[] } | null = null;
    for (const key of this.#placed) {
      const section = this.#sections.get(key);
      if (section === undefined) {
        continue;
      }
      const state = section.turn?.data.state;
      if (state === "queued") {
        queued.push(key);
        continue;
      }
      if (state === "running" || state === "stopping") {
        running = key;
      }
      if (section.tally.asking > 0) {
        asking.push(key);
      }
      if (section.fold === null) {
        open = null;
        order.push(key);
        continue;
      }
      if (open === null || open.kind !== section.fold) {
        open = { kind: section.fold, keys: [] };
        const fold = `f:${key}`;
        folds.set(fold, open);
        order.push(fold);
      }
      open.keys.push(key);
    }
    const before = this.#outline;
    const next: Outline = {
      ready: this.#ready,
      older: this.#older,
      order: sameList(before.order, order) ? before.order : order,
      folds: sameFolds(before.folds, folds) ? before.folds : folds,
      queued: sameList(before.queued, queued) ? before.queued : queued,
      asking: sameList(before.asking, asking) ? before.asking : asking,
      running,
    };
    return next.ready === before.ready &&
      next.older === before.older &&
      next.order === before.order &&
      next.folds === before.folds &&
      next.queued === before.queued &&
      next.asking === before.asking &&
      next.running === before.running
      ? before
      : next;
  }

  #publish(): void {
    this.counters.flushed += 1;
    const topics: string[] = [];
    if (this.#dirtyPlaces) {
      this.#dirtyPlaces = false;
      this.#place();
    }
    if (this.#dirtySections.size > 0) {
      for (const key of this.#dirtySections) {
        if (this.#derive(key)) {
          topics.push(`s:${key}`);
          this.#dirtyOutline = true;
        }
      }
      this.#dirtySections.clear();
    }
    if (this.#dirtyOutline) {
      this.#dirtyOutline = false;
      const next = this.#outlined();
      if (next !== this.#outline) {
        this.#outline = next;
        topics.push("outline");
      }
    }
    for (const block of this.#dirtyTexts) {
      const next = this.#text.tail(block);
      if (next !== (this.#texts.get(block) ?? "")) {
        if (next === "") {
          this.#texts.delete(block);
        } else {
          this.#texts.set(block, next);
        }
        topics.push(`b:${block}`);
      }
    }
    this.#dirtyTexts.clear();
    for (const block of this.#dirtyOutputs) {
      const next = this.#output.tail(block);
      if (next === emptyOutput) {
        this.#outputs.delete(block);
      } else {
        this.#outputs.set(block, next);
      }
      topics.push(`o:${block}`);
    }
    this.#dirtyOutputs.clear();
    for (const block of this.#dirtyHints) {
      const next = this.#hints.get(block);
      if (next === undefined) {
        this.#progress.delete(block);
      } else {
        this.#progress.set(block, next);
      }
      topics.push(`p:${block}`);
    }
    this.#dirtyHints.clear();
    for (const topic of topics) {
      const listeners = this.#listeners.get(topic);
      if (listeners === undefined) {
        continue;
      }
      for (const listener of [...listeners]) {
        this.counters.notified += 1;
        listener();
      }
    }
  }
}

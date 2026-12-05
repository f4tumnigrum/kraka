import {
  alertsBetween,
  brand,
  localMachine,
  texts,
  type Language,
  type ListRow,
  type ListThread,
  type Os,
  type ThreadState,
} from "@kraka/interface-core";
import type { ListedRow } from "./work-service";

export interface BackgroundWords {
  readonly running: (count: number) => string;
  readonly waiting: (count: number) => string;
  readonly open: string;
  readonly quit: string;
  readonly state: (state: ThreadState) => string;
  readonly ask: (count: number) => string;
  readonly askDetail: string;
  readonly keep: string;
  readonly stop: string;
  readonly cancel: string;
}

export function backgroundWords(language: Language, os: Os): BackgroundWords {
  const text = texts[language];
  const desk = text.desk;
  return {
    running: (count) => desk.running(count),
    waiting: (count) => desk.waiting(count),
    open: desk.open(brand.name),
    quit: text.menu(os).quit(brand.name),
    state: (state) => text.threads.states[state],
    ask: (count) => desk.ask(count),
    askDetail: desk.askDetail(brand.name),
    keep: desk.keep,
    stop: desk.stop,
    cancel: desk.cancel,
  };
}

export interface Waiting {
  readonly machine: string;
  readonly threadId: string;
  readonly title: string;
  readonly state: ThreadState;
}

export interface BackgroundModel {
  readonly running: readonly string[];
  readonly waiting: readonly Waiting[];
  readonly rounds: number;
}

export const idleModel: BackgroundModel = { running: [], waiting: [], rounds: 0 };

const busyStates: ReadonlySet<ThreadState> = new Set(["work", "wait", "preparation"]);

export function listRow(row: ListedRow): ListRow {
  const { threadVersion, lineage, branch, executor, ...base } = row.summary;
  const summary: ListThread = {
    ...base,
    ...(threadVersion === undefined ? {} : { threadVersion }),
    ...(lineage === undefined ? {} : { lineage }),
    ...(branch === undefined ? {} : { branch }),
    ...(executor === undefined ? {} : { executor }),
  };
  return { summary, state: row.state, needsHuman: row.needsHuman };
}

function shown(row: ListRow): boolean {
  return row.summary.lifecycle.archivedAt === null && row.summary.lifecycle.state.kind === "active";
}

export function backgroundModel(
  rows: readonly ListRow[],
  machine: string = localMachine,
): BackgroundModel {
  const live = rows.filter(shown);
  return {
    running: live
      .filter((row) => !row.needsHuman && busyStates.has(row.state))
      .map((row) => row.summary.threadId),
    waiting: live
      .filter((row) => row.needsHuman)
      .map((row) => ({
        machine,
        threadId: row.summary.threadId,
        title: row.summary.title,
        state: row.state,
      })),
    rounds: live.reduce((total, row) => total + row.summary.activeRounds, 0),
  };
}

export function mergedModel(models: readonly BackgroundModel[]): BackgroundModel {
  return {
    running: models.flatMap((model) => model.running),
    waiting: models.flatMap((model) => model.waiting),
    rounds: models.reduce((total, model) => total + model.rounds, 0),
  };
}

export function busy(model: BackgroundModel): boolean {
  return (
    model.running.length > 0 ||
    model.waiting.some((row) => row.state === "approval" || row.state === "answer") ||
    model.rounds > 0
  );
}

export function backgroundAlerts(
  before: readonly ListRow[] | null,
  after: readonly ListRow[],
): readonly ListRow[] {
  return before === null ? [] : alertsBetween(before, after);
}

export type TrayItem =
  | { readonly kind: "status"; readonly label: string }
  | {
      readonly kind: "thread";
      readonly label: string;
      readonly machine: string;
      readonly threadId: string;
    }
  | { readonly kind: "open"; readonly label: string }
  | { readonly kind: "quit"; readonly label: string };

export interface TrayView {
  readonly visible: boolean;
  readonly title: string;
  readonly items: readonly TrayItem[];
}

const shownThreads = 8;

export function trayView(
  model: BackgroundModel,
  words: BackgroundWords,
  visible: boolean,
): TrayView {
  const status: TrayItem[] = [];
  if (model.running.length > 0)
    status.push({ kind: "status", label: words.running(model.running.length) });
  if (model.waiting.length > 0)
    status.push({ kind: "status", label: words.waiting(model.waiting.length) });
  const threads: TrayItem[] = model.waiting.slice(0, shownThreads).map((row) => ({
    kind: "thread",
    label: `${row.title} · ${words.state(row.state)}`,
    machine: row.machine,
    threadId: row.threadId,
  }));
  return {
    visible,
    title: status.map((item) => item.label).join(", "),
    items: [
      ...status,
      ...threads,
      { kind: "open", label: words.open },
      { kind: "quit", label: words.quit },
    ],
  };
}

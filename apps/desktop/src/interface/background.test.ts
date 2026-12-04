import { expect, test } from "bun:test";
import type { ListRow, ThreadState } from "@kraka/interface-core";
import { texts } from "@kraka/interface-core";
import {
  backgroundAlerts,
  backgroundModel,
  backgroundWords,
  busy,
  idleModel,
  trayView,
} from "./background";

function row(
  threadId: string,
  state: ThreadState,
  needsHuman: boolean,
  activeRounds: number,
  archived = false,
): ListRow {
  return {
    summary: {
      threadId,
      projectId: "project",
      parentThreadId: null,
      version: "1",
      title: `Thread ${threadId}`,
      createdAt: 1,
      lastActivityAt: 1,
      lifecycle: {
        archivedAt: archived ? 2 : null,
        state: {
          kind: "active",
          pinnedAt: null,
          pinPosition: null,
          manualPosition: null,
          snoozedUntil: null,
        },
      },
      openTodos: 0,
      activeRounds,
    },
    state,
    needsHuman,
  };
}

test("the background model counts running conversations and the ones waiting for the person", () => {
  const model = backgroundModel([
    row("a", "work", false, 1),
    row("b", "wait", false, 1),
    row("c", "approval", true, 1),
    row("d", "ready", false, 0),
    row("e", "work", false, 1, true),
  ]);
  expect(model.running).toEqual(["a", "b"]);
  expect(model.waiting).toEqual([
    { machine: "local", threadId: "c", title: "Thread c", state: "approval" },
  ]);
  expect(model.rounds).toBe(3);
  expect(busy(model)).toBe(true);
  expect(busy(idleModel)).toBe(false);
  expect(busy(backgroundModel([row("f", "failure", true, 0)]))).toBe(false);
});

test("alerts follow the interface's rule and start only after a first reading", () => {
  const first = [row("a", "work", false, 1)];
  const next = [row("a", "approval", true, 1)];
  expect(backgroundAlerts(null, next)).toEqual([]);
  expect(backgroundAlerts(first, next).map((each) => each.summary.threadId)).toEqual(["a"]);
  expect(backgroundAlerts(next, next)).toEqual([]);
});

test("the tray view names counts, the conversations that need the person, open and quit", () => {
  const words = backgroundWords("en", "mac");
  const view = trayView(
    backgroundModel([
      row("a", "work", false, 1),
      row("b", "work", false, 1),
      row("c", "answer", true, 1),
    ]),
    words,
    true,
  );
  expect(view.items).toEqual([
    { kind: "status", label: "2 conversations running" },
    { kind: "status", label: "1 waiting for you" },
    {
      kind: "thread",
      label: `Thread c · ${words.state("answer")}`,
      machine: "local",
      threadId: "c",
    },
    { kind: "open", label: "Open Kraka" },
    { kind: "quit", label: words.quit },
  ]);
  expect(
    trayView(idleModel, backgroundWords("zh", "windows"), false).items.map((item) => item.kind),
  ).toEqual(["open", "quit"]);
});

test("the background words come from the product catalog in the chosen language", () => {
  for (const language of ["en", "zh"] as const) {
    const words = backgroundWords(language, "mac");
    const desk = texts[language].desk;
    expect(words.running(3)).toBe(desk.running(3));
    expect(words.waiting(2)).toBe(desk.waiting(2));
    expect(words.open).toBe(desk.open("Kraka"));
    expect(words.ask(4)).toBe(desk.ask(4));
    expect(words.askDetail).toBe(desk.askDetail("Kraka"));
    expect([words.keep, words.stop, words.cancel]).toEqual([desk.keep, desk.stop, desk.cancel]);
    expect(words.state("approval")).toBe(texts[language].threads.states.approval);
  }
  expect(backgroundWords("zh", "mac").open).not.toBe(backgroundWords("en", "mac").open);
});

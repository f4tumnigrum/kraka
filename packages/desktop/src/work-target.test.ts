import { expect, test } from "bun:test";
import {
  formatThreadLink,
  type ThreadLinkOutcome,
  type ThreadLinkTarget,
} from "@kraka/client-runtime";
import { EnvironmentIdSchema, SyncCursorSchema, ThreadIdSchema } from "@kraka/protocol";
import * as v from "valibot";
import { threadLinkRouter, type LinkedTarget } from "./work-target";

const E = v.parse(EnvironmentIdSchema, "E"),
  other = v.parse(EnvironmentIdSchema, "unpaired");
const thread = (id: string) => v.parse(ThreadIdSchema, id);
const head = (threadId: string) =>
  v.parse(SyncCursorSchema, {
    environmentId: "E",
    databaseGeneration: "g",
    visibilityGeneration: "1",
    scope: { kind: "thread", threadId },
    shapeVersion: 1,
    through: "3",
  });
type Fake = LinkedTarget & { outcome: ThreadLinkOutcome; closed: boolean };
function fake(target: ThreadLinkTarget, state: "offline" | "opened" = "offline"): Fake {
  const made: Fake = {
    ...target,
    closed: false,
    outcome:
      state === "opened"
        ? { kind: "opened", head: head(target.threadId), canSend: true, ...target }
        : { kind: "offline", cached: null, ...target },
    link: async () => made.outcome,
  };
  return made;
}
function window(first: Fake) {
  const observed: Array<Record<string, unknown>> = [],
    shown: Fake[] = [],
    opened: ThreadLinkTarget[] = [];
  let current = first,
    focused = 0;
  const router = threadLinkRouter<Fake>({
    current: () => current,
    async open(target) {
      opened.push(target);
      // This device has a registration for E only.
      if (target.environmentId !== E) throw Error("Desktop device registration missing");
      return fake(target, "opened");
    },
    async show(next) {
      current.closed = true;
      current = next;
      shown.push(next);
    },
    focus: () => void focused++,
    observed: (record) => void observed.push(record as Record<string, unknown>),
  });
  return { router, observed, shown, opened, current: () => current, focused: () => focused };
}

test("a link to another thread retargets the one window, and a link to its own thread only focuses it", async () => {
  const w = window(fake({ environmentId: E, threadId: thread("T1") }, "opened"));
  await w.router.route(formatThreadLink({ environmentId: E, threadId: thread("T1") }), "running");
  expect(w.opened).toEqual([]);
  expect(w.focused()).toBe(1);
  expect(w.observed).toEqual([
    {
      kind: "threadLink",
      source: "running",
      outcome: "opened",
      environmentId: E,
      threadId: "T1",
      through: "3",
      canSend: true,
    },
  ]);
  const first = w.current();
  await w.router.route(formatThreadLink({ environmentId: E, threadId: thread("T2") }), "running");
  expect(w.shown).toHaveLength(1);
  expect(first.closed).toBe(true);
  expect(w.current()).toMatchObject({ environmentId: E, threadId: "T2", closed: false });
  expect(w.observed.at(-1)).toMatchObject({ outcome: "opened", threadId: "T2" });
  expect(w.observed).toHaveLength(2);
}, 30000);

test("a path, a damaged link or an unpaired environment leaves the window on its target", async () => {
  const w = window(fake({ environmentId: E, threadId: thread("T1") }, "opened"));
  for (const raw of ["/tmp/project", "kraka://thread/E", "https://kraka.test/#thread/E/T2"])
    await w.router.route(raw, "running");
  expect(w.observed).toEqual([
    { kind: "threadLink", source: "running", outcome: "malformed" },
    { kind: "threadLink", source: "running", outcome: "malformed" },
    { kind: "threadLink", source: "running", outcome: "malformed" },
  ]);
  await w.router.route(
    formatThreadLink({ environmentId: other, threadId: thread("T9") }),
    "running",
  );
  expect(w.observed.at(-1)).toEqual({
    kind: "threadLink",
    source: "running",
    outcome: "unknownEnvironment",
    environmentId: other,
    threadId: "T9",
  });
  expect(w.shown).toEqual([]);
  expect(w.current()).toMatchObject({ threadId: "T1", closed: false });
}, 30000);

test("the outcome of a link is reported once per change, as its session settles", async () => {
  const initial = fake({ environmentId: E, threadId: thread("T1") });
  const w = window(initial);
  w.router.began(initial, "initial");
  w.router.changed(initial);
  await initial.link();
  await Promise.resolve();
  w.router.changed(initial);
  await Promise.resolve();
  await Promise.resolve();
  initial.outcome = {
    kind: "opened",
    head: head("T1"),
    canSend: false,
    environmentId: E,
    threadId: thread("T1"),
  };
  w.router.changed(initial);
  w.router.changed(initial);
  await Promise.resolve();
  await Promise.resolve();
  expect(w.observed.map((record) => [record.source, record.outcome])).toEqual([
    ["initial", "offline"],
    ["initial", "opened"],
  ]);
}, 30000);

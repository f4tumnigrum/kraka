import { expect, test } from "bun:test";
import {
  conversationPattern,
  draftProject,
  dropConversations,
  openTab,
  pageKey,
  parsePage,
  parseTabs,
  samePage,
} from "./tabs";

const thread = "2e3176f6-743d-442d-a8a5-5040e6d835d5";
const project = "8e57d614-7e91-4a76-9316-968e1c4b94bc";

test("pages accept the sample and environment id shapes", () => {
  expect(parsePage({ kind: "conversation", id: thread })).toEqual({
    kind: "conversation",
    machine: "local",
    id: thread,
  });
  expect(parsePage({ kind: "conversation", id: "cnv_01HZZZZZZZZZZZZZZZZZZZZZZZ" })).toEqual({
    kind: "conversation",
    machine: "local",
    id: "cnv_01HZZZZZZZZZZZZZZZZZZZZZZZ",
  });
  expect(draftProject(project)).toBe(project);
  expect(draftProject("prj_01HZZZZZZZZZZZZZZZZZZZZZZZ")).toBe("prj_01HZZZZZZZZZZZZZZZZZZZZZZZ");
});

test("pages refuse ids of any other shape", () => {
  for (const id of [
    "",
    "thread",
    thread.toUpperCase(),
    `${thread}x`,
    `../${thread}`,
    "cnv_01hzzzzzzzzzzzzzzzzzzzzzzz",
    "2e3176f6743d442da8a55040e6d835d5",
  ])
    expect([id, conversationPattern.test(id), draftProject(id)]).toEqual([id, false, null]);
});

test("saved tabs keep environment threads and drop duplicates", () => {
  const tabs = parseTabs({
    list: [
      { key: "t1", page: { kind: "conversation", id: thread } },
      { key: "t2", page: { kind: "conversation", id: thread } },
      { key: "t3", page: { kind: "draft", project } },
    ],
    active: "t3",
  });
  expect(tabs.list.map((tab) => tab.key)).toEqual(["t1", "t3"]);
  expect(tabs.active).toBe("t3");
});

const remote = "6f1d2a40-0b7e-4c3a-9c55-0d5c2b7e9a11";

test("saved pages keep their machine and old pages belong to the local machine", () => {
  expect(parsePage({ kind: "conversation", machine: remote, id: thread })).toEqual({
    kind: "conversation",
    machine: remote,
    id: thread,
  });
  expect(parsePage({ kind: "draft", project })).toEqual({
    kind: "draft",
    machine: "local",
    project,
  });
  expect(parsePage({ kind: "draft", machine: remote, project })).toEqual({
    kind: "draft",
    machine: remote,
    project,
  });
  expect(parsePage({ kind: "conversation", machine: "../x", id: thread })).toBeNull();
  expect(parsePage({ kind: "conversation", machine: "settings", id: thread })).toBeNull();
  expect(parsePage({ kind: "draft", machine: "a/b", project })).toEqual({
    kind: "draft",
    machine: "local",
    project: null,
  });
});

test("the same thread id on two machines is two pages and two tabs", () => {
  const here = { kind: "conversation", machine: "local", id: thread } as const;
  const there = { kind: "conversation", machine: remote, id: thread } as const;
  expect(samePage(here, there)).toBe(false);
  expect(pageKey(here)).not.toBe(pageKey(there));
  const opened = openTab(openTab(parseTabs(null), here), there);
  expect(opened.list.map((tab) => tab.page)).toEqual([{ kind: "home" }, here, there]);
  const saved = parseTabs({
    list: [
      { key: "t1", page: here },
      { key: "t2", page: there },
    ],
    active: "t1",
  });
  expect(saved.list).toHaveLength(2);
  const dropped = dropConversations(saved, new Set([`${remote}/${thread}`]));
  expect(dropped.list.map((tab) => tab.page)).toEqual([here]);
});

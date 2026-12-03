import { expect, test } from "bun:test";
import { conversationPattern, draftProject, parsePage, parseTabs } from "./tabs";

const thread = "2e3176f6-743d-442d-a8a5-5040e6d835d5";
const project = "8e57d614-7e91-4a76-9316-968e1c4b94bc";

test("pages accept the sample and environment id shapes", () => {
  expect(parsePage({ kind: "conversation", id: thread })).toEqual({
    kind: "conversation",
    id: thread,
  });
  expect(parsePage({ kind: "conversation", id: "cnv_01HZZZZZZZZZZZZZZZZZZZZZZZ" })).toEqual({
    kind: "conversation",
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

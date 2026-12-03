import { expect, test } from "bun:test";
import { threadContextOf } from "@kraka/client-runtime";
import { ObjectVersionSchema, ProjectIdSchema, ThreadIdSchema } from "@kraka/protocol";
import * as v from "valibot";
import { settled } from "../../../tools/fixtures/shared/settled";
import { LinkDouble, listCounts, listThread } from "./link-double";

const threadId = v.parse(ThreadIdSchema, "thread-one");
const projectId = v.parse(ProjectIdSchema, "project");
const baseVersion = v.parse(ObjectVersionSchema, "1");

test("the link double scripts receipts, installs real passes and fans out feeds", async () => {
  const link = new LinkDouble();
  expect(await settled(link.rpc("thread.rename", { threadId, title: "x" }))).toThrow(
    "not sendable",
  );
  link.connect({ minor: 10 });
  expect(link.state.get().session.phase).toBe("sendable");

  link.answer("thread.rename", { kind: "actionAccepted" });
  link.reject("thread.delete", { kind: "notFound" });
  const accepted = await link.rpc("thread.rename", { threadId, title: "Renamed" });
  const rejected = await link.rpc("thread.delete", { threadId, baseVersion });
  expect(accepted.kind).toBe("accepted");
  expect(rejected.kind === "rejected" && rejected.failure.kind).toBe("notFound");
  expect(link.callsOf("thread.rename")).toEqual([{ threadId, title: "Renamed" }]);
  expect(await settled(link.rpc("thread.clear", { threadId }))).toThrow("No scripted");

  const list = link.openList(projectId);
  await link
    .list(projectId)
    .install([
      ...listThread("thread-one", "First"),
      ...listThread("thread-two", "Second"),
      listCounts(2),
    ]);
  expect(list.reading.get()?.rows.map((row) => row.summary.title)).toEqual(["First", "Second"]);
  expect(list.scope.get().phase).toBe("current");

  const feed = link.openThread(threadId);
  await link.thread(threadId).install([
    {
      kind: "object.replace",
      object: {
        objectType: "thread",
        value: {
          id: threadId,
          projectId,
          worktreeId: null,
          title: "First",
          lineage: { kind: "root" },
          version: "1",
        },
      },
    },
    {
      kind: "thread.context",
      context: {
        threadId,
        instanceId: "codex",
        model: "gpt",
        usedTokens: 1200,
        windowTokens: 128000,
        windowSource: "estimated",
        autoCompactAt: null,
        observedAt: 5,
        version: "1",
      },
    },
  ]);
  expect(threadContextOf(feed.cache.get(), "studio", threadId)?.usedTokens).toBe(1200);
  expect(feed.scope.get().permissions).toContain("thread.send");

  await link.sendInput(threadId, { text: "hello", attachments: [], references: [] });
  expect(feed.inputs.get().pending.map((item) => item.content.text)).toEqual(["hello"]);

  const notices: string[] = [];
  const stop = link.notices((message) => notices.push(message.kind));
  link.notice({ kind: "thread.usageChanged", threadId, version: 2 });
  stop();
  link.notice({ kind: "thread.usageChanged", threadId, version: 3 });
  expect(notices).toEqual(["thread.usageChanged"]);

  feed.close();
  expect(link.thread(threadId).closed).toBe(1);
});

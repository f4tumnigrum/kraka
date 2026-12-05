import { expect, test } from "bun:test";
import { RequestResultSchema, ThreadIdSchema } from "@kraka/protocol";
import * as v from "valibot";
import { liveWork } from "../src/platform/live/live-platform";
import { LinkDouble } from "./link-double";
import { threadChange } from "./thread-changes";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("opening and closing fifty threads leaves no feed, listener or watch behind", async () => {
  const link = new LinkDouble();
  link.connect();
  link.answer("thread.readUsage", (payload) =>
    v.parse(RequestResultSchema, {
      kind: "threadUsage",
      threadId: payload.threadId,
      buckets: [],
      limits: [],
      version: 1,
    }),
  );
  const { work, threads } = liveWork(link);
  await tick();
  const base = link.held;
  expect(base.notices).toBeGreaterThan(0);
  const ids = Array.from({ length: 5 }, (_, at) => `thread-${String(at)}`);
  for (const id of ids)
    await link
      .thread(v.parse(ThreadIdSchema, id))
      .install([
        threadChange(
          1,
          { directory: { kind: "projectRoot", directoryId: "dir", generation: "1" } },
          id,
        ),
      ]);
  let watched = 0;
  for (let round = 0; round < 50; round++) {
    const session = work.openThread(ids[round % ids.length] ?? "thread-0");
    const stop = session.state.subscribe(() => undefined);
    const repo = session.repo.subscribe(() => undefined);
    await tick();
    watched = Math.max(watched, link.held.watches);
    expect(link.held.feeds).toBeGreaterThan(base.feeds);
    repo();
    stop();
    session.close();
  }
  await tick();
  expect(watched).toBe(1);
  expect(link.held).toEqual(base);
  expect(threads.state.get().link).toBe("connecting");
});

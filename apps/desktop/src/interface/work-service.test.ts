import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DESKTOP_WORK_LIMITS,
  parseDesktopWorkRequest,
  type DesktopWorkPush,
  type DesktopWorkReply,
} from "@kraka/protocol";
import { openLocalInputs } from "@kraka/client-runtime/sqlite";
import { DeviceKeyMissing } from "../device-key";
import { openWorkService, type WorkClient } from "./work-service";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const run of cleanup.splice(0).reverse()) await run();
});

async function unpairedService() {
  const dir = await mkdtemp(join(tmpdir(), "kraka-work-service-"));
  const storage = openLocalInputs(join(dir, "work.sqlite"));
  const service = openWorkService({
    site: {
      environments: () => {
        throw new DeviceKeyMissing("no device");
      },
      key: () => Promise.reject(new DeviceKeyMissing("no device")),
      instance: async () => null,
      state: storage.state,
      outbox: storage.outbox,
    },
    tickMs: 0,
  });
  cleanup.push(async () => {
    await service.close();
    storage.close();
    await rm(dir, { recursive: true, force: true });
  });
  return service;
}

function client() {
  const pushes: DesktopWorkPush[] = [];
  const made: WorkClient & { readonly pushes: DesktopWorkPush[] } = {
    pushes,
    push: (message) => {
      pushes.push(message);
    },
  };
  return made;
}

type Service = Awaited<ReturnType<typeof unpairedService>>;

function asker(service: Service, who: WorkClient) {
  return (message: unknown, bytes: Uint8Array | null = null): Promise<DesktopWorkReply> => {
    const request = parseDesktopWorkRequest(message);
    if (request === null) throw Error(`Invalid request ${JSON.stringify(message)}`);
    return service.handle(who, request, bytes);
  };
}

const refused: DesktopWorkReply = { kind: "failed", failure: "refused" };
const limit: DesktopWorkReply = { kind: "failed", failure: "limit" };

function lastState(pushes: readonly DesktopWorkPush[]) {
  return [...pushes].reverse().find((push) => push.kind === "state");
}

function value(reply: DesktopWorkReply): unknown {
  if (reply.kind !== "done") throw Error(`Expected an answer, got ${reply.failure}`);
  return reply.value;
}

const gitWatch = {
  kind: "git.watch",
  watch: {
    target: { kind: "thread", threadId: "thread", directoryId: "directory", generation: "1" },
    granularity: "branch",
  },
};

test("a window must attach first, and attaching pushes state and the cache", async () => {
  const service = await unpairedService();
  const window = client();
  const ask = asker(service, window);
  expect(await ask({ kind: "list.open", projectId: null })).toEqual(refused);
  expect(await ask({ kind: "attach" })).toEqual({ kind: "done", value: null });
  expect(window.pushes.slice(0, 2).map((push) => push.kind)).toEqual(["state", "cache.reset"]);
  for (let tries = 0; tries < 50; tries++) {
    const state = lastState(window.pushes);
    if (state?.kind === "state" && (state.session as { phase: string }).phase === "unpaired") break;
    await Bun.sleep(5);
  }
  const state = lastState(window.pushes);
  expect(state).toMatchObject({
    kind: "state",
    session: { phase: "unpaired", reason: "notRegistered" },
    environment: null,
    local: true,
    reconnecting: false,
  });
  expect(await ask({ kind: "rpc", method: "project.list", payload: {} })).toEqual({
    kind: "failed",
    failure: "unpaired",
  });
});

test("feed handles answer only to the window that opened them", async () => {
  const service = await unpairedService();
  const first = client();
  const second = client();
  const askFirst = asker(service, first);
  const askSecond = asker(service, second);
  await askFirst({ kind: "attach" });
  await askSecond({ kind: "attach" });
  const { feed } = value(await askFirst({ kind: "list.open", projectId: null })) as {
    feed: string;
  };
  expect(
    first.pushes.filter((push) => "feed" in push && push.feed === feed).map((push) => push.kind),
  ).toEqual(["feed.scope", "feed.earlier"]);
  expect(await askSecond({ kind: "feed.close", feed })).toEqual(refused);
  expect(await askSecond({ kind: "list.earlier", feed })).toEqual(refused);
  expect(await askFirst({ kind: "thread.older", feed })).toEqual(refused);
  expect(await askFirst({ kind: "feed.close", feed: "f999999" })).toEqual(refused);
  expect(await askFirst({ kind: "feed.close", feed })).toEqual({ kind: "done", value: null });
  expect(await askFirst({ kind: "feed.close", feed })).toEqual(refused);
  const { watch } = value(await askFirst(gitWatch)) as { watch: string };
  expect(await askSecond({ kind: "git.unwatch", watch })).toEqual(refused);
  expect(await askFirst({ kind: "git.unwatch", watch })).toEqual({ kind: "done", value: null });
});

test("each window is held to its limits on feeds, watches and uploads", async () => {
  const service = await unpairedService();
  const window = client();
  const ask = asker(service, window);
  await ask({ kind: "attach" });
  for (let index = 0; index < DESKTOP_WORK_LIMITS.feeds; index++)
    value(await ask({ kind: "thread.open", threadId: `thread-${String(index % 3)}` }));
  expect(await ask({ kind: "list.open", projectId: null })).toEqual(limit);
  for (let index = 0; index < DESKTOP_WORK_LIMITS.watches; index++) value(await ask(gitWatch));
  expect(await ask(gitWatch)).toEqual(limit);
  const begin = {
    kind: "upload.begin",
    attachmentId: "attachment",
    target: { kind: "thread", threadId: "thread" },
    mediaType: "text/plain",
    byteLength: 4,
  };
  const uploads: string[] = [];
  for (let index = 0; index < DESKTOP_WORK_LIMITS.uploads; index++)
    uploads.push((value(await ask(begin)) as { upload: string }).upload);
  expect(await ask(begin)).toEqual(limit);
  const [one, two, three] = uploads;
  expect(
    await ask({ kind: "upload.chunk", upload: one, byteLength: 3 }, new Uint8Array(3)),
  ).toEqual({ kind: "done", value: null });
  expect(
    await ask({ kind: "upload.chunk", upload: one, byteLength: 2 }, new Uint8Array(2)),
  ).toEqual(refused);
  expect(await ask({ kind: "upload.finish", upload: one })).toEqual(refused);
  expect(await ask({ kind: "upload.finish", upload: two })).toEqual(refused);
  expect(await ask({ kind: "upload.cancel", upload: three })).toEqual({
    kind: "done",
    value: null,
  });
  value(await ask(begin));
  value(await ask(begin));
});

test("detaching or forgetting a window closes all of its feeds, watches and uploads", async () => {
  const service = await unpairedService();
  const window = client();
  const ask = asker(service, window);
  await ask({ kind: "attach" });
  const { feed } = value(await ask({ kind: "thread.open", threadId: "thread" })) as {
    feed: string;
  };
  const { watch } = value(await ask(gitWatch)) as { watch: string };
  await ask({ kind: "detach" });
  expect(await ask({ kind: "feed.close", feed })).toEqual(refused);
  await ask({ kind: "attach" });
  expect(await ask({ kind: "feed.close", feed })).toEqual(refused);
  expect(await ask({ kind: "git.unwatch", watch })).toEqual(refused);
  for (let index = 0; index < DESKTOP_WORK_LIMITS.feeds; index++)
    value(await ask({ kind: "list.open", projectId: null }));
  service.forget(window);
  const before = window.pushes.length;
  expect(await ask({ kind: "retry" })).toEqual(refused);
  await Bun.sleep(5);
  expect(window.pushes.length).toBe(before);
  await ask({ kind: "attach" });
  value(await ask({ kind: "list.open", projectId: null }));
});

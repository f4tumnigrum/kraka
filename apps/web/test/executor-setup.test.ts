import { expect, test } from "bun:test";
import { RequestResultSchema } from "@kraka/protocol";
import * as v from "valibot";
import { executorSetup, signInStateOf } from "../src/platform/live/executor-setup";
import type { CatalogFeed } from "../src/platform/live/catalog-feed";
import { LinkDouble } from "./link-double";

const result = (value: unknown) => v.parse(RequestResultSchema, value);

function feedDouble() {
  const calls = { reprobed: [] as string[][], relisted: 0 };
  const feed = {
    listed: () => undefined,
    reprobe: async (ids: readonly string[]) => {
      calls.reprobed.push([...ids]);
    },
    relist: () => {
      calls.relisted += 1;
    },
  } as unknown as CatalogFeed;
  return { feed, calls };
}

test("check again asks the daemon to re-check, or re-probes each executor on an older daemon", async () => {
  const link = new LinkDouble();
  const { feed, calls } = feedDouble();
  const setup = executorSetup(link, feed);
  link.connect({ minor: 15 });
  link.answer(
    "executor.recheck",
    result({ kind: "executorRecheck", started: true, probing: [], retryAfter: null }),
  );
  link.answer(
    "executor.recheck",
    result({ kind: "executorRecheck", started: true, probing: [], retryAfter: null }),
  );
  await setup.recheck(["exe-one"]);
  await setup.recheck(["exe-one", "exe-two"]);
  expect<unknown>(link.callsOf("executor.recheck")).toEqual([
    { instanceId: "exe-one" },
    { instanceId: null },
  ]);
  expect(calls.relisted).toBe(2);
  link.connect({ minor: 14 });
  await setup.recheck(["exe-one"]);
  expect(calls.reprobed).toEqual([["exe-one"]]);
  await setup.recheck([]);
  expect(link.callsOf("executor.recheck")).toHaveLength(2);
});

test("a device-code sign-in shows its address and code, and settles when authenticated", () => {
  const base = {
    flowId: "flow",
    instanceId: "exe-one",
    reason: null,
    expiresAt: 900,
  };
  const open = signInStateOf({
    ...base,
    phase: "deviceCode",
    interaction: { kind: "deviceCode", url: "https://auth.example/device", userCode: "KQ4M-7TXD" },
  } as never);
  expect(open).toMatchObject({
    phase: "open",
    url: "https://auth.example/device",
    code: "KQ4M-7TXD",
  });
  expect(signInStateOf({ ...base, phase: "authenticated", interaction: null } as never).phase).toBe(
    "done",
  );
});

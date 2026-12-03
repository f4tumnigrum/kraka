import { expect, test } from "bun:test";
import { type AccountQuota, type QuotaWindow, quotaAccounts, quotaGlance } from "./quota";
import type { Catalog, ExecutorInstance } from "./work";

function instance(id: string, patch: Partial<ExecutorInstance> = {}): ExecutorInstance {
  return {
    id,
    family: "claude-code",
    name: id,
    enabled: true,
    signedIn: "yes",
    ceiling: "auto",
    mode: "auto",
    models: [],
    capabilities: [],
    ...patch,
  } as ExecutorInstance;
}

function window(minutes: number | null, patch: Partial<QuotaWindow> = {}): QuotaWindow {
  return {
    id: String(minutes),
    label: null,
    minutes,
    remaining: 62,
    resetAt: 5000,
    stale: false,
    ...patch,
  };
}

function quota(instanceId: string, patch: Partial<AccountQuota> = {}): AccountQuota {
  return {
    instanceId,
    standing: "current",
    windows: [],
    plan: null,
    credits: null,
    observedAt: 900,
    ...patch,
  };
}

const catalog: Catalog = {
  projects: [],
  executors: [instance("a"), instance("b"), instance("c"), instance("d", { enabled: false })],
};

test("an account lists its windows shortest first, the whole one before those kept per model", () => {
  const accounts = quotaAccounts(
    catalog,
    [
      quota("a", {
        plan: "Max",
        windows: [
          window(43200, { id: "month" }),
          window(10080, { id: "fable", label: "Fable", remaining: 8 }),
          window(10080, { id: "week", remaining: 15.4 }),
          window(10080, { id: "second" }),
          window(null, { id: "spend", label: "Extra" }),
          window(300, { id: "five" }),
        ],
      }),
      quota("d", { windows: [window(300)] }),
    ],
    1000,
  );
  expect(accounts.map((account) => account.instanceId)).toEqual(["a", "b", "c"]);
  expect(accounts[0]?.plan).toBe("Max");
  expect(accounts[0]?.lines.map((line) => [line.id, line.span, line.remaining, line.tone])).toEqual(
    [
      ["five", "fiveHour", 62, "plain"],
      ["week", "weekly", 15, "low"],
      ["fable", "weekly", 8, "out"],
      ["month", "monthly", 62, "plain"],
      ["spend", "other", 62, "plain"],
    ],
  );
  expect(accounts[1]).toMatchObject({ standing: "unread", lines: [], observedAt: null });
});

test("a window past its reset or gone stale no longer claims a number", () => {
  const [first] = quotaAccounts(
    catalog,
    [
      quota("a", {
        standing: "stale",
        windows: [window(300, { remaining: 4, resetAt: 900 }), window(10080, { stale: true })],
      }),
    ],
    1000,
  );
  expect(first?.lines.map((line) => [line.remaining, line.resetAt, line.tone])).toEqual([
    [null, null, "plain"],
    [null, 5000, "plain"],
  ]);
});

test("the glance keeps the five-hour and weekly lines and the accounts worth a look", () => {
  const glance = quotaGlance(
    quotaAccounts(
      catalog,
      [
        quota("a", { windows: [window(300), window(43200)] }),
        quota("b", { standing: "failed" }),
        quota("c", { standing: "unsupported" }),
      ],
      1000,
    ),
  );
  expect(glance.map((account) => [account.instanceId, account.lines.length])).toEqual([
    ["a", 1],
    ["b", 0],
  ]);
});

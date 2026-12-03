import { expect, test } from "bun:test";
import { type UsageBucket, type UsageHistory, usageReport } from "./usage-history";
import type { Catalog, ExecutorInstance } from "./work";

const catalog: Catalog = {
  projects: [],
  executors: [
    {
      id: "claude",
      family: "claude-code",
      name: "Claude Code",
      models: [{ id: "opus", name: "Opus" }],
    } as unknown as ExecutorInstance,
    { id: "codex", family: "codex", name: "Codex", models: [] } as unknown as ExecutorInstance,
  ],
};

function bucket(patch: Partial<UsageBucket>): UsageBucket {
  return {
    start: 100,
    instanceId: "claude",
    model: "opus",
    tokens: { input: 100, cacheRead: 600, cacheWrite: 200, output: 100 },
    cost: 4,
    costByKind: { input: 1, cacheRead: 0.5, cacheWrite: 0.5, output: 1.5 },
    saved: 2,
    unpricedTokens: 0,
    ...patch,
  };
}

const history: UsageHistory = {
  grain: "day",
  starts: [100, 200, 300],
  buckets: [
    bucket({}),
    bucket({ start: 300, cost: 2, costByKind: null, saved: null }),
    bucket({
      start: 200,
      instanceId: "codex",
      model: "gpt",
      tokens: { input: 3000, cacheRead: 0, cacheWrite: 0, output: 1000 },
      cost: null,
      costByKind: null,
      saved: null,
      unpricedTokens: 4000,
    }),
    bucket({ start: 999 }),
  ],
  threads: { claude: 3, codex: 1 },
  threadCount: 4,
};

test("cost ranks what was priced and keeps what was not as unpriced", () => {
  const report = usageReport(history, catalog, "cost");
  expect([report.cost, report.tokens, report.threads]).toEqual([6, 6000, 4]);
  expect(report.unpriced).toBeCloseTo(4000 / 6000);
  expect(report.providers.map((held) => [held.name, held.cost, held.share, held.values])).toEqual([
    ["Claude Code", 6, 1, [4, 0, 2]],
    ["Codex", 0, 0, [0, 0, 0]],
  ]);
  expect(report.totals).toEqual([4, 0, 2]);
  expect(report.models.map((held) => [held.name, held.cost, held.share, held.weight])).toEqual([
    ["Opus", 6, 1, 1],
    ["gpt", null, null, 0],
  ]);
  expect(report.saved).toBe(2);
  expect(report.costKinds.map((slice) => [slice.kind, slice.value])).toEqual([
    ["input", 1],
    ["cacheRead", 0.5],
    ["cacheWrite", 0.5],
    ["output", 1.5],
    ["other", 2.5],
  ]);
});

test("tokens rank by volume and list the moments newest first", () => {
  const report = usageReport(history, catalog, "tokens");
  expect(report.providers.map((held) => [held.name, held.tokens, held.threads])).toEqual([
    ["Codex", 4000, 1],
    ["Claude Code", 2000, 3],
  ]);
  expect(report.providers[0]?.share).toBeCloseTo(4000 / 6000);
  expect(report.totals).toEqual([1000, 4000, 1000]);
  expect([report.cached, report.uncached, report.output]).toEqual([1200, 3200, 1200]);
  expect(report.tokenKinds.map((slice) => slice.kind)).toEqual([
    "input",
    "cacheRead",
    "cacheWrite",
    "output",
  ]);
  expect(report.models.map((held) => [held.name, held.weight])).toEqual([
    ["gpt", 1],
    ["Opus", 0.5],
  ]);
  expect(report.moments.map((moment) => [moment.start, moment.tokens, moment.cost])).toEqual([
    [300, 1000, 2],
    [200, 4000, 0],
    [100, 1000, 4],
  ]);
});

test("an empty window reports nothing rather than dividing by zero", () => {
  const report = usageReport({ ...history, buckets: [] }, catalog, "cost");
  expect([report.cost, report.tokens, report.unpriced, report.saved]).toEqual([0, 0, 0, null]);
  expect([report.providers, report.models, report.moments, report.costKinds]).toEqual([
    [],
    [],
    [],
    [],
  ]);
});

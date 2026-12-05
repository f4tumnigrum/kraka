import type { Language } from "@kraka/interface-core";
import type { Beat, Script } from "./scripts";

const check = [
  "export async function check(deps: Deps): Promise<Health> {",
  "  const started = performance.now();",
  "  const results: Probe[] = [];",
  "  for (const dep of deps.all()) {",
  "    results.push(await withTimeout(dep.ping(), deps.budget));",
  "  }",
  "  return {",
  "    ok: results.every((probe) => probe.ok),",
  "    ms: Math.round(performance.now() - started),",
  "    probes: results,",
  "  };",
  "}",
];

const numbered = check.map((line, index) => `${String(18 + index).padStart(6)}→${line}`).join("\n");

const grepped = [
  "src/health/check.ts-21-  for (const dep of deps.all()) {",
  "src/health/check.ts:22:    results.push(await withTimeout(dep.ping(), deps.budget));",
  "src/health/check.ts-23-  }",
  "--",
  "src/health/timeout.ts:4:export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {",
  "src/health/timeout.ts-5-  return Promise.race([work, after(ms).then(() => Promise.reject(new Timeout(ms)))]);",
  "--",
  "src/jobs/sweep.ts:41:  const rows = await withTimeout(store.expired(now), 2_000);",
  "tests/health.test.ts:17:  await expect(withTimeout(never(), 20)).rejects.toThrow(Timeout);",
].join("\n");

const failing = [
  "> harbor@2.8.0 test",
  "> vitest run health --reporter=dot",
  "",
  " RUN  v3.2.4 /repo/harbor",
  "",
  " ··x·",
  "",
  " FAIL  tests/health.test.ts > check > answers within one probe budget",
  "AssertionError: expected 1512 to be less than 600",
  " ❯ tests/health.test.ts:42:23",
  "     40|     const health = await check(slowDeps(3, 500));",
  "     41|",
  "     42|     expect(health.ms).toBeLessThan(600);",
  "       |                       ^",
  "     43|   });",
  "",
  " Test Files  1 failed (1)",
  "      Tests  1 failed | 3 passed (4)",
  "   Duration  12.41s",
].join("\n");

const passing = [
  "> harbor@2.8.0 test",
  "> vitest run health --reporter=dot",
  "",
  " ·····",
  "",
  " Test Files  1 passed (1)",
  "      Tests  5 passed (5)",
  "   Duration  1.92s",
].join("\n");

const page = `# Promise.all()

The \`Promise.all()\` static method takes an iterable of promises and returns a single promise.

- It fulfills when **all** of the input promises fulfill, with an array of the values.
- It rejects as soon as **any** input rejects, with that first reason.

\`\`\`js
const [a, b] = await Promise.all([first(), second()]);
\`\`\`

Use \`Promise.allSettled()\` when every result is needed, including the failures.`;

const budget = [
  "export interface Budget {",
  "  readonly each: number;",
  "  readonly total: number;",
  "}",
  "",
  "export const probeBudget: Budget = { each: 500, total: 800 };",
].join("\n");

const issue = JSON.stringify({
  id: "HAR-412",
  url: "https://linear.example.com/harbor/issue/HAR-412",
  state: "Triage",
  labels: ["health", "performance"],
});

export function toolsScripts(language: Language): readonly Script[] {
  const t = (zh: string, en: string): string => (language === "zh" ? zh : en);
  const report = t(
    `**结论**：还有两处顺序等待。\n\n| 位置 | 等待方式 |\n| --- | --- |\n| \`src/jobs/sweep.ts:38\` | 逐个 \`await\` |\n| \`src/admin/status.ts:12\` | 逐个 \`await\` |\n\n两处都不在请求路径上，可以放到下一次改。`,
    `**Finding**: two more places wait in sequence.\n\n| Where | How it waits |\n| --- | --- |\n| \`src/jobs/sweep.ts:38\` | one \`await\` at a time |\n| \`src/admin/status.ts:12\` | one \`await\` at a time |\n\nNeither is on the request path, so both can wait for the next change.`,
  );
  const outline = t(
    `## 后续计划\n\n1. 把 \`sweep\` 的逐个等待改成并发，上限 4\n2. 给 \`/admin/status\` 加同样的总预算\n3. 在仪表盘上加一条 p95 曲线\n\n> 这三步互不依赖，可以分开合并。`,
    `## Follow-up plan\n\n1. Make \`sweep\` wait concurrently, four at a time\n2. Give \`/admin/status\` the same total budget\n3. Add a p95 line to the dashboard\n\n> The three steps are independent and can merge separately.`,
  );
  const inside: readonly Beat[] = [
    {
      do: "tool",
      name: "grep",
      input: {
        pattern: "for \\(const .* of .*\\) \\{\\n\\s+.*await",
        path: "src",
        multiline: true,
      },
      output: "Found 2 files\nsrc/jobs/sweep.ts\nsrc/admin/status.ts",
      ms: 240,
    },
    {
      do: "tool",
      name: "read_file",
      input: { file_path: "src/jobs/sweep.ts", offset: 30, limit: 14 },
      output: [
        "export async function sweep(store: Store, now: number): Promise<number> {",
        "  let removed = 0;",
        "  for (const shard of store.shards()) {",
        "    removed += await shard.expire(now);",
        "  }",
        "  return removed;",
        "}",
      ].join("\n"),
      ms: 90,
    },
    {
      do: "tool",
      name: "shell",
      input: { command: "rg -c 'await' src/admin/status.ts" },
      output: "7",
      exit: 0,
      ms: 60,
    },
  ];
  return [
    {
      prompt: t(
        "健康检查接口为什么要一秒半才返回？先查原因。",
        "Why does the health check take a second and a half? Find the cause first.",
      ),
      beats: [
        {
          do: "think",
          text: t(
            "先找到健康检查的实现，再看它怎么等依赖。",
            "Find the health check first, then see how it waits for its dependencies.",
          ),
        },
        {
          do: "plan",
          steps: [
            [t("找到健康检查的实现", "Find the health check"), "complete"],
            [t("确认慢在哪里", "Confirm where the time goes"), "complete"],
            [t("给出修法", "Propose a fix"), "active"],
          ],
        },
        {
          do: "tool",
          name: "todo_write",
          input: {
            todos: [
              { content: t("找到健康检查的实现", "Find the health check"), status: "completed" },
              { content: t("确认慢在哪里", "Confirm where the time goes"), status: "in_progress" },
            ],
          },
          output: "ok",
          ms: 20,
        },
        {
          do: "tool",
          name: "glob",
          input: { pattern: "src/health/**/*.ts" },
          output:
            "Found 4 files\nsrc/health/check.ts\nsrc/health/timeout.ts\nsrc/health/probes/store.ts\nsrc/health/probes/queue.ts",
          ms: 80,
        },
        {
          do: "tool",
          name: "grep",
          input: {
            pattern: "withTimeout\\(",
            path: "src",
            glob: "*.ts",
            output_mode: "content",
            "-C": 1,
          },
          output: grepped,
          ms: 310,
        },
        {
          do: "tool",
          name: "read_file",
          input: { file_path: "src/health/check.ts", offset: 18, limit: 12 },
          output: numbered,
          ms: 70,
        },
        {
          do: "tool",
          name: "shell",
          input: {
            command: "pnpm test health -- --reporter=dot",
            description: t("先跑一遍现有测试", "Run the existing tests first"),
          },
          output: failing,
          errors: " ELIFECYCLE  Test failed. See above for more details.",
          status: "error",
          exit: 1,
          ms: 12_400,
        },
        {
          do: "search",
          query: "Promise.all vs sequential await latency",
          sources: [
            [
              "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/all",
              "Promise.all() - JavaScript | MDN",
            ],
            ["https://v8.dev/blog/fast-async", "Faster async functions and promises · V8"],
            [
              "https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop",
              "Don't Block the Event Loop | Node.js",
            ],
          ],
        },
        {
          do: "tool",
          name: "web_fetch",
          input: {
            url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/all",
            prompt: t(
              "有一个依赖失败时，其他的还会继续等吗？",
              "When one dependency fails, does it keep waiting for the rest?",
            ),
          },
          output: page,
          ms: 1_800,
        },
        {
          do: "tool",
          name: "grep",
          input: { pattern: "allSettled", path: "src" },
          output: "No matches found",
          ms: 120,
        },
        {
          do: "say",
          text: t(
            "原因找到了：`check()` 对三个依赖**逐个等待**，每个最多 500 毫秒，加起来就是一秒半。现有测试也证实了这一点（期望 600 毫秒内，实际 1512）。",
            "Found it: `check()` waits for its three dependencies **one at a time**, up to 500 ms each, which adds up to a second and a half. The existing test confirms it (expected under 600 ms, got 1512).",
          ),
        },
      ],
    },
    {
      prompt: t("改成并发探测，并设一个总预算。", "Probe concurrently and give it a total budget."),
      beats: [
        {
          do: "tool",
          name: "edit_file",
          input: {
            file_path: "src/health/check.ts",
            old_string:
              "  const results: Probe[] = [];\n  for (const dep of deps.all()) {\n    results.push(await withTimeout(dep.ping(), deps.budget));\n  }",
            new_string:
              "  const results = await withTimeout(\n    Promise.all(deps.all().map((dep) => withTimeout(dep.ping(), probeBudget.each))),\n    probeBudget.total,\n  );",
          },
          files: ["src/health/check.ts"],
          ms: 140,
        },
        {
          do: "tool",
          name: "write_file",
          input: { file_path: "src/health/budget.ts", content: budget },
          files: ["src/health/budget.ts"],
          ms: 90,
        },
        {
          do: "tool",
          name: "apply_patch",
          input: { path: "tests/health.test.ts" },
          files: ["tests/health.test.ts", "src/health/probes/store.ts", "docs/health.md"],
          ms: 260,
        },
        {
          do: "tool",
          name: "shell",
          input: { command: "pnpm test health -- --reporter=dot" },
          output: passing,
          exit: 0,
          ms: 2_300,
        },
        {
          do: "tool",
          name: "shell",
          input: {
            command:
              "PORT=4010 pnpm dev \\\n  --inspect \\\n  --log-level debug > /tmp/harbor-dev.log 2>&1",
            description: t("起一个本地实例来量延迟", "Start a local instance to measure latency"),
            run_in_background: true,
          },
          output: "Command running in background with ID: bash_3",
          exit: 0,
          ms: 400,
        },
        {
          do: "tool",
          name: "mcp__linear__create_issue",
          input: {
            team: "Harbor",
            title: t("健康检查改为并发探测", "Probe health dependencies concurrently"),
            labels: ["health", "performance"],
            priority: 2,
            description: t(
              "顺序等待让 /healthz 最慢要 1.5 秒。\n改成并发后上限是 800 毫秒的总预算。",
              "Waiting in sequence made /healthz take up to 1.5 s.\nConcurrent probes are capped by an 800 ms total budget.",
            ),
          },
          output: issue,
          ms: 900,
        },
        {
          do: "tool",
          name: "hey",
          input: { url: "http://localhost:4010/healthz", requests: 200, concurrency: 8 },
          output:
            "Summary:\n  Total:\t4.8120 secs\n  Slowest:\t0.5310 secs\n  Fastest:\t0.1820 secs\n  Average:\t0.1904 secs\n\nStatus code distribution:\n  [200]\t200 responses",
          ms: 5_100,
        },
        {
          do: "say",
          text: t(
            "改好了。三个依赖现在同时探测，整体不超过 800 毫秒；本地压测平均 190 毫秒，最慢 531 毫秒。已建工单 HAR-412 跟踪。",
            "Done. The three dependencies are probed together and the whole check stays under 800 ms; a local load test averages 190 ms with a 531 ms worst case. HAR-412 tracks it.",
          ),
        },
      ],
    },
    {
      prompt: t(
        "别的地方还有同样的顺序等待吗？查一下，然后给个后续计划。",
        "Is the same sequential waiting anywhere else? Check, then give me a follow-up plan.",
      ),
      beats: [
        {
          do: "tool",
          name: "delegate",
          input: {
            description: t("查找其他顺序等待", "Find other sequential waits"),
            subagent_type: "Explore",
            prompt: t(
              "在 `src/` 里找出循环内逐个 `await` 的地方。只报告位置和它是否在请求路径上，不要改代码。",
              "Find loops in `src/` that `await` one item at a time. Report only where they are and whether they sit on the request path; do not change code.",
            ),
          },
          output: report,
          nested: inside,
          ms: 21_000,
        },
        {
          do: "tool",
          name: "read_file",
          input: { file_path: "src/admin/staus.ts" },
          output: "File does not exist. Did you mean src/admin/status.ts?",
          status: "error",
          ms: 30,
        },
        {
          do: "tool",
          name: "exit_plan",
          input: { plan: outline },
          output: "ok",
          ms: 40,
        },
        {
          do: "say",
          text: t(
            "还有两处，都不在请求路径上。后续计划分三步，见上。",
            "Two more, neither on the request path. The follow-up plan has three steps, above.",
          ),
        },
      ],
    },
  ];
}

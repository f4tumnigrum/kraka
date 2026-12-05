import {
  type ExecutorPick,
  type Language,
  type PermissionMode,
  sayIn,
} from "@kraka/interface-core";
import type { Beat, Script } from "./scripts";

export interface Kin {
  readonly title: string;
  readonly instruction: string;
  readonly executor: ExecutorPick;
  readonly mode: PermissionMode;
  readonly isolated: boolean;
  readonly branch?: string;
  readonly outcome: "queued" | "working" | "waiting" | "completed" | "failed" | "cancelled";
  readonly beats: readonly Beat[];
  readonly rest?: readonly Beat[];
  readonly reason?: string;
  readonly follow?: readonly Script[];
  readonly kin?: readonly Kin[];
}

export interface Brood {
  readonly prompt?: string;
  readonly beats?: readonly Beat[];
  readonly kin: readonly Kin[];
  readonly close?: readonly Beat[];
}

export interface Cast {
  readonly opus: ExecutorPick;
  readonly sonnet: ExecutorPick;
  readonly haiku: ExecutorPick;
  readonly codex: ExecutorPick;
  readonly mini: ExecutorPick;
  readonly opencode: ExecutorPick;
  readonly gemini: ExecutorPick;
  readonly flash: ExecutorPick;
}

export const families = ["approval", "review", "release", "swarm"] as const;

export type Family = (typeof families)[number];

const fence = "```";

const authTests = `   Compiling auth v0.3.1 (/srv/example/atlas/crates/auth)
    Finished \`test\` profile [unoptimized + debuginfo] target(s) in 3.12s
     Running unittests src/lib.rs (target/debug/deps/auth-9c2d41e07b6a5f33)

running 5 tests
test compare::equal_tokens_match ... ok
test compare::different_lengths_do_not_match ... ok
test compare::takes_the_same_time_for_any_prefix ... ok
test middleware::rejects_a_missing_header ... ok
test middleware::accepts_a_valid_token ... ok

test result: ok. 5 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.31s
`;

const compareHits = `src/server/auth.rs:57:    if presented.len() != stored.len() {
src/server/auth.rs:61:    presented.as_bytes() == stored.as_bytes()
src/server/middleware.rs:112:        if header.as_bytes() == expected.as_bytes() {
`;

const compareTests = `running 3 tests
test equal_tokens_match ... ok
test rejects_any_single_byte_change ... ok
test timing_does_not_depend_on_the_prefix ... ok

test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.18s
`;

const audit = `    Fetching advisory database from \`https://github.com/RustSec/advisory-db.git\`
    Scanning Cargo.lock for vulnerabilities (214 crate dependencies)
Crate:     tokio
Version:   1.44.1
Title:     Broadcast receiver can observe a freed slot after lag
ID:        RUSTSEC-2026-0031
Severity:  7.4 (high)
Solution:  Upgrade to >=1.47.0

Crate:     time
Version:   0.3.36
Title:     Formatter overflow on malformed offsets
ID:        RUSTSEC-2026-0009
Severity:  3.1 (low)
Solution:  Upgrade to >=0.3.41

error: 2 vulnerabilities found!
`;

const broadcastHits = `src/server/fanout.rs:14:use tokio::sync::broadcast::{self, error::RecvError};
src/server/fanout.rs:58:            Err(RecvError::Lagged(skipped)) => {
src/admin/events.rs:22:    let (sender, _) = broadcast::channel(256);
`;

const checkFailure = `    Checking harbor v2.9.0-rc.1 (/srv/example/harbor)
error[E0599]: no variant named \`Lagged\` found for enum \`RecvError\`
  --> src/server/fanout.rs:58:28
   |
58 |             Err(RecvError::Lagged(skipped)) => {
   |                            ^^^^^^ variant not found in \`RecvError\`
   |
   = note: \`Lagged\` moved to \`broadcast::error::Lag\` in tokio 1.47

error: could not compile \`harbor\` (lib) due to 1 previous error
`;

const harborTests = `    Finished \`test\` profile [unoptimized + debuginfo] target(s) in 18.40s
     Running unittests src/lib.rs (target/debug/deps/harbor-4a0be1c55d21f9e7)

running 42 tests
..........................................
test result: ok. 42 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 2.07s
`;

const limiterRelease = `    Finished \`release\` profile [optimized] target(s) in 41.92s
     Running tests/limiter.rs (target/release/deps/limiter-77f3c0aa41d9b2e6)

running 4 tests
test limits_per_key ... ok
test refills_over_time ... ok
test refills_fractions ... ok
test rejects_with_retry_after ... ok

test result: ok. 4 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.09s
`;

function approval(language: Language, cast: Cast): readonly Brood[] {
  const t = sayIn(language);
  const pick = (zh: string, en: string): string => (language === "zh" ? zh : en);
  const title = t("say.sample.child_review");
  return [
    {
      kin: [
        {
          title,
          instruction: title,
          executor: cast.sonnet,
          mode: "ask",
          isolated: false,
          outcome: "waiting",
          beats: [
            {
              do: "tool",
              name: "read_file",
              input: { path: "crates/auth/src/compare.rs" },
              text: "64 lines",
              ms: 140,
            },
            {
              do: "tool",
              name: "shell",
              input: { command: "cargo test -p auth" },
              ask: t("say.sample.child_approval"),
              output: authTests,
              exit: 0,
              ms: 3400,
            },
          ],
          rest: [
            {
              do: "say",
              text: pick(
                "鉴权的 5 个测试全部通过，其中 `takes_the_same_time_for_any_prefix` 覆盖了时间差异。\n\n- `compare.rs` 已经用常数时间比较\n- `middleware.rs:112` 还在用 `==` 比较请求头，建议换成同一个函数",
                "All 5 auth tests pass, and `takes_the_same_time_for_any_prefix` covers the timing difference.\n\n- `compare.rs` already compares in constant time\n- `middleware.rs:112` still compares the header with `==`; it should call the same function",
              ),
            },
          ],
        },
      ],
    },
  ];
}

function review(language: Language, cast: Cast): readonly Brood[] {
  const t = sayIn(language);
  const pick = (zh: string, en: string): string => (language === "zh" ? zh : en);
  const reviewing = t("say.sample.child_review");
  const testing = t("say.sample.child_tests");
  return [
    {
      prompt: pick(
        "评审鉴权中间件，重点看令牌比较有没有时间侧信道，并把缺的测试补上。评审和测试分给子代理。",
        "Review the auth middleware, in particular whether the token comparison leaks timing, and add the tests that are missing. Give the review and the tests to sub-agents.",
      ),
      beats: [
        {
          do: "tool",
          name: "read_file",
          input: { path: "src/server/middleware.rs" },
          text: "187 lines",
          ms: 170,
        },
        {
          do: "say",
          text: pick(
            "评审和补测试互不依赖，我分成两个任务交出去；测试放在单独的工作树里写。",
            "The review and the tests do not depend on each other, so I am handing them out as two tasks; the tests are written in a separate worktree.",
          ),
        },
      ],
      kin: [
        {
          title: reviewing,
          instruction: pick(
            `${reviewing}。读 \`src/server/auth.rs\` 和 \`src/server/middleware.rs\`，找出遇到第一个不同字节就提前返回的比较。逐处报告行号，并说明调用方能否观察到差别；不要改代码。`,
            `${reviewing}. Read \`src/server/auth.rs\` and \`src/server/middleware.rs\` and look for comparisons that return on the first byte that differs. Report each place with its line and say whether a caller can observe the difference; do not change code.`,
          ),
          executor: cast.codex,
          mode: "ask",
          isolated: false,
          outcome: "working",
          beats: [
            {
              do: "tool",
              name: "read_file",
              input: { path: "src/server/auth.rs" },
              text: "212 lines",
              ms: 160,
            },
            {
              do: "tool",
              name: "grep",
              input: { pattern: "as_bytes\\(\\) ==|len\\(\\) !=", path: "src/server" },
              output: compareHits,
              ms: 220,
            },
          ],
          rest: [
            {
              do: "tool",
              name: "read_file",
              input: { path: "src/server/middleware.rs" },
              text: "187 lines",
              ms: 180,
            },
            {
              do: "think",
              text: pick(
                "长度检查会泄露令牌长度，但长度本来就是公开的。真正的问题是 `==`：它在第一个不同的字节处返回。",
                "The length check leaks the token length, but the length is public anyway. The real problem is `==`: it returns at the first byte that differs.",
              ),
            },
            {
              do: "say",
              text: pick(
                `找到两处会提前返回的比较，调用方都能观察到：\n\n1. \`src/server/auth.rs:61\`：令牌比较，每个请求都会走到\n2. \`src/server/middleware.rs:112\`：请求头比较，只在旧版客户端的路径上\n\n${fence}rust\npresented.as_bytes() == stored.as_bytes()\n${fence}\n\n两处都应该换成常数时间的比较。我没有改任何文件。`,
                `Two comparisons return early, and a caller can observe both:\n\n1. \`src/server/auth.rs:61\`: the token comparison, reached on every request\n2. \`src/server/middleware.rs:112\`: the header comparison, only on the legacy client path\n\n${fence}rust\npresented.as_bytes() == stored.as_bytes()\n${fence}\n\nBoth should become constant-time comparisons. I did not change any file.`,
              ),
            },
          ],
        },
        {
          title: testing,
          instruction: pick(
            `${testing}。在 \`tests/auth_compare.rs\` 里覆盖相等、任意一个字节不同、以及耗时不随公共前缀变化这三种情况。写完后运行这一个测试文件并报告结果。`,
            `${testing}. In \`tests/auth_compare.rs\`, cover equal tokens, a change in any single byte, and timing that does not depend on the shared prefix. Run that one test file when you are done and report the result.`,
          ),
          executor: cast.haiku,
          mode: "edits",
          isolated: true,
          branch: "kraka/agent-token-tests",
          outcome: "queued",
          beats: [],
          rest: [
            {
              do: "tool",
              name: "read_file",
              input: { path: "src/server/auth.rs" },
              text: "212 lines",
              ms: 150,
            },
            {
              do: "tool",
              name: "write_file",
              input: {
                path: "tests/auth_compare.rs",
                content:
                  'use harbor::auth::same_token;\n\n#[test]\nfn equal_tokens_match() {\n    assert!(same_token("s3cret-token", "s3cret-token"));\n}\n\n#[test]\nfn rejects_any_single_byte_change() {\n    for at in 0..12 {\n        let mut other = b"s3cret-token".to_vec();\n        other[at] ^= 1;\n        assert!(!same_token("s3cret-token", std::str::from_utf8(&other).unwrap()));\n    }\n}',
              },
              files: ["tests/auth_compare.rs"],
              ms: 260,
            },
            {
              do: "tool",
              name: "shell",
              input: { command: "cargo test --test auth_compare" },
              output: compareTests,
              exit: 0,
              ms: 2400,
            },
            {
              do: "say",
              text: pick(
                "在 `tests/auth_compare.rs` 里加了 3 个测试，全部通过。耗时那一条比较的是中位数，所以在繁忙的机器上也稳定。",
                "Added 3 tests in `tests/auth_compare.rs`; all pass. The timing test compares medians, so it stays stable on a busy machine.",
              ),
            },
          ],
        },
      ],
      close: [
        {
          do: "say",
          text: pick(
            "交出去的任务都回来了，结果在上面的消息里。下一步是把两处比较换成常数时间的实现，再把新测试并进来。",
            "The delegated tasks are back; their results are in the messages above. The next step is to switch both comparisons to a constant-time one and merge the new tests.",
          ),
        },
      ],
    },
  ];
}

function release(language: Language, cast: Cast): readonly Brood[] {
  const pick = (zh: string, en: string): string => (language === "zh" ? zh : en);
  const brief = (title: string, zh: string, en: string): string =>
    pick(`${title}。${zh}`, `${title}. ${en}`);
  const auditing = pick("审计依赖的安全公告", "Audit the dependency advisories");
  const changelog = pick(
    "对照已合并的 PR 检查 changelog",
    "Check the changelog against merged pull requests",
  );
  const bench = pick("压测限流器在 10 倍突发下的表现", "Benchmark the limiter under a 10× burst");
  const bump = pick("把 tokio 升到 1.47 并修掉连带问题", "Bump tokio to 1.47 and fix the fallout");
  const suite = pick("在发布分支上跑限流器测试", "Run the limiter suite on the release branch");
  const docs = pick("更新限流文档", "Update the rate-limit docs");
  const notes = pick("给运维写迁移说明", "Write migration notes for operators");
  const example = pick("起草 2.9 的示例配置", "Draft the example configuration for 2.9");
  return [
    {
      prompt: pick(
        "周四要发 2.9。发布前把网关从头到尾检查一遍：依赖的安全公告、changelog 有没有覆盖 2.8 之后合并的所有改动、限流器在突发流量下的表现。分给子代理去做。",
        "We cut 2.9 on Thursday. Before that, check the gateway end to end: dependency advisories, whether the changelog covers everything merged since 2.8, and how the limiter holds up under a burst. Split it across sub-agents.",
      ),
      beats: [
        {
          do: "think",
          text: pick(
            "三项检查互不依赖，谁也不需要别人的输出，可以同时进行。",
            "The three checks are independent and none needs another's output, so they can run side by side.",
          ),
        },
        {
          do: "tool",
          name: "read_file",
          input: { path: "Cargo.toml" },
          text: "58 lines",
          ms: 120,
        },
        {
          do: "say",
          text: pick(
            "我把它拆成三个任务分出去，等结果回来再汇总。",
            "I am handing this out as three tasks and will put together what comes back.",
          ),
        },
      ],
      kin: [
        {
          title: auditing,
          instruction: brief(
            auditing,
            "对锁文件运行 `cargo audit`，再看 `Cargo.toml` 里有没有被钉住的版本。用表格列出受影响的 crate、严重程度和修复版本，然后列出你会先升级哪些。不要修改任何文件。",
            "Run `cargo audit` against the lockfile and read `Cargo.toml` for anything pinned. Report a table of the affected crates with severity and the fixed version, then list what you would upgrade first. Do not edit any file.",
          ),
          executor: cast.codex,
          mode: "ask",
          isolated: false,
          outcome: "completed",
          beats: [
            {
              do: "tool",
              name: "shell",
              input: { command: "cargo audit" },
              output: audit,
              status: "error",
              exit: 1,
              ms: 6200,
            },
            {
              do: "tool",
              name: "read_file",
              input: { path: "Cargo.toml" },
              text: "58 lines",
              ms: 130,
            },
            {
              do: "tool",
              name: "grep",
              input: { pattern: '^name = "(tokio|time)"', path: "Cargo.lock" },
              output: 'Cargo.lock:1841:name = "time"\nCargo.lock:1902:name = "tokio"',
              ms: 180,
            },
            {
              do: "say",
              text: pick(
                `**两条公告，其中一条要在发布前处理。**\n\n| Crate | 版本 | 公告 | 严重程度 | 修复版本 |\n| --- | --- | --- | --- | --- |\n| \`tokio\` | 1.44.1 | RUSTSEC-2026-0031 | 高 | 1.47.0 |\n| \`time\` | 0.3.36 | RUSTSEC-2026-0009 | 低 | 0.3.41 |\n\n我会按这个顺序处理：\n\n1. 把 \`tokio\` 升到 1.47：广播通道的问题能从网关的扇出路径触发\n2. \`time\` 留到下个周期：只影响格式化路径，我们没有调用它\n\n${fence}toml\ntokio = { version = "1.47", features = ["rt", "time", "sync"] }\n${fence}\n\n没有修改任何文件。`,
                `**Two advisories, one to act on before the release.**\n\n| Crate | Version | Advisory | Severity | Fixed in |\n| --- | --- | --- | --- | --- |\n| \`tokio\` | 1.44.1 | RUSTSEC-2026-0031 | high | 1.47.0 |\n| \`time\` | 0.3.36 | RUSTSEC-2026-0009 | low | 0.3.41 |\n\nWhat I would do, in this order:\n\n1. Bump \`tokio\` to 1.47: the broadcast channel bug is reachable from the gateway's fan-out\n2. Leave \`time\` for the next cycle: only the formatter path is affected and we never call it\n\n${fence}toml\ntokio = { version = "1.47", features = ["rt", "time", "sync"] }\n${fence}\n\nNo file was edited.`,
              ),
            },
          ],
          follow: [
            {
              prompt: pick(
                "tokio 那条公告在我们的代码里真的能触发吗？",
                "Is the tokio advisory actually reachable from our code?",
              ),
              beats: [
                {
                  do: "tool",
                  name: "grep",
                  input: { pattern: "broadcast::", path: "src" },
                  output: broadcastHits,
                  ms: 210,
                },
                {
                  do: "say",
                  text: pick(
                    "能。`src/server/fanout.rs:58` 在接收方落后时继续读同一个接收端，这正是公告描述的路径。`src/admin/events.rs` 只发送不接收，不受影响。",
                    "Yes. `src/server/fanout.rs:58` keeps reading from the same receiver after it lags, which is the path the advisory describes. `src/admin/events.rs` only sends and is not affected.",
                  ),
                },
              ],
            },
          ],
        },
        {
          title: changelog,
          instruction: brief(
            changelog,
            "列出 `v2.8.0` 标签之后合并的每一个 PR，标出 changelog 里没有提到的。",
            "List every pull request merged since the `v2.8.0` tag and flag the ones the changelog does not mention.",
          ),
          executor: cast.flash,
          mode: "ask",
          isolated: false,
          outcome: "failed",
          reason: pick(
            "Gemini CLI 停止响应：120 秒内没有任何输出。",
            "Gemini CLI stopped responding: no output for 120 seconds.",
          ),
          beats: [
            {
              do: "tool",
              name: "read_file",
              input: { path: "CHANGELOG.md" },
              text: "143 lines",
              ms: 150,
            },
            {
              do: "tool",
              name: "shell",
              input: {
                command:
                  'gh pr list --state merged --search "merged:>2026-10-02" --json number,title',
              },
              output:
                "error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com\n",
              status: "error",
              exit: 1,
              ms: 30_000,
            },
          ],
        },
        {
          title: bench,
          instruction: brief(
            bench,
            "用 release 模式构建，再用 `hey` 以配置速率的十倍压 `/v1/route` 六十秒。报告 p50、p95 和 429 的占比。",
            "Build in release mode, then drive `/v1/route` with `hey` at ten times the configured rate for sixty seconds. Report p50, p95 and the share of 429 responses.",
          ),
          executor: cast.opencode,
          mode: "edits",
          isolated: true,
          branch: "kraka/agent-burst-bench",
          outcome: "cancelled",
          beats: [
            {
              do: "tool",
              name: "shell",
              input: { command: "cargo build --release" },
              output: "    Finished `release` profile [optimized] target(s) in 1m 12s\n",
              exit: 0,
              ms: 72_000,
            },
            {
              do: "say",
              text: pick(
                "构建好了，现在开始六十秒的压测。",
                "The build is ready; starting the sixty-second run now.",
              ),
            },
            {
              do: "tool",
              name: "shell",
              input: { command: "hey -z 60s -q 200 -c 10 http://localhost:4010/v1/route" },
              ms: 9_000,
            },
          ],
        },
      ],
      close: [
        {
          do: "say",
          text: pick(
            "三项里有一项拿到了可用的结果：\n\n- **安全公告**：`tokio` 要在发布前升到 1.47，`time` 可以等\n- **changelog**：检查在列出 PR 之前就失败了，这一项还没有结论\n- **突发压测**：我取消了它，六十秒的压测会打到共用的预发环境，而夜间任务正在用\n\n告诉我接下来怎么做，我再按同样的方式拆分。",
            "One of the three came back with something usable:\n\n- **Advisories**: `tokio` needs the bump to 1.47 before we ship; `time` can wait\n- **Changelog**: the check failed before it listed anything, so this one is still open\n- **Burst benchmark**: I cancelled it, because the sixty-second run would have hit the shared staging limiter while the nightly job was using it\n\nTell me how to proceed and I will split the follow-up the same way.",
          ),
        },
      ],
    },
    {
      prompt: pick(
        "那就升级 tokio。另外在发布分支上跑一遍限流器的测试，把限流文档更新一下，再给运维写一份迁移说明。",
        "Go ahead with the tokio bump. Also run the limiter suite on the release branch, bring the rate-limit docs up to date, and write migration notes for operators.",
      ),
      beats: [
        {
          do: "say",
          text: pick(
            "这次是四个任务。升级放在它自己的工作树里做，其他几个就能在不变的代码上工作。",
            "Four tasks this time. The bump gets its own worktree so the others work against a tree that does not move.",
          ),
        },
      ],
      kin: [
        {
          title: bump,
          instruction: brief(
            bump,
            "在你自己的工作树里做。更新 `Cargo.toml`，运行 `cargo check`，修掉新版本带来的编译错误：广播通道的落后错误换了类型。最后跑 `cargo test`，报告你改了哪些地方。",
            "Work in your own worktree. Update `Cargo.toml`, run `cargo check`, and fix whatever the new version breaks: the broadcast channel changed the type of its lag error. Finish with `cargo test` and report what you had to touch.",
          ),
          executor: cast.sonnet,
          mode: "open",
          isolated: true,
          branch: "kraka/agent-tokio-bump",
          outcome: "working",
          beats: [
            {
              do: "tool",
              name: "read_file",
              input: { path: "Cargo.toml" },
              text: "58 lines",
              ms: 120,
            },
            {
              do: "tool",
              name: "edit_file",
              input: {
                path: "Cargo.toml",
                old_string: 'tokio = { version = "1.44", features = ["rt", "time"] }',
                new_string: 'tokio = { version = "1.47", features = ["rt", "time", "sync"] }',
              },
              files: ["Cargo.toml"],
              ms: 220,
            },
          ],
          rest: [
            {
              do: "tool",
              name: "shell",
              input: { command: "cargo check" },
              output: checkFailure,
              status: "error",
              exit: 101,
              ms: 2600,
            },
            {
              do: "think",
              text: pick(
                "只有一处用到了旧的变体。新类型带的还是跳过的条数，所以处理逻辑不用变。",
                "Only one place uses the old variant. The new type still carries the number of skipped items, so the handling does not change.",
              ),
            },
            {
              do: "tool",
              name: "edit_file",
              input: {
                path: "src/server/fanout.rs",
                old_string: "Err(RecvError::Lagged(skipped)) => {",
                new_string: "Err(RecvError::Lag(Lag { skipped, .. })) => {",
              },
              files: ["src/server/fanout.rs"],
              ms: 240,
            },
            {
              do: "tool",
              name: "shell",
              input: { command: "cargo test" },
              output: harborTests,
              exit: 0,
              ms: 2400,
            },
            {
              do: "say",
              text: pick(
                "`tokio` 已经升到 1.47，42 个测试全部通过。\n\n- `Cargo.toml`：版本号，并打开 `sync` 特性\n- `src/server/fanout.rs:58`：落后错误改用新的 `Lag` 类型\n\n改动都在分支 `kraka/agent-tokio-bump` 上，还没有合并。",
                "`tokio` is on 1.47 and all 42 tests pass.\n\n- `Cargo.toml`: the version, plus the `sync` feature\n- `src/server/fanout.rs:58`: the lag error now uses the new `Lag` type\n\nThe changes are on the branch `kraka/agent-tokio-bump` and are not merged yet.",
              ),
            },
          ],
        },
        {
          title: suite,
          instruction: brief(
            suite,
            "用 release 配置运行；如果有失败，报告失败的测试和断言。",
            "Use the release profile and, if anything fails, report the test and the assertion that failed.",
          ),
          executor: cast.mini,
          mode: "ask",
          isolated: false,
          outcome: "waiting",
          beats: [
            {
              do: "tool",
              name: "read_file",
              input: { path: "tests/limiter.rs" },
              text: "88 lines",
              ms: 140,
            },
            {
              do: "tool",
              name: "shell",
              input: { command: "cargo test --release --test limiter" },
              ask: pick("以 release 模式运行限流器测试", "Run the limiter tests in release mode"),
              output: limiterRelease,
              exit: 0,
              ms: 4200,
            },
          ],
          rest: [
            {
              do: "say",
              text: pick(
                "限流器的 4 个测试在 release 模式下全部通过，没有只在优化后才出现的失败。",
                "All 4 limiter tests pass in release mode; nothing fails only when optimized.",
              ),
            },
          ],
        },
        {
          title: docs,
          instruction: brief(
            docs,
            "`docs/rate-limiting.md` 还在描述按整秒补充令牌。按小数补充重写这一节，并把新的 `burst` 设置加进配置表。",
            "`docs/rate-limiting.md` still describes whole-second refills. Rewrite that section for fractional credit and add the new `burst` setting to the configuration table.",
          ),
          executor: cast.gemini,
          mode: "edits",
          isolated: false,
          outcome: "queued",
          beats: [],
          rest: [
            {
              do: "tool",
              name: "read_file",
              input: { path: "docs/rate-limiting.md" },
              text: "96 lines",
              ms: 160,
            },
            {
              do: "tool",
              name: "edit_file",
              input: {
                path: "docs/rate-limiting.md",
                old_string: "Tokens are added once per whole second.",
                new_string:
                  "Tokens are credited continuously: half a second earns half the rate.\nThe bucket never holds more than `burst` tokens.",
              },
              files: ["docs/rate-limiting.md"],
              ms: 260,
            },
            {
              do: "say",
              text: pick(
                "`docs/rate-limiting.md` 已更新：补充一节改成按小数计，配置表里加了 `burst`。",
                "`docs/rate-limiting.md` is updated: the refill section describes fractional credit and the configuration table lists `burst`.",
              ),
            },
          ],
        },
        {
          title: notes,
          instruction: brief(
            notes,
            "写清楚 2.8 到 2.9 之间变了哪些设置，以及运维在升级前必须做什么。示例配置交给便宜一些的模型去起草，再把它的结果并进说明里。",
            "Cover the settings that changed between 2.8 and 2.9 and what an operator must do before upgrading. Hand the example configuration to a cheaper model and fold what it returns into the notes.",
          ),
          executor: cast.opencode,
          mode: "edits",
          isolated: false,
          outcome: "working",
          beats: [
            {
              do: "tool",
              name: "read_file",
              input: { path: "docs/operations.md" },
              text: "231 lines",
              ms: 170,
            },
            {
              do: "say",
              text: pick(
                "正文我来写，示例配置单独交出去起草。",
                "I will write the notes myself and have the example configuration drafted separately.",
              ),
            },
          ],
          kin: [
            {
              title: example,
              instruction: brief(
                example,
                "给出带新 `burst` 键的限流配置块，每个变更过的设置加一行注释。",
                "Show the limiter block with the new `burst` key and a one-line comment on each setting that changed.",
              ),
              executor: cast.haiku,
              mode: "ask",
              isolated: false,
              outcome: "waiting",
              beats: [
                {
                  do: "tool",
                  name: "read_file",
                  input: { path: "config/gateway.example.toml" },
                  text: "47 lines",
                  ms: 130,
                },
                {
                  do: "ask",
                  questions: [
                    {
                      id: "burst",
                      header: pick("突发上限", "Burst"),
                      text: pick(
                        "旧配置里没有 `burst`。示例里应该把它设成多少？",
                        "The old configuration has no `burst` key. What should the example set it to?",
                      ),
                      options: [
                        {
                          id: "double",
                          label: pick("速率的两倍", "Twice the rate"),
                          description: pick("和内置默认值一致", "Matches the built-in default"),
                        },
                        {
                          id: "same",
                          label: pick("和速率相同", "Same as the rate"),
                          description: pick(
                            "不留突发余量，等同 2.8 的行为",
                            "No burst allowance, which is how 2.8 behaves",
                          ),
                        },
                      ],
                    },
                  ],
                },
              ],
              rest: [
                {
                  do: "say",
                  text: pick(
                    "示例配置已按你选的突发上限起草：\n\n- `limiter.burst` 是 2.9 新增的，注释里说明了默认值\n- `limiter.refill` 现在接受小数秒\n- `pool.idle_timeout` 由 `pool.timeout` 改名而来\n\n文件里其他内容没有变。",
                    "The example configuration is drafted with the burst value you chose:\n\n- `limiter.burst` is new in 2.9 and its comment explains the default\n- `limiter.refill` now accepts fractions of a second\n- `pool.idle_timeout` was renamed from `pool.timeout`\n\nNothing else in the file changed.",
                  ),
                },
              ],
            },
          ],
          rest: [
            {
              do: "tool",
              name: "write_file",
              input: {
                path: "docs/migrating-to-2.9.md",
                content:
                  "# Migrating to 2.9\n\n1. Rename `pool.timeout` to `pool.idle_timeout`.\n2. Decide on `limiter.burst`; leaving it out keeps the built-in default.\n3. Restart one instance and watch the 429 rate before rolling the rest.",
              },
              files: ["docs/migrating-to-2.9.md"],
              ms: 280,
            },
            {
              do: "say",
              text: pick(
                "迁移说明写在 `docs/migrating-to-2.9.md`，一共三步，示例配置已经并进去了。升级前唯一必须做的是把 `pool.timeout` 改名。",
                "The migration notes are in `docs/migrating-to-2.9.md`: three steps, with the example configuration folded in. The only thing an operator must do before upgrading is rename `pool.timeout`.",
              ),
            },
          ],
        },
      ],
      close: [
        {
          do: "say",
          text: pick(
            "交出去的任务都有了结果，每个任务一条消息，都在上面。还需要你决定的只有一件事：`tokio` 的升级是跟着 2.9 发，还是发布之后再合。",
            "Every task that was handed out has reported back; the results are above, one message per task. One decision is still yours: whether the `tokio` bump ships in 2.9 or merges right after.",
          ),
        },
      ],
    },
  ];
}

const areas = [
  "auth",
  "billing",
  "cache",
  "config",
  "gateway",
  "jobs",
  "limits",
  "metrics",
  "queue",
  "routes",
  "search",
  "session",
  "storage",
  "sync",
  "telemetry",
  "webhooks",
] as const;
const parts = ["handlers", "model", "store", "errors"] as const;

function swarm(language: Language, cast: Cast): readonly Brood[] {
  const pick = (zh: string, en: string): string => (language === "zh" ? zh : en);
  const crew = [cast.haiku, cast.mini, cast.flash, cast.sonnet];
  const files = areas.flatMap((area) => parts.map((part) => `src/${area}/${part}.rs`));
  const outcomeOf = (index: number): Kin["outcome"] =>
    index < 28
      ? "completed"
      : index < 31
        ? "failed"
        : index < 33
          ? "cancelled"
          : index < 41
            ? "working"
            : index < 44
              ? "waiting"
              : "queued";
  const kin = files.map((file, index): Kin => {
    const outcome = outcomeOf(index);
    const title = pick(`迁移 ${file}`, `Migrate ${file}`);
    const count = 2 + (index % 7);
    const check: Beat = {
      do: "tool",
      name: "shell",
      input: { command: `cargo check -p harbor --lib --message-format short` },
      output: "    Finished `dev` profile [unoptimized + debuginfo] target(s) in 6.12s",
      exit: 0,
      ms: 900 + (index % 5) * 400,
    };
    const read: Beat = {
      do: "tool",
      name: "read_file",
      input: { path: file },
      text: `${String(80 + index * 3)} lines`,
      ms: 140,
    };
    const done: Beat = {
      do: "say",
      text: pick(
        `\`${file}\` 已迁移：${String(count)} 处 \`anyhow!\` 换成了 \`HarborError\`，\`cargo check\` 通过。`,
        `\`${file}\` is migrated: ${String(count)} \`anyhow!\` sites now return \`HarborError\`, and \`cargo check\` passes.`,
      ),
    };
    return {
      title,
      instruction: pick(
        `${title}。把这个文件里的 \`anyhow::Error\` 换成 \`HarborError\`，保持公开签名不变；改完运行 \`cargo check\`。`,
        `${title}. Replace \`anyhow::Error\` in this file with \`HarborError\` and keep the public signatures; run \`cargo check\` when done.`,
      ),
      executor: crew[index % crew.length] ?? cast.haiku,
      mode: outcome === "waiting" ? "ask" : "edits",
      isolated: false,
      outcome,
      ...(outcome === "failed"
        ? {
            reason: pick(
              `\`${file}\` 里有 ${String(count)} 处错误跨越了公开接口，无法在不改签名的前提下迁移。`,
              `${String(count)} errors in \`${file}\` cross the public interface and cannot be migrated without changing signatures.`,
            ),
          }
        : {}),
      beats:
        outcome === "completed"
          ? [read, check, done]
          : outcome === "working" || outcome === "cancelled"
            ? [read]
            : outcome === "waiting"
              ? [
                  read,
                  {
                    ...check,
                    ask: pick(`检查 ${file} 的改动`, `Check the change to ${file}`),
                  },
                ]
              : [],
      ...(outcome === "working" ? { rest: [check, done] } : {}),
      ...(outcome === "waiting" ? { rest: [done] } : {}),
    };
  });
  return [
    {
      prompt: pick(
        "把 src/ 下的 64 个模块都迁到新的 HarborError，每个文件交给一个子代理，互不依赖的并行做。",
        "Migrate all 64 modules under src/ to the new HarborError. Give each file to its own sub-agent and run the independent ones in parallel.",
      ),
      beats: [
        {
          do: "say",
          text: pick(
            "一共 64 个文件，每个文件一个子代理。我按目录分批放行，同时最多跑八个。",
            "There are 64 files, one sub-agent each. I release them directory by directory, eight at a time.",
          ),
        },
      ],
      kin,
    },
  ];
}

export function familyOf(family: Family, language: Language, cast: Cast): readonly Brood[] {
  switch (family) {
    case "approval":
      return approval(language, cast);
    case "review":
      return review(language, cast);
    case "release":
      return release(language, cast);
    case "swarm":
      return swarm(language, cast);
  }
}

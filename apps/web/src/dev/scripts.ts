import { type Language, sayIn } from "@kraka/interface-core";

export interface AskItem {
  readonly id: string;
  readonly header?: string;
  readonly text: string;
  readonly options?: readonly {
    readonly id: string;
    readonly label: string;
    readonly description?: string;
  }[];
  readonly multi?: boolean;
  readonly free_text?: boolean;
}

export type Beat =
  | { readonly do: "think"; readonly text: string }
  | { readonly do: "say"; readonly text: string }
  | {
      readonly do: "plan";
      readonly steps: readonly (readonly [
        text: string,
        state: "pending" | "active" | "complete",
      ])[];
    }
  | {
      readonly do: "tool";
      readonly name: string;
      readonly input: Readonly<Record<string, unknown>>;
      readonly display?: { readonly command?: string };
      readonly output?: string;
      readonly errors?: string;
      readonly text?: string;
      readonly files?: readonly string[];
      readonly status?: "ok" | "error";
      readonly exit?: number;
      readonly ms?: number;
      readonly ask?: string;
      readonly nested?: readonly Beat[];
    }
  | {
      readonly do: "search";
      readonly query: string;
      readonly sources: readonly (readonly [url: string, title: string])[];
    }
  | { readonly do: "ask"; readonly questions: readonly AskItem[] };

export interface Script {
  readonly prompt: string;
  readonly beats: readonly Beat[];
}

const reconnect = `\`\`\`rust
impl Connection {
    /// Reconnects after the machine wakes, without replaying acknowledged commands.
    pub async fn resume(&mut self, cursor: Cursor) -> Result<(), ConnectError> {
        let mut backoff = Backoff::new(Duration::from_millis(250), Duration::from_secs(30));
        loop {
            match self.dial().await {
                Ok(stream) => {
                    self.stream = Some(stream);
                    return self.subscribe(cursor).await;
                }
                Err(error) if error.is_transient() => {
                    tokio::time::sleep(backoff.next()).await;
                }
                Err(error) => return Err(error),
            }
        }
    }
}
\`\`\``;

const testOutput = `   Compiling atlas-client v0.4.2 (/srv/example/atlas)
    Finished \`test\` profile [unoptimized + debuginfo] target(s) in 4.81s
     Running tests/reconnect.rs (target/debug/deps/reconnect-5b1f0c2e9a7d4e10)

running 6 tests
test resumes_from_the_cursor ... ok
test backs_off_between_attempts ... ok
test gives_up_on_a_revoked_device ... ok
test keeps_inflight_commands ... ok
test does_not_replay_acknowledged_commands ... ok
test wakes_after_sleep ... ok

test result: ok. 6 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.42s
`;

const failingOutput = `running 3 tests
test limits_per_key ... ok
test refills_over_time ... FAILED
test rejects_with_retry_after ... ok

failures:

---- refills_over_time stdout ----
thread 'refills_over_time' panicked at tests/limiter.rs:48:5:
assertion \`left == right\` failed
  left: 9
 right: 10

test result: FAILED. 2 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out
error: test failed, to rerun pass \`--test limiter\`
`;

const limiter = `\`\`\`diff
@@ -41,9 +41,12 @@ impl Bucket {
     fn refill(&mut self, now: Instant) {
-        let elapsed = now - self.last;
-        self.tokens += elapsed.as_secs() as u32 * self.rate;
+        let elapsed = now.saturating_duration_since(self.last);
+        let earned = elapsed.as_secs_f64() * f64::from(self.rate);
+        self.tokens = (self.tokens + earned).min(f64::from(self.burst));
         self.last = now;
     }
\`\`\``;

const settings = `\`\`\`ts
export function migrate(stored: unknown): Settings {
  const version = versionOf(stored);
  if (version > current) {
    throw new NewerFormat(version);
  }
  return steps.slice(version).reduce((value, step) => step(value), stored) as Settings;
}
\`\`\``;

const signalRule = `\`\`\`ts
export function signalOf(state: RowState | null): Signal | null {
  switch (state) {
    case null:
      return null;
    case "running":
    case "stopping":
    case "waiting_agents":
      return "busy";
    case "approval":
    case "question":
    case "done":
    case "interrupted":
    case "held":
    case "unbound":
      return "asks";
    case "failed":
      return "error";
  }
}
\`\`\``;

const signalOrder = `\`\`\`ts
const order: readonly Signal[] = ["error", "asks", "busy"];

export function pressing(signals: readonly (Signal | null)[]): Signal | null {
  return order.find((signal) => signals.includes(signal)) ?? null;
}
\`\`\``;

const signalTest = `\`\`\`ts
test("a folded group takes the ink of the most pressing conversation in it", () => {
  const signals = (states: readonly (RowState | null)[]) => pressing(states.map(signalOf));
  expect(signals(["running", "approval", "failed", null])).toBe("error");
  expect(signals(["running", "approval", null])).toBe("asks");
  expect(signals(["running", null])).toBe("busy");
  expect(signals([null, null])).toBeNull();
});
\`\`\``;

const titleExample = `\`\`\`tsx
export const signalInk: Readonly<Record<Signal, string>> = {
  error: "font-medium text-destructive",
  asks: "font-semibold text-sidebar-foreground",
  busy: "sidebar-busy-title font-medium",
};

function Title({ entry }: { readonly entry: Entry }) {
  const signal = signalOf(entry.state);
  return <span className={signal === null ? restingInk : signalInk[signal]}>{entry.title}</span>;
}
\`\`\``;

const testCommand = `\`\`\`sh
pnpm exec vitest run ui/test/listing.test.ts
\`\`\``;

export function scriptsFor(language: Language): readonly Script[] {
  const t = sayIn(language);
  return [
    {
      prompt: t("say.sample.script_reconnect_prompt"),
      beats: [
        {
          do: "think",
          text: t("say.sample.script_reconnect_reason"),
        },
        {
          do: "say",
          text: t("say.sample.script_reconnect_intro"),
        },
        {
          do: "plan",
          steps: [
            [t("say.sample.plan_read"), "complete"],
            [t("say.sample.plan_change"), "complete"],
            [t("say.sample.plan_verify"), "complete"],
          ],
        },
        {
          do: "tool",
          name: "read_file",
          input: { path: "src/client/reconnect.rs" },
          text: "218 lines",
          ms: 180,
        },
        {
          do: "tool",
          name: "read_file",
          input: { path: "src/client/connection.rs" },
          text: "402 lines",
          ms: 160,
        },
        {
          do: "tool",
          name: "read_file",
          input: { path: "tests/reconnect.rs" },
          text: "96 lines",
          ms: 150,
        },
        {
          do: "tool",
          name: "edit_file",
          input: {
            path: "src/client/reconnect.rs",
            old_string: "let elapsed = now - self.last;",
            new_string: "…",
          },
          files: ["src/client/reconnect.rs"],
          ms: 240,
        },
        {
          do: "tool",
          name: "shell",
          input: { command: "cargo test --test reconnect" },
          output: testOutput,
          exit: 0,
          ms: 2600,
        },
        {
          do: "say",
          text: t("say.sample.script_reconnect_result", { reconnect }),
        },
      ],
    },
    {
      prompt: t("say.sample.script_migration_prompt"),
      beats: [
        {
          do: "tool",
          name: "code",
          input: {
            source:
              "const files = await glob('src/settings/**/*.ts');\nfor (const file of files) {\n  print(file, (await read(file)).length);\n}",
          },
          text: "src/settings/store.ts 4812\nsrc/settings/schema.ts 2290\nsrc/settings/migrate.ts 731",
          ms: 900,
          nested: [
            {
              do: "tool",
              name: "read_file",
              input: { path: "src/settings/store.ts" },
              text: "164 lines",
              ms: 120,
            },
            {
              do: "tool",
              name: "read_file",
              input: { path: "src/settings/schema.ts" },
              text: "88 lines",
              ms: 110,
            },
            {
              do: "tool",
              name: "read_file",
              input: { path: "src/settings/migrate.ts" },
              text: "31 lines",
              ms: 100,
            },
          ],
        },
        {
          do: "tool",
          name: "edit_file",
          input: { path: "src/settings/migrate.ts" },
          files: ["src/settings/migrate.ts"],
          ms: 260,
        },
        {
          do: "tool",
          name: "shell",
          input: { command: "pnpm test settings" },
          output:
            " ✓ settings/migrate.test.ts (9 tests) 14ms\n ✓ settings/store.test.ts (21 tests) 38ms\n\n Test Files  2 passed (2)\n      Tests  30 passed (30)\n",
          exit: 0,
          ms: 1800,
        },
        {
          do: "say",
          text: t("say.sample.script_migration_result", { settings }),
        },
      ],
    },
    {
      prompt: t("say.sample.script_limiter_prompt"),
      beats: [
        {
          do: "search",
          query: "token bucket refill fractional tokens",
          sources: [
            ["https://example.com/blog/token-bucket", "Token buckets, precisely"],
            ["https://example.com/docs/rate-limiting", "Rate limiting: refill and burst"],
          ],
        },
        {
          do: "tool",
          name: "read_file",
          input: { path: "src/server/limiter.rs" },
          text: "132 lines",
          ms: 140,
        },
        {
          do: "tool",
          name: "shell",
          input: { command: "cargo test --test limiter" },
          output: failingOutput,
          status: "error",
          exit: 101,
          ms: 2200,
        },
        {
          do: "think",
          text: t("say.sample.script_limiter_reason"),
        },
        {
          do: "tool",
          name: "edit_file",
          input: { path: "src/server/limiter.rs" },
          files: ["src/server/limiter.rs", "tests/limiter.rs"],
          ms: 280,
        },
        {
          do: "tool",
          name: "shell",
          input: { command: "cargo test --test limiter" },
          output:
            "running 4 tests\ntest limits_per_key ... ok\ntest refills_over_time ... ok\ntest refills_fractions ... ok\ntest rejects_with_retry_after ... ok\n\ntest result: ok. 4 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out\n",
          exit: 0,
          ms: 2100,
        },
        {
          do: "say",
          text: t("say.sample.script_limiter_result", { limiter }),
        },
      ],
    },
    {
      prompt: t("say.sample.script_startup_prompt"),
      beats: [
        {
          do: "tool",
          name: "shell",
          input: { command: "KRAKA_TRACE=1 ./target/release/atlas --exit-after-ready" },
          output:
            "0.000 start\n0.038 config loaded\n0.450 store opened\n0.601 first snapshot\n0.665 ready\n",
          exit: 0,
          ms: 1400,
        },
        {
          do: "say",
          text: t("say.sample.script_startup_result"),
        },
      ],
    },
    {
      prompt: t("say.sample.script_retry_prompt"),
      beats: [
        {
          do: "tool",
          name: "read_file",
          input: { path: "src/client/retry.rs" },
          text: "74 lines",
          ms: 130,
        },
        {
          do: "say",
          text: t("say.sample.script_retry_result"),
        },
      ],
    },
  ];
}

export function liveScript(language: Language): Script {
  const t = sayIn(language);
  return {
    prompt: t("say.sample.script_sidebar_prompt"),
    beats: [
      {
        do: "think",
        text: t("say.sample.script_sidebar_reason"),
      },
      {
        do: "tool",
        name: "read_file",
        input: { path: "src/shell/listing.ts" },
        text: "525 lines",
        ms: 200,
      },
      {
        do: "tool",
        name: "read_file",
        input: { path: "test/listing.test.ts" },
        text: "731 lines",
        ms: 220,
      },
      {
        do: "tool",
        name: "shell",
        input: { command: 'rg -n "signalOf" src' },
        output:
          "src/shell/listing.ts:212:export function signalOf(state: RowState | null): Signal | null {\nsrc/app/sidebar/rows.tsx:88:  const signal = signalOf(entry.state);\nsrc/app/sidebar/state.tsx:17:export const signalInk: Readonly<Record<Signal, string>> = {\n",
        exit: 0,
        ms: 700,
      },
      {
        do: "say",
        text: t("say.sample.script_sidebar_result", {
          signalOrder,
          signalRule,
          signalTest,
          testCommand,
          titleExample,
        }),
      },
    ],
  };
}

export function replies(language: Language): readonly (readonly Beat[])[] {
  return scriptsFor(language).map((script) => script.beats);
}

export function approvalBeats(language: Language): readonly Beat[] {
  const t = sayIn(language);
  return [
    {
      do: "say",
      text: t("say.sample.script_approval_intro"),
    },
    {
      do: "tool",
      name: "read_file",
      input: { path: "src/settings/store.ts" },
      text: "164 lines",
      ms: 120,
    },
    {
      do: "tool",
      name: "shell",
      input: {
        command: "pnpm dlx json-schema-to-typescript settings.schema.json > src/settings/schema.ts",
      },
      ask: t("say.sample.script_approval_command"),
    },
  ];
}

export function questionBeats(language: Language): readonly Beat[] {
  const t = sayIn(language);
  return [
    {
      do: "tool",
      name: "shell",
      input: { command: "hyperfine --warmup 3 ./target/release/atlas" },
      output: "  Time (mean ± σ):     642.1 ms ±  18.4 ms\n",
      exit: 0,
      ms: 900,
    },
    {
      do: "ask",
      questions: [
        {
          id: "target",
          header: t("say.sample.script_question_header"),
          text: t("say.sample.script_question_text"),
          options: [
            {
              id: "cold",
              label: t("say.sample.script_cold_label"),
              description: t("say.sample.script_cold_description"),
            },
            {
              id: "warm",
              label: t("say.sample.script_warm_label"),
              description: t("say.sample.script_warm_description"),
            },
          ],
          free_text: true,
        },
        {
          id: "checks",
          header: t("say.sample.script_checks_header"),
          text: t("say.sample.script_checks_text"),
          options: [
            { id: "tests", label: t("say.sample.script_checks_tests") },
            { id: "lint", label: t("say.sample.script_checks_lint") },
            { id: "bench", label: t("say.sample.script_checks_bench") },
          ],
          multi: true,
        },
      ],
    },
  ];
}

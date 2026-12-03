import { expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { createReplayAdapter } from "@kraka/adapter-replay";
import { acpFamily } from "@kraka/adapter-acp";
import {
  openStore,
  openWriter,
  type ExecutorFamily,
  type ExecutorSetup,
  type FamilyProbe,
  type LocalActor,
} from "@kraka/environment";
import {
  CommandIdSchema,
  ExecutorInstanceIdSchema,
  HostInstanceIdSchema,
  PrincipalIdSchema,
  type AdapterFamily,
  type CommandReceipt,
} from "@kraka/protocol";
import { removeFixtureState } from "../../../../tools/fixtures/shared/replay-process";
import * as registered from "../executor-families/registry";
import { ExecutorInstances } from "./executor-instances";
import type { HostFacts } from "./program-discovery";

const owner = v.parse(PrincipalIdSchema, "owner");
const visitor = v.parse(PrincipalIdSchema, "visitor");
const codexId = v.parse(ExecutorInstanceIdSchema, "codex");
const secret = "sk-fixture-6b1f0e9d-never-shown";

type Fixture = {
  instances: ExecutorInstances;
  facts: HostFacts;
  home: string;
  dir: string;
  state: string;
  bin: string;
  environments: Record<string, string>[];
  ctx(
    allows?: LocalActor["allows"],
    actor?: typeof owner,
  ): Parameters<ExecutorInstances["register"]>[0];
  settled(): Promise<void>;
};

function program(bin: string, name: string) {
  const path = join(bin, name);
  writeFileSync(path, "#!/bin/sh\nexit 0\n");
  chmodSync(path, 0o755);
  return path;
}

async function editFixture(run: (f: Fixture) => Promise<void>) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-edits-")));
  const state = join(dir, "state");
  const lock = await openWriter(
    state,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 3000,
  );
  if (lock.kind !== "writer") throw Error("Writer required");
  const store = openStore(lock.lease);
  const sample = await createReplayAdapter().capabilities({
    family: "replay",
    instanceId: v.parse(ExecutorInstanceIdSchema, "replay"),
  });
  if (sample.kind !== "ok") throw Error("Missing fixture declaration");
  const home = join(dir, "home");
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  const codexProgram = program(bin, "codex");
  const opencodeProgram = program(bin, "opencode");
  const environments: Record<string, string>[] = [];
  const yes = { state: "yes", verifiedAt: 1 } as const;
  const fake = (
    family: AdapterFamily,
    setup: ExecutorSetup | undefined,
    supports: ExecutorFamily["supports"],
  ): ExecutorFamily => {
    const built: ExecutorFamily = {
      family,
      ...(setup ? { setup } : {}),
      traits: registered.codex.traits,
      supports,
      async probe(reg, cwd, environment) {
        environments.push({ ...environment });
        const probe: FamilyProbe = {
          declaration: {
            ...sample.value,
            family,
            matrix: { ...sample.value.matrix, startLogin: { kind: "native" } },
            readiness: {
              configured: yes,
              installed: yes,
              authenticated: yes,
              model: yes,
              operation: yes,
            },
          },
          bindingContext: reg.instanceId,
          retryAt: Date.now() + 60000,
          binaryVersion: "0.170.0",
          accountName: "ada@example.com",
          models: {
            checkedAt: 1,
            models: [
              {
                id: "model-a",
                slug: "model-a",
                displayName: "Model A",
                isDefault: true,
                options: { effort: { kind: "enum", values: ["low", "high"] } },
              },
              {
                id: "model-b",
                slug: "model-b",
                displayName: "Model B",
                isDefault: false,
                options: {},
              },
            ],
          },
          compatibilityAdvisory: null,
          versionAdvisory: null,
          selectModel: (model) => model ?? { id: "model-a", options: {} },
          refresh: () => built.probe(reg, cwd, environment),
          driver() {
            throw Error("No session is opened here");
          },
        };
        return probe;
      },
    };
    return built;
  };
  const codexSetup = registered.codex.setup;
  const opencodeSetup = registered.opencode.setup;
  if (!codexSetup || !opencodeSetup) throw Error("Missing setups");
  const families = [
    fake(
      "codex",
      {
        ...codexSetup,
        installLocations: () => [codexProgram],
        configurationRoot: { ...codexSetup.configurationRoot, fallback: (h) => join(h, ".codex") },
      },
      (r) => r.driver.endpoint === null,
    ),
    fake(
      "opencode",
      {
        ...opencodeSetup,
        installLocations: () => [opencodeProgram],
        configurationRoot: {
          ...opencodeSetup.configurationRoot,
          fallback: (h) => join(h, ".config", "opencode"),
        },
      },
      registered.opencode.supports,
    ),
    fake("acp", undefined, acpFamily.supports),
  ];
  const instances = new ExecutorInstances(store, families, {
    now: () => 1_000_000,
    at: () => () => {},
  });
  instances.home = home;
  const settled = async () => {
    while (instances.active.size) await Promise.allSettled([...instances.active]);
  };
  try {
    await run({
      instances,
      home,
      dir,
      state,
      bin,
      environments,
      facts: { home, path: bin, variables: {} },
      ctx: (allows = () => true, actor = owner) => ({
        actor: { id: actor, environmentId: lock.lease.environmentId, allows },
        commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
        transaction: store,
      }),
      settled,
    });
  } finally {
    await instances.close();
    store.db.close(true);
    lock.close();
    await removeFixtureState(dir);
  }
}

const failureOf = (receipt: CommandReceipt) =>
  receipt.kind === "rejected" ? receipt.failure : { kind: receipt.kind };

async function addCodex(f: Fixture) {
  const receipt = f.instances.register(
    f.ctx(),
    {
      family: "codex",
      executable: null,
      configurationRoot: null,
      displayName: null,
      ceiling: null,
    },
    f.facts,
  );
  if (receipt.kind !== "accepted" || receipt.result.kind !== "executorRegistered")
    throw Error(JSON.stringify(receipt));
  await f.settled();
  return receipt.result;
}

function version(f: Fixture, id = codexId) {
  const current = f.instances.registry.current(id)?.version;
  if (!current) throw Error("Missing registration");
  return current;
}

test(
  "the listing reports how an instance is configured, the account only to its owner, and the default model it starts with",
  () =>
    editFixture(async (f) => {
      await addCodex(f);
      const [listed] = f.instances.list(owner, owner);
      expect(listed?.setup?.settings).toEqual({
        home: join(f.home, ".codex"),
        launch: [],
        endpoint: null,
        takesEndpoint: false,
        variables: [],
        defaultModel: null,
        hiddenModels: [],
        signInWays: ["browser", "deviceCode"],
        advisedVersion: null,
        account: "ada@example.com",
      });
      const changed = f.instances.change(
        f.ctx(),
        {
          instanceId: codexId,
          expectedVersion: version(f),
          defaultModel: { id: "model-b", options: {} },
          hiddenModels: ["model-a", "model-a"],
          variables: [{ kind: "secret", name: "OPENAI_API_KEY", value: secret }],
        },
        f.facts,
      );
      expect(changed).toMatchObject({ kind: "accepted", result: { version: "2" } });
      await f.settled();
      const [after] = f.instances.list(owner, owner);
      expect(after?.setup?.settings).toMatchObject({
        defaultModel: { id: "model-b", options: {} },
        hiddenModels: ["model-a"],
        variables: [{ name: "OPENAI_API_KEY", kind: "secret", value: null }],
        account: "ada@example.com",
      });
      const [seen] = f.instances.list(visitor, owner);
      expect(seen?.setup?.settings?.account).toBeNull();
      expect(JSON.stringify(f.instances.list(visitor, owner))).not.toContain(secret);
    }),
  30_000,
);

test(
  "a change edits only the fields it names, clamps the starting mode, finds the program again and keeps the version optimistic",
  () =>
    editFixture(async (f) => {
      await addCodex(f);
      const other = program(f.bin, "codex-nightly");
      const root = join(f.dir, "work-codex");
      const ask = (payload: Omit<Parameters<ExecutorInstances["change"]>[1], "instanceId">) =>
        f.instances.change(f.ctx(), { instanceId: codexId, ...payload }, f.facts);
      expect(
        ask({
          expectedVersion: version(f),
          displayName: "Work Codex",
          ceiling: "open",
          mode: "open",
        }),
      ).toMatchObject({ kind: "accepted", result: { kind: "executorConfigured", version: "2" } });
      expect(f.instances.registry.current(codexId)).toMatchObject({
        displayName: "Work Codex",
        permission: { ceiling: "open", selected: "open" },
        driver: { executable: join(f.bin, "codex") },
      });
      expect(ask({ expectedVersion: version(f), ceiling: "edits" })).toMatchObject({
        kind: "accepted",
      });
      expect(f.instances.registry.current(codexId)?.permission).toEqual({
        ceiling: "edits",
        selected: "edits",
      });
      expect(failureOf(ask({ expectedVersion: "1" as never, displayName: "Stale" }))).toEqual({
        kind: "idConflict",
      });
      expect(
        ask({
          expectedVersion: version(f),
          executable: other,
          configurationRoot: root,
          args: ["--x"],
        }),
      ).toMatchObject({ kind: "accepted" });
      expect(f.instances.registry.current(codexId)?.driver).toMatchObject({
        executable: other,
        configurationRoot: root,
        args: ["--x"],
      });
      expect(
        ask({ expectedVersion: version(f), executable: null, configurationRoot: null, args: [] }),
      ).toMatchObject({ kind: "accepted" });
      const driver = f.instances.registry.current(codexId)?.driver;
      expect(driver).toMatchObject({ executable: join(f.bin, "codex"), configurationRoot: null });
      expect(driver?.args).toBeUndefined();
      const unchanged = version(f);
      expect(ask({ expectedVersion: unchanged, displayName: "Work Codex" })).toMatchObject({
        kind: "accepted",
        result: { version: unchanged },
      });
      expect(
        failureOf(ask({ expectedVersion: unchanged, executable: join(f.bin, "absent") })),
      ).toMatchObject({
        kind: "executorRefused",
        reason: "programNotFound",
      });
      expect(
        failureOf(ask({ expectedVersion: unchanged, endpoint: "http://127.0.0.1:4096" })),
      ).toEqual({
        kind: "executorRefused",
        reason: "noEndpoint",
        name: null,
      });
      await f.settled();
      expect(
        failureOf(
          ask({ expectedVersion: version(f), defaultModel: { id: "model-z", options: {} } }),
        ),
      ).toEqual({ kind: "executorRefused", reason: "unknownModel", name: "model-z" });
      expect(
        failureOf(
          ask({
            expectedVersion: version(f),
            defaultModel: { id: "model-a", options: { effort: "max" } },
          }),
        ),
      ).toMatchObject({ reason: "unknownModel" });
      expect(
        ask({
          expectedVersion: version(f),
          defaultModel: { id: "model-a", options: { effort: "high" } },
        }),
      ).toMatchObject({ kind: "accepted" });
      const deviceOnly: LocalActor["allows"] = (permission) => permission !== "settings.change";
      expect(
        failureOf(
          f.instances.change(
            f.ctx(deviceOnly),
            { instanceId: codexId, expectedVersion: version(f), displayName: "Taken" },
            f.facts,
          ),
        ),
      ).toMatchObject({ kind: "missingPermission", permission: "settings.change" });
      await f.settled();
    }),
  30_000,
);

test(
  "a server address is taken only by a family that runs against one, and replaces the program",
  () =>
    editFixture(async (f) => {
      const added = f.instances.register(
        f.ctx(),
        {
          family: "opencode",
          executable: null,
          configurationRoot: null,
          displayName: null,
          ceiling: null,
        },
        f.facts,
      );
      if (added.kind !== "accepted" || added.result.kind !== "executorRegistered")
        throw Error(JSON.stringify(added));
      const id = added.result.instanceId;
      await f.settled();
      expect(f.instances.list(owner, owner)[0]?.setup?.settings).toMatchObject({
        takesEndpoint: true,
        signInWays: ["browser"],
      });
      expect(
        f.instances.change(
          f.ctx(),
          { instanceId: id, expectedVersion: version(f, id), endpoint: "http://127.0.0.1:4096" },
          f.facts,
        ),
      ).toMatchObject({ kind: "accepted" });
      expect(f.instances.registry.current(id)?.driver).toMatchObject({
        endpoint: "http://127.0.0.1:4096",
        executable: null,
      });
      expect(
        f.instances.change(
          f.ctx(),
          { instanceId: id, expectedVersion: version(f, id), endpoint: null },
          f.facts,
        ),
      ).toMatchObject({ kind: "accepted" });
      expect(f.instances.registry.current(id)?.driver).toMatchObject({
        endpoint: null,
        executable: join(f.bin, "opencode"),
      });
      await f.settled();
    }),
  30_000,
);

test(
  "a change to the running program waits for the round, while a name or permission change does not",
  () =>
    editFixture(async (f) => {
      await addCodex(f);
      const db = f.instances.registry.store.db;
      db.exec(
        "CREATE TABLE IF NOT EXISTS list_attempts(source TEXT NOT NULL,round TEXT NOT NULL,attempt TEXT NOT NULL,data TEXT NOT NULL,terminal INTEGER NOT NULL,PRIMARY KEY(source,round,attempt))",
      );
      db.run("INSERT INTO round_executors VALUES('round-1','codex','1','{}')");
      db.run("INSERT INTO list_attempts VALUES('thread-1','round-1','attempt-1','{}',0)");
      const ask = (
        payload: Omit<Parameters<ExecutorInstances["change"]>[1], "instanceId" | "expectedVersion">,
      ) =>
        f.instances.change(
          f.ctx(),
          { instanceId: codexId, expectedVersion: version(f), ...payload },
          f.facts,
        );
      for (const payload of [
        { args: ["--profile", "work"] },
        { configurationRoot: join(f.dir, "other") },
        { variables: [{ kind: "literal" as const, name: "HTTPS_PROXY", value: "http://proxy" }] },
      ])
        expect(failureOf(ask(payload))).toEqual({
          kind: "executorRefused",
          reason: "roundRunning",
          name: null,
        });
      expect(ask({ displayName: "Renamed", ceiling: "ask" })).toMatchObject({ kind: "accepted" });
      expect(
        ask({ defaultModel: { id: "model-b", options: {} }, hiddenModels: ["model-a"] }),
      ).toMatchObject({
        kind: "accepted",
      });
      db.run("UPDATE list_attempts SET terminal=1");
      expect(ask({ args: ["--profile", "work"] })).toMatchObject({ kind: "accepted" });
      await f.settled();
    }),
  30_000,
);

test(
  "a secret variable is stored outside the registration in a private file, reaches the program only as its environment, and leaves with the variable or the instance",
  () =>
    editFixture(async (f) => {
      const lines: string[] = [];
      const spies = (["log", "error", "warn", "info", "debug"] as const).map((name) =>
        spyOn(console, name).mockImplementation((...args: unknown[]) => {
          lines.push(
            args
              .map((arg) => (arg instanceof Error ? `${arg.message} ${arg.stack}` : String(arg)))
              .join(" "),
          );
        }),
      );
      try {
        await addCodex(f);
        const answers: unknown[] = [];
        const ask = (
          payload: Omit<
            Parameters<ExecutorInstances["change"]>[1],
            "instanceId" | "expectedVersion"
          >,
        ) => {
          const receipt = f.instances.change(
            f.ctx(),
            { instanceId: codexId, expectedVersion: version(f), ...payload },
            f.facts,
          );
          answers.push(receipt);
          return receipt;
        };
        for (const name of ["CODEX_HOME", "KRAKA_TOOLS", "__proto__", "OPENCODE_CONFIG_DIR"])
          expect(failureOf(ask({ variables: [{ kind: "literal", name, value: "x" }] }))).toEqual({
            kind: "executorRefused",
            reason: "reservedVariable",
            name,
          });
        expect(
          failureOf(
            ask({
              variables: [
                { kind: "literal", name: "A", value: "1" },
                { kind: "literal", name: "A", value: "2" },
              ],
            }),
          ),
        ).toMatchObject({ reason: "duplicateVariable", name: "A" });
        expect(
          failureOf(ask({ variables: [{ kind: "secret", name: "NEW_KEY", value: null }] })),
        ).toMatchObject({
          reason: "missingSecret",
        });
        expect(
          ask({
            variables: [
              { kind: "literal", name: "OPENAI_BASE_URL", value: "https://gateway.example/v1" },
              { kind: "secret", name: "OPENAI_API_KEY", value: secret },
            ],
          }),
        ).toMatchObject({ kind: "accepted" });
        await f.settled();
        expect(f.environments.at(-1)).toMatchObject({
          OPENAI_BASE_URL: "https://gateway.example/v1",
          OPENAI_API_KEY: secret,
        });
        const file = join(f.state, "executor-secrets.json");
        expect(statSync(file).mode & 0o777).toBe(0o600);
        expect(statSync(f.state).mode & 0o777).toBe(0o700);
        expect(readFileSync(file, "utf8")).toContain(secret);
        expect(
          ask({
            variables: [
              { kind: "literal", name: "OPENAI_BASE_URL", value: "https://gateway.example/v2" },
              { kind: "secret", name: "OPENAI_API_KEY", value: null },
            ],
          }),
        ).toMatchObject({ kind: "accepted" });
        await f.settled();
        expect(f.environments.at(-1)?.OPENAI_API_KEY).toBe(secret);
        const db = f.instances.registry.store.db;
        const stored = db
          .query<{ data: string }, []>(
            "SELECT data FROM executor_registrations UNION ALL SELECT intent||data FROM receipts",
          )
          .all()
          .map((row) => row.data)
          .join("\n");
        expect(stored).not.toContain(secret);
        expect(JSON.stringify(f.instances.list(owner, owner))).not.toContain(secret);
        expect(JSON.stringify(answers)).not.toContain(secret);
        expect(
          ask({ variables: [{ kind: "literal", name: "OPENAI_BASE_URL", value: "v3" }] }),
        ).toMatchObject({
          kind: "accepted",
        });
        expect(existsSync(file)).toBe(false);
        expect(
          ask({ variables: [{ kind: "secret", name: "OPENAI_API_KEY", value: secret }] }),
        ).toMatchObject({
          kind: "accepted",
        });
        expect(readFileSync(file, "utf8")).toContain(secret);
        await f.settled();
        expect(
          f.instances.forget(f.ctx(), { instanceId: codexId, expectedVersion: version(f) }),
        ).toMatchObject({ kind: "accepted" });
        expect(existsSync(file)).toBe(false);
        expect(readdirSync(f.state).join(" ")).not.toContain("tmp");
        expect(lines.join("\n")).not.toContain(secret);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    }),
  30_000,
);

test(
  "the addable list names each family and every ACP profile, and an added account gets a private home of its own",
  () =>
    editFixture(async (f) => {
      program(f.bin, "gemini");
      await addCodex(f);
      const addable = f.instances.addable(f.facts);
      expect(addable.families).toEqual([
        {
          family: "codex",
          label: "Codex",
          installed: true,
          instances: 1,
          ownAccount: true,
          install: null,
        },
        {
          family: "opencode",
          label: "OpenCode",
          installed: true,
          instances: 0,
          ownAccount: true,
          install: null,
        },
      ]);
      expect(addable.agents.find((agent) => agent.agentId === "gemini")).toEqual({
        agentId: "gemini",
        name: "Gemini CLI",
        description: null,
        installed: true,
        instances: 0,
        install: null,
      });
      expect(addable.agents.find((agent) => agent.agentId === "goose")).toMatchObject({
        installed: false,
        install: { command: null },
      });
      const second = f.instances.register(
        f.ctx(),
        {
          family: "codex",
          executable: null,
          configurationRoot: null,
          displayName: "Codex (work)",
          ceiling: null,
          ownAccount: true,
        },
        f.facts,
      );
      const home = join(f.state, "executors", "codex-2", "home");
      expect(second).toMatchObject({
        kind: "accepted",
        result: { instanceId: "codex-2", created: true, configurationRoot: home },
      });
      expect(statSync(home).mode & 0o777).toBe(0o700);
      await f.settled();
      expect(
        f.instances.list(owner, owner).find((l) => l.instanceId === "codex-2")?.setup?.settings
          ?.home,
      ).toBe(home);
      expect(
        f.instances.forget(f.ctx(), {
          instanceId: v.parse(ExecutorInstanceIdSchema, "codex-2"),
          expectedVersion: version(f, v.parse(ExecutorInstanceIdSchema, "codex-2")),
        }),
      ).toMatchObject({ kind: "accepted" });
      expect(existsSync(join(f.state, "executors", "codex-2"))).toBe(false);
      expect(
        failureOf(
          f.instances.register(
            f.ctx(),
            {
              family: "codex",
              executable: null,
              configurationRoot: join(f.dir, "x"),
              displayName: null,
              ceiling: null,
              ownAccount: true,
            },
            f.facts,
          ),
        ),
      ).toEqual({ kind: "unsupported" });
    }),
  30_000,
);

test(
  "an ACP agent is added by its profile or by an explicit command, passed as argv",
  () =>
    editFixture(async (f) => {
      const gemini = program(f.bin, "gemini");
      const byProfile = f.instances.register(
        f.ctx(),
        {
          family: "acp",
          executable: null,
          configurationRoot: null,
          displayName: null,
          ceiling: null,
          agentId: "gemini",
        },
        f.facts,
      );
      expect(byProfile).toMatchObject({
        kind: "accepted",
        result: { instanceId: "acp", created: true, executable: gemini },
      });
      expect(f.instances.registry.current(v.parse(ExecutorInstanceIdSchema, "acp"))).toMatchObject({
        displayName: "Gemini CLI",
        driver: { executable: gemini, args: ["--acp"] },
      });
      expect(
        f.instances.addable(f.facts).agents.find((a) => a.agentId === "gemini")?.instances,
      ).toBe(1);
      const again = f.instances.register(
        f.ctx(),
        {
          family: "acp",
          executable: null,
          configurationRoot: null,
          displayName: null,
          ceiling: null,
          agentId: "gemini",
        },
        f.facts,
      );
      expect(again).toMatchObject({
        kind: "accepted",
        result: { instanceId: "acp", created: false },
      });
      const tool = program(f.bin, "my agent; rm -rf");
      const explicit = f.instances.register(
        f.ctx(),
        {
          family: "acp",
          executable: tool,
          configurationRoot: null,
          displayName: "Mine",
          ceiling: "ask",
          args: ["--acp", "$(touch pwned)"],
        },
        f.facts,
      );
      expect(explicit).toMatchObject({
        kind: "accepted",
        result: { instanceId: "acp-2", created: true },
      });
      expect(
        f.instances.registry.current(v.parse(ExecutorInstanceIdSchema, "acp-2")),
      ).toMatchObject({
        displayName: "Mine",
        driver: { executable: tool, args: ["--acp", "$(touch pwned)"] },
        permission: { ceiling: "ask", selected: "ask" },
      });
      expect(
        failureOf(
          f.instances.register(
            f.ctx(),
            {
              family: "acp",
              executable: null,
              configurationRoot: null,
              displayName: null,
              ceiling: null,
              agentId: "no-such-agent",
            },
            f.facts,
          ),
        ),
      ).toEqual({ kind: "executorRefused", reason: "unknownAgent", name: "no-such-agent" });
      expect(
        failureOf(
          f.instances.register(
            f.ctx(),
            {
              family: "acp",
              executable: null,
              configurationRoot: null,
              displayName: null,
              ceiling: null,
              agentId: "goose",
            },
            f.facts,
          ),
        ),
      ).toEqual({ kind: "executorRefused", reason: "programNotFound", name: "goose" });
      expect(
        failureOf(
          f.instances.register(
            f.ctx(),
            {
              family: "acp",
              executable: null,
              configurationRoot: null,
              displayName: null,
              ceiling: null,
            },
            f.facts,
          ),
        ),
      ).toEqual({ kind: "unsupported" });
      await f.settled();
      expect(existsSync(join(f.dir, "pwned"))).toBe(false);
    }),
  30_000,
);

test("the daemon registers the Antigravity family", () => {
  expect(registered.antigravity.family).toBe("antigravity");
  expect(registered.antigravity.setup?.label).toBe("Antigravity");
}, 5000);

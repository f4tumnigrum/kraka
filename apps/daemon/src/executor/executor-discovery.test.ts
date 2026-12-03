import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { createReplayAdapter } from "@kraka/adapter-replay";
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
} from "@kraka/protocol";
import { removeFixtureState } from "../../../../tools/fixtures/shared/replay-process";
import * as registered from "../executor-families/registry";
import { ExecutorInstances } from "./executor-instances";
import type { HostFacts } from "./program-discovery";
import { FRESHNESS } from "./readiness-freshness";

const owner = v.parse(PrincipalIdSchema, "owner");
const codexId = v.parse(ExecutorInstanceIdSchema, "codex");
type State = "yes" | "no" | "unknown";

async function discoveryFixture(
  run: (f: {
    instances: ExecutorInstances;
    facts: HostFacts;
    home: string;
    probes: () => number;
    signIn(state: State): void;
    hold(): () => void;
    advance(ms: number): void;
    ctx(allows?: LocalActor["allows"]): Parameters<ExecutorInstances["register"]>[0];
    settled(): Promise<void>;
  }) => Promise<void>,
) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-discovery-")));
  const lock = await openWriter(
    join(dir, "state"),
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
  const program = join(home, "bin", "codex");
  mkdirSync(join(home, "bin"), { recursive: true });
  writeFileSync(program, "#!/bin/sh\nexit 0\n");
  chmodSync(program, 0o755);
  let probes = 0;
  let authenticated: State = "yes";
  let gate: Promise<void> | null = null;
  const base = registered.codex.setup;
  if (!base) throw Error("Missing codex setup");
  const setup: ExecutorSetup = {
    ...base,
    installLocations: () => [program],
    configurationRoot: { ...base.configurationRoot, fallback: (h) => join(h, ".codex") },
  };
  const layer = (state: State) => ({ state, verifiedAt: state === "unknown" ? null : 1 });
  const family: ExecutorFamily = {
    family: "codex",
    setup,
    traits: registered.codex.traits,
    supports: () => true,
    async probe(reg, cwd, environment) {
      probes++;
      if (gate) await gate;
      const probe: FamilyProbe = {
        declaration: {
          ...sample.value,
          family: "codex",
          readiness: {
            configured: layer("yes"),
            installed: layer("yes"),
            authenticated: layer(authenticated),
            model: layer(authenticated === "yes" ? "yes" : "unknown"),
            operation: layer(authenticated === "yes" ? "yes" : "unknown"),
          },
        },
        bindingContext: reg.instanceId,
        retryAt: Date.now() + 60000,
        binaryVersion: "codex-cli 0.170.0",
        models: null,
        compatibilityAdvisory: null,
        versionAdvisory: null,
        selectModel: () => ({ id: "test", options: {} }),
        refresh: () => family.probe(reg, cwd, environment),
        driver() {
          throw Error("No session is opened here");
        },
      };
      return probe;
    },
  };
  let time = 1_000_000;
  const instances = new ExecutorInstances(store, [family], {
    now: () => time,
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
      facts: { home, path: "", variables: {} },
      probes: () => probes,
      signIn: (state) => {
        authenticated = state;
      },
      hold() {
        const opened = Promise.withResolvers<void>();
        gate = opened.promise;
        return () => {
          gate = null;
          opened.resolve();
        };
      },
      advance: (ms) => {
        time += ms;
      },
      ctx: (allows = () => true) => ({
        actor: { id: owner, environmentId: lock.lease.environmentId, allows },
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

test(
  "discovery registers a found program once, a forgotten one stays away and an explicit add brings it back",
  () =>
    discoveryFixture(async (f) => {
      expect(await f.instances.discoverPrograms(f.facts)).toEqual([codexId]);
      await f.settled();
      expect(f.probes()).toBe(1);
      const [listed] = f.instances.list(owner, owner);
      expect(listed?.setup).toMatchObject({
        origin: "discovered",
        executable: join(f.home, "bin", "codex"),
        programVersion: "0.170.0",
        nextStep: { kind: "none" },
        checking: false,
      });
      expect(f.instances.registry.current(codexId)?.driver).toMatchObject({
        configurationRoot: null,
        historyRoot: null,
      });
      expect(await f.instances.discoverPrograms(f.facts)).toEqual([]);
      expect(f.instances.registry.all().length).toBe(1);
      const version = f.instances.registry.current(codexId)?.version;
      if (!version) throw Error("Missing registration");
      const refused = (receipt: { kind: string; failure?: { kind: string } }) =>
        receipt.kind === "rejected" ? receipt.failure?.kind : receipt.kind;
      const deviceOnly: LocalActor["allows"] = (permission) => permission !== "settings.change";
      expect(
        refused(
          f.instances.forget(f.ctx(deviceOnly), { instanceId: codexId, expectedVersion: version }),
        ),
      ).toBe("missingPermission");
      expect(
        refused(
          f.instances.register(
            f.ctx(deviceOnly),
            {
              family: "codex",
              executable: null,
              configurationRoot: null,
              displayName: null,
              ceiling: null,
            },
            f.facts,
          ),
        ),
      ).toBe("missingPermission");
      expect(
        refused(
          f.instances.forget(f.ctx(), {
            instanceId: codexId,
            expectedVersion: v.parse(v.pipe(v.string(), v.brand("ObjectVersion")), "9") as never,
          }),
        ),
      ).toBe("idConflict");
      expect(
        f.instances.forget(f.ctx(), { instanceId: codexId, expectedVersion: version }),
      ).toMatchObject({
        kind: "accepted",
        result: { kind: "executorForgotten", instanceId: codexId },
      });
      expect(f.instances.list(owner, owner)).toEqual([]);
      expect(await f.instances.discoverPrograms(f.facts)).toEqual([]);
      const payload = {
        family: "codex" as const,
        executable: null,
        configurationRoot: null,
        displayName: null,
        ceiling: null,
      };
      expect(f.instances.register(f.ctx(), payload, f.facts)).toMatchObject({
        kind: "accepted",
        result: { kind: "executorRegistered", instanceId: codexId, created: true },
      });
      expect(f.instances.register(f.ctx(), payload, f.facts)).toMatchObject({
        kind: "accepted",
        result: { kind: "executorRegistered", instanceId: codexId, created: false },
      });
      expect(f.instances.list(owner, owner)[0]?.setup?.origin).toBe("configured");
      expect(refused(f.instances.register(f.ctx(), { ...payload, family: "acp" }, f.facts))).toBe(
        "unsupported",
      );
      expect(
        refused(
          f.instances.register(
            f.ctx(),
            { ...payload, executable: join(f.home, "missing") },
            f.facts,
          ),
        ),
      ).toBe("notFound");
      await f.settled();
    }),
  30_000,
);

test(
  "the cheap check runs the full probe only on first sight, after a change, on a schedule or when asked while not ready",
  () =>
    discoveryFixture(async (f) => {
      await f.instances.discoverPrograms(f.facts);
      await f.settled();
      expect(f.probes()).toBe(1);
      expect(f.instances.check(codexId, false)).toBe(false);
      expect(f.instances.check(codexId, true)).toBe(false);
      mkdirSync(join(f.home, ".codex"), { recursive: true });
      writeFileSync(join(f.home, ".codex", "auth.json"), "{}");
      f.advance(FRESHNESS.changedGapMs);
      expect(f.instances.check(codexId, true)).toBe(false);
      f.advance(FRESHNESS.readyChangedMs - FRESHNESS.changedGapMs);
      f.signIn("no");
      expect(f.instances.check(codexId, false)).toBe(true);
      await f.settled();
      expect(f.probes()).toBe(2);
      const [signedOut] = f.instances.list(owner, owner);
      expect(signedOut?.setup?.status.authenticated).toEqual({ state: "no", reason: "signedOut" });
      expect(signedOut?.setup?.nextStep).toEqual({
        kind: "signIn",
        command: "codex login",
        inProgram: null,
      });
      expect(f.instances.check(codexId, true)).toBe(false);
      f.advance(FRESHNESS.askedGapMs);
      f.signIn("yes");
      expect(f.instances.check(codexId, true)).toBe(true);
      await f.settled();
      expect(f.probes()).toBe(3);
      f.advance(FRESHNESS.readyMs - 1);
      expect(f.instances.check(codexId, false)).toBe(false);
      f.advance(1);
      expect(f.instances.check(codexId, false)).toBe(true);
      await f.settled();
      expect(f.probes()).toBe(4);
    }),
  30_000,
);

test(
  "concurrent checks share one probe, a running turn defers it and a busy instance cannot be forgotten",
  () =>
    discoveryFixture(async (f) => {
      const release = f.hold();
      const before = f.instances.revision();
      expect(await f.instances.discoverPrograms(f.facts)).toEqual([codexId]);
      expect(f.instances.revision()).toBeGreaterThan(before);
      expect(f.instances.check(codexId, true)).toBe(false);
      expect(f.instances.recheck(null, () => true)).toEqual({ started: false, probing: [codexId] });
      expect(f.instances.list(owner, owner)[0]?.setup).toMatchObject({
        checking: true,
        nextStep: { kind: "wait" },
      });
      const version = f.instances.registry.current(codexId)?.version;
      if (!version) throw Error("Missing registration");
      expect(
        f.instances.forget(f.ctx(), { instanceId: codexId, expectedVersion: version }),
      ).toMatchObject({ kind: "rejected", failure: { kind: "invalidState" } });
      release();
      await f.settled();
      expect(f.probes()).toBe(1);
      const db = f.instances.registry.store.db;
      db.exec(
        "CREATE TABLE IF NOT EXISTS list_attempts(source TEXT NOT NULL,round TEXT NOT NULL,attempt TEXT NOT NULL,data TEXT NOT NULL,terminal INTEGER NOT NULL,PRIMARY KEY(source,round,attempt))",
      );
      db.run("INSERT INTO round_executors VALUES('round-1','codex','1','{}')");
      db.run("INSERT INTO list_attempts VALUES('thread-1','round-1','attempt-1','{}',0)");
      f.advance(FRESHNESS.readyMs);
      expect(f.instances.busy(codexId)).toBe(true);
      expect(f.instances.check(codexId, false)).toBe(false);
      expect(
        f.instances.forget(f.ctx(), { instanceId: codexId, expectedVersion: version }),
      ).toMatchObject({ kind: "rejected", failure: { kind: "invalidState" } });
      db.run("UPDATE list_attempts SET terminal=1");
      expect(f.instances.check(codexId, false)).toBe(true);
      await f.settled();
      expect(f.probes()).toBe(2);
    }),
  30_000,
);

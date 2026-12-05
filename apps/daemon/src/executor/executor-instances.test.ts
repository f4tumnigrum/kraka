import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { createReplayAdapter } from "@kraka/adapter-replay";
import {
  openStore,
  openWriter,
  registerProject,
  type ExecutorFamily,
  type FamilyProbe,
} from "@kraka/environment";
import {
  CommandIdSchema,
  ExecutorInstanceIdSchema,
  HostInstanceIdSchema,
  PrincipalIdSchema,
  StoredRegistrationSchema,
} from "@kraka/protocol";
import { removeFixtureState } from "../../../../tools/fixtures/shared/replay-process";
import * as registered from "../executor-families/registry";
import { dispatchSite } from "../../testing/dispatch-script";
import { ExecutorInstances } from "./executor-instances";
import { systemLoginClock } from "./instance-login";
import { FRESHNESS } from "./readiness-freshness";

const instanceId = v.parse(ExecutorInstanceIdSchema, "shared");
const owner = v.parse(PrincipalIdSchema, "owner");

async function instancesFixture(
  run: (f: {
    instances: ExecutorInstances;
    probed: string[];
    directories: [string, string];
    placed: string[];
    lookup(directory: string): ReturnType<ExecutorInstances["lookup"]>;
    reconfigure(): Promise<void>;
    later(ms: number): void;
    hold(): () => void;
    refresh(allows: () => boolean): ReturnType<ExecutorInstances["refresh"]>;
  }) => Promise<void>,
  options: { placeable?: boolean; probing?: () => void } = {},
) {
  let shift = 0;
  const clock = { ...systemLoginClock, now: () => Date.now() + shift };
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-instances-")));
  const lock = await openWriter(
    dir,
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
  const probed: string[] = [];
  const placed: string[] = [];
  let gate: Promise<void> | null = null;
  const family: ExecutorFamily = {
    family: "pi",
    traits: registered.pi.traits,
    supports: () => true,
    async probe(reg, cwd) {
      const made = (at: string, retryAt: number): FamilyProbe => ({
        declaration: { ...sample.value, family: "pi" },
        bindingContext: JSON.stringify([reg.instanceId, at]),
        retryAt,
        binaryVersion: null,
        models: null,
        compatibilityAdvisory: null,
        versionAdvisory: null,
        selectModel: () => ({ id: "test", options: {} }),
        refresh: async () => {
          probed.push(at);
          if (gate) await gate;
          return made(at, clock.now() + 60000);
        },
        ...(options.placeable
          ? {
              at: (next: string) => {
                placed.push(next);
                return made(next, retryAt);
              },
            }
          : {}),
        driver() {
          throw Error("No session is opened here");
        },
      });
      probed.push(cwd);
      options.probing?.();
      if (gate) await gate;
      return made(cwd, clock.now() + 60000);
    },
  };
  const instances = new ExecutorInstances(store, [family], clock);
  try {
    const directories: [string, string] = [join(dir, "one"), join(dir, "two")];
    for (const path of directories) mkdirSync(path);
    const project = registerProject({
      transaction: store,
      environmentId: lock.lease.environmentId,
      actor: { id: owner, environmentId: lock.lease.environmentId, allows: () => true },
      realPath: directories[0],
      commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
    });
    if (project.kind !== "accepted" || project.result.kind !== "projectRegistered")
      throw Error("Missing project");
    const projectId = project.result.project.id;
    const registration = (version: string) =>
      v.parse(StoredRegistrationSchema, {
        family: "pi",
        instanceId,
        version,
        displayName: "Shared",
        enabled: true,
        credential: null,
        model: null,
        permission: { ceiling: "ask", selected: "ask" },
        driver: {
          executable: null,
          endpoint: null,
          configurationRoot: null,
          historyRoot: null,
          variables: {},
        },
      });
    await instances.registry.save(registration("1"), null);
    await run({
      instances,
      probed,
      placed,
      directories,
      later: (ms) => {
        shift += ms;
      },
      refresh: (allows) =>
        instances.refresh(
          {
            actor: { id: owner, environmentId: lock.lease.environmentId, allows },
            commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
            transaction: store,
          } as Parameters<ExecutorInstances["refresh"]>[0],
          { projectId, instanceId },
        ),
      hold: () => {
        const opened = Promise.withResolvers<void>();
        gate = opened.promise;
        return () => {
          gate = null;
          opened.resolve();
        };
      },
      lookup: (directory) => instances.lookup(instanceId, owner, projectId, () => directory),
      reconfigure: async () => {
        if (!(await instances.registry.save(registration("2"), registration("1").version)))
          throw Error("Registration was not saved");
      },
    });
  } finally {
    await instances.close();
    store.db.close(true);
    lock.close();
    await removeFixtureState(dir);
  }
}

test(
  "each working directory of an instance keeps its own probe result",
  () =>
    instancesFixture(async (f) => {
      const [one, two] = f.directories;
      const first = await f.lookup(one),
        second = await f.lookup(two);
      if (!first || !second) throw Error("Expected both probes");
      expect([first.cwd, second.cwd]).toEqual([one, two]);
      expect(f.probed).toEqual([one, two]);
      expect(f.instances.current(instanceId, owner, one)).toBe(first);
      expect(f.instances.current(instanceId, owner, two)).toBe(second);
      expect(await f.lookup(one)).toBe(first);
      expect(await f.lookup(two)).toBe(second);
      expect(f.probed).toEqual([one, two]);
      expect(f.instances.verified(instanceId)).toBe(second);
    }),
  60000,
);

test(
  "two directories looked up at once are both probed and both stay current",
  () =>
    instancesFixture(async (f) => {
      const [one, two] = f.directories;
      const [first, second] = await Promise.all([f.lookup(one), f.lookup(two)]);
      if (!first || !second) throw Error("Expected both probes");
      expect([...f.probed].sort()).toEqual([one, two].sort());
      expect(f.instances.current(instanceId, owner, one)).toBe(first);
      expect(f.instances.current(instanceId, owner, two)).toBe(second);
    }),
  60000,
);

test(
  "a new configuration version or a failed login ends every directory's result",
  () =>
    instancesFixture(async (f) => {
      const [one, two] = f.directories;
      const first = await f.lookup(one),
        second = await f.lookup(two);
      if (!first || !second) throw Error("Expected both probes");
      await f.instances.failedAuthentication(
        second.reg,
        { state: "no", verifiedAt: Date.now() },
        "signed out",
      );
      expect(f.instances.current(instanceId, owner, one)).toBeNull();
      expect(f.instances.current(instanceId, owner, two)?.probe.authenticationReason).toBe(
        "signed out",
      );
      await f.reconfigure();
      expect(f.instances.current(instanceId, owner, one)).toBeNull();
      expect(f.instances.current(instanceId, owner, two)).toBeNull();
      expect(f.instances.verified(instanceId)).toBeNull();
      const again = await f.lookup(one);
      expect(String(again?.reg.version)).toBe("2");
      expect(f.probed).toEqual([one, two, one]);
    }),
  60000,
);

test(
  "a fresh result from one directory is placed in another without starting the executor again",
  () =>
    instancesFixture(
      async (f) => {
        const [one, two] = f.directories;
        const first = await f.lookup(one),
          second = await f.lookup(two);
        if (!first || !second) throw Error("Expected both results");
        expect(f.probed).toEqual([one]);
        expect(f.placed).toEqual([two]);
        expect(second.cwd).toBe(two);
        expect(second.probe.bindingContext).not.toBe(first.probe.bindingContext);
        expect(f.instances.current(instanceId, owner, two)).toBe(second);
        expect(await f.lookup(two)).toBe(second);
        expect(f.probed).toEqual([one]);
      },
      { placeable: true },
    ),
  60000,
);

test(
  "a result older than a minute is still used and placed without starting the executor",
  () =>
    instancesFixture(
      async (f) => {
        const [one, two] = f.directories;
        const first = await f.lookup(one);
        if (!first) throw Error("Expected a result");
        f.later(61_000);
        expect(f.instances.current(instanceId, owner, one)).toBeNull();
        expect(await f.lookup(one)).toBe(first);
        expect(f.instances.current(instanceId, owner, one)).toBe(first);
        const second = await f.lookup(two);
        expect(second?.cwd).toBe(two);
        expect(f.instances.current(instanceId, owner, two)).toBe(second);
        expect(f.placed).toEqual([two]);
        expect(f.probed).toEqual([one]);
        f.later(61_000);
        expect(f.instances.current(instanceId, owner, one)).toBeNull();
        expect(f.instances.current(instanceId, owner, two)).toBeNull();
      },
      { placeable: true },
    ),
  60000,
);

test(
  "a lookup with a usable result does not wait for a probe that is still running",
  () =>
    instancesFixture(
      async (f) => {
        const [one, two] = f.directories;
        const first = await f.lookup(one);
        const reg = f.instances.registry.current(instanceId);
        if (!first || !reg) throw Error("Expected a result");
        const release = f.hold();
        const running = f.instances.probe(reg, () => one, one, owner);
        await Bun.sleep(0);
        expect(f.probed).toEqual([one, one]);
        const second = await f.lookup(two);
        expect(second?.cwd).toBe(two);
        expect(f.probed).toEqual([one, one]);
        let done = false;
        void running.then(() => {
          done = true;
        });
        await Bun.sleep(5);
        expect(done).toBe(false);
        release();
        expect((await running)?.cwd).toBe(one);
      },
      { placeable: true },
    ),
  60000,
);

test("a refresh whose requester loses access while the probe runs gets no answer, and the result is kept", () => {
  let allowed = true;
  return instancesFixture(
    async (f) => {
      const [one] = f.directories;
      const receipt = await f.refresh(() => allowed);
      expect(receipt.kind).toBe("rejected");
      expect(f.probed).toEqual([one]);
      expect(f.instances.current(instanceId, owner, one)?.cwd).toBe(one);
      allowed = true;
      const again = await f.refresh(() => allowed);
      expect(again.kind === "accepted" && again.result.kind).toBe("executorRefreshed");
      expect(f.probed).toEqual([one]);
    },
    {
      probing: () => {
        allowed = false;
      },
    },
  );
}, 60000);

test(
  "a result older than the ready window is probed again before it is used",
  () =>
    instancesFixture(
      async (f) => {
        const [one, two] = f.directories;
        const first = await f.lookup(one);
        if (!first) throw Error("Expected a result");
        f.later(FRESHNESS.readyMs + 1);
        const again = await f.lookup(one);
        expect(again).not.toBe(first);
        expect(f.probed).toEqual([one, one]);
        f.later(FRESHNESS.readyMs + 1);
        await f.lookup(two);
        expect(f.probed).toEqual([one, one, two]);
        expect(f.placed).toEqual([]);
      },
      { placeable: true },
    ),
  60000,
);

test("F4 F5 a refresh publishes the session policy for ACP, Antigravity and OpenCode, and the permission change for Codex", async () => {
  const published: Record<string, { sessionPolicy: unknown; permissionChange: unknown }> = {};
  for (const [name, base] of Object.entries(registered)) {
    const site = await dispatchSite({ base });
    try {
      const receipt = await site.instances.refresh(
        {
          actor: site.actor,
          commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
          transaction: site.store,
        },
        { projectId: site.projectId, instanceId: site.instance },
      );
      if (receipt.kind !== "accepted" || receipt.result.kind !== "executorRefreshed")
        throw Error("Refresh refused");
      published[name] = {
        sessionPolicy: receipt.result.sessionPolicy ?? null,
        permissionChange: receipt.result.permissionChange ?? null,
      };
    } finally {
      await site.close();
    }
  }
  const policy = { supportedModes: ["ask"], enforcement: "adapter" };
  expect(published).toEqual({
    acp: { sessionPolicy: policy, permissionChange: null },
    antigravity: { sessionPolicy: policy, permissionChange: null },
    claudeCode: { sessionPolicy: null, permissionChange: null },
    codex: { sessionPolicy: null, permissionChange: "now" },
    opencode: { sessionPolicy: policy, permissionChange: null },
    pi: { sessionPolicy: null, permissionChange: null },
  });
}, 60000);

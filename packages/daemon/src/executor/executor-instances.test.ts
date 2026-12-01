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

const instanceId = v.parse(ExecutorInstanceIdSchema, "shared");
const owner = v.parse(PrincipalIdSchema, "owner");

/** One instance of a family that records the directory of every probe it is asked for. */
async function instancesFixture(
  run: (f: {
    instances: ExecutorInstances;
    probed: string[];
    directories: [string, string];
    lookup(directory: string): ReturnType<ExecutorInstances["lookup"]>;
    reconfigure(): Promise<void>;
  }) => Promise<void>,
) {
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
  const family: ExecutorFamily = {
    family: "pi",
    traits: registered.pi.traits,
    supports: () => true,
    async probe(reg, cwd) {
      const probe: FamilyProbe = {
        declaration: { ...sample.value, family: "pi" },
        bindingContext: reg.instanceId,
        retryAt: Date.now() + 60000,
        binaryVersion: null,
        models: null,
        compatibilityAdvisory: null,
        versionAdvisory: null,
        selectModel: () => ({ id: "test", options: {} }),
        refresh: async () => {
          probed.push(cwd);
          return probe;
        },
        driver() {
          throw Error("No session is opened here");
        },
      };
      probed.push(cwd);
      return probe;
    },
  };
  const instances = new ExecutorInstances(store, [family]);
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
      directories,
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
      // Probing the second directory left the first one's result current, and the other way round.
      expect(f.instances.current(instanceId, owner, one)).toBe(first);
      expect(f.instances.current(instanceId, owner, two)).toBe(second);
      // Each is reused as long as it lasts: neither directory is probed again.
      expect(await f.lookup(one)).toBe(first);
      expect(await f.lookup(two)).toBe(second);
      expect(f.probed).toEqual([one, two]);
      // What is asked of the instance itself reads the most recent result.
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
      // The account belongs to the instance: the other directory is probed again when needed.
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

test("F4 F5 a refresh publishes the session policy for ACP and OpenCode, and the permission change for Codex", async () => {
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
  // The scripted declaration states one mode, enforced by the adapter, effective at once.
  const policy = { supportedModes: ["ask"], enforcement: "adapter" };
  expect(published).toEqual({
    acp: { sessionPolicy: policy, permissionChange: null },
    claudeCode: { sessionPolicy: null, permissionChange: null },
    codex: { sessionPolicy: null, permissionChange: "now" },
    opencode: { sessionPolicy: policy, permissionChange: null },
    pi: { sessionPolicy: null, permissionChange: null },
  });
}, 60000);

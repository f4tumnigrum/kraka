import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as v from "valibot";
import { CommandIdSchema, EnvironmentIdSchema, HostInstanceIdSchema } from "@kraka/protocol";
import {
  DatabaseHeaderSchema,
  MigrationSchema,
  ReleaseSchema,
  observeWriter,
  type DirectoryWriter,
} from "../store/migrations";
import {
  transitionUpgrade,
  type UpgradeEvent,
  type UpgradeObservation,
  type UpgradeState,
} from "./upgrade-state";
import { UpgradeCoordinator } from "./upgrade-coordinator";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});
async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "kraka-upgrade-"));
  directories.push(directory);
  return directory;
}

const environmentId = v.parse(EnvironmentIdSchema, "upgrade-environment");
const commandId = v.parse(CommandIdSchema, "upgrade-command");
const baseStep = v.parse(MigrationSchema, { id: "input-attempts", from: 1, to: 2 });
const previous = v.parse(ReleaseSchema, {
  version: "1.0.0",
  digest: "a".repeat(64),
  catalog: { initial: 1, steps: [baseStep] },
});
const first = v.parse(MigrationSchema, { id: "upgrade-fixture-first", from: 2, to: 3 });
const second = v.parse(MigrationSchema, { id: "upgrade-fixture-second", from: 3, to: 4 });
const target = v.parse(ReleaseSchema, {
  version: "2.0.0",
  digest: "b".repeat(64),
  catalog: { initial: 1, steps: [baseStep, first, second] },
});
const directory = { environmentId, stateDirectory: "state" };
const oldIdentity = {
  ...directory,
  version: previous.version,
  instanceId: v.parse(HostInstanceIdSchema, "old-writer"),
};
const targetIdentity = {
  ...directory,
  version: target.version,
  instanceId: v.parse(HostInstanceIdSchema, "target-writer"),
};
function writer(identity: typeof oldIdentity | typeof targetIdentity): DirectoryWriter {
  const observed = observeWriter(identity, { kind: "acquired", owner: identity });
  if (observed.kind !== "writer") throw Error("Expected a writer lease");
  return observed.lease;
}
const oldWriter = writer(oldIdentity);
const base = v.parse(DatabaseHeaderSchema, { format: 2, ledger: [baseStep] });
const acceptedObservation: UpgradeObservation = {
  activeVersion: previous.version,
  database: base,
  artifact: { kind: "verified", version: target.version, digest: target.digest },
  restoredBackupDigest: null,
  backup: null,
  health: "notStarted",
};
const idle: UpgradeState = { phase: "idle", ...directory, active: previous };

test("a pointer cannot select an incomplete release", () => {
  const incomplete: UpgradeObservation = {
    ...acceptedObservation,
    artifact: { kind: "invalid" },
  };
  const result = transitionUpgrade(
    oldWriter,
    idle,
    { kind: "stage", commandId, target },
    incomplete,
  );
  expect(result).toEqual({ kind: "rejected", reason: "invalidState" });
  expect(idle.active).toEqual(previous);
  expect(previous.digest).toBe("a".repeat(64));
});

test("a repeated phase event does not rerun its external action", async () => {
  const stateDirectory = await temporaryDirectory();
  const coordinator = new UpgradeCoordinator(stateDirectory);
  await coordinator.initialize(idle);
  const event: UpgradeEvent = { kind: "stage", commandId, target };
  let actions = 0;
  const firstAttempt = await coordinator.transition(oldWriter, event, acceptedObservation);
  if (firstAttempt.changed) actions++;
  const retry = await coordinator.transition(oldWriter, event, acceptedObservation);
  if (retry.changed) actions++;
  expect(actions).toBe(1);
  expect((await coordinator.read())?.state.phase).toBe("staged");
});

import * as v from "valibot";
import {
  ReleaseVersionSchema,
  EnvironmentIdSchema,
  HostInstanceIdSchema,
  CommandIdSchema,
  type HostInstanceId,
  type EnvironmentId,
} from "@kraka/protocol";

const text = v.pipe(v.string(), v.minLength(1));
const ordinal = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
export const MigrationIdSchema = v.pipe(text, v.brand("MigrationId"));
export const MigrationSchema = v.strictObject({
  id: MigrationIdSchema,
  from: ordinal,
  to: ordinal,
});
export type Migration = v.InferOutput<typeof MigrationSchema>;
export const INPUT_ATTEMPTS_MIGRATION = v.parse(MigrationSchema, {
  id: "input-attempts",
  from: 1,
  to: 2,
});
export const MigrationCatalogSchema = v.strictObject({
  initial: ordinal,
  steps: v.array(MigrationSchema),
});
export type MigrationCatalog = v.InferOutput<typeof MigrationCatalogSchema>;
const fixtureFirst = v.parse(MigrationSchema, { id: "upgrade-fixture-first", from: 2, to: 3 });
const fixtureSecond = v.parse(MigrationSchema, { id: "upgrade-fixture-second", from: 3, to: 4 });
declare const KRAKA_UPGRADE_FIXTURE: "A" | "B" | false;
const upgradeFixture = typeof KRAKA_UPGRADE_FIXTURE === "undefined" ? false : KRAKA_UPGRADE_FIXTURE;
export const ENVIRONMENT_MIGRATION_CATALOG: MigrationCatalog = {
  initial: 1,
  steps: [
    INPUT_ATTEMPTS_MIGRATION,
    ...(upgradeFixture === "B" ? [fixtureFirst, fixtureSecond] : []),
  ],
};
/** A ledger entry and its new format marker commit in the same transaction as the changed current rows. */
export const DatabaseHeaderSchema = v.strictObject({
  format: ordinal,
  ledger: v.array(MigrationSchema),
});
export type DatabaseHeader = v.InferOutput<typeof DatabaseHeaderSchema>;
export const ReleaseSchema = v.strictObject({
  version: ReleaseVersionSchema,
  digest: v.pipe(text, v.regex(/^[0-9a-f]{64}$/)),
  catalog: MigrationCatalogSchema,
});
export type Release = v.InferOutput<typeof ReleaseSchema>;
function sameStep(a: Migration, b: Migration) {
  return a.id === b.id && a.from === b.from && a.to === b.to;
}
function validCatalog(catalog: MigrationCatalog) {
  const ids = new Set<Migration["id"]>();
  let from = catalog.initial;
  for (const step of catalog.steps) {
    if (ids.has(step.id) || step.from !== from || step.to <= step.from) return false;
    ids.add(step.id);
    from = step.to;
  }
  return true;
}
export type DatabaseCompatibility =
  | { kind: "open" }
  | { kind: "migrationRequired"; next: Migration }
  | {
      kind: "refuse";
      reason: "futureFormat" | "unknownMigration" | "invalidLedger" | "invalidCatalog";
    };
/** A read-only probe of metadata, before opening application tables, switching journaling mode or taking a migration action. */
export function inspectDatabase(
  catalog: MigrationCatalog,
  header: DatabaseHeader,
): DatabaseCompatibility {
  if (!validCatalog(catalog)) return { kind: "refuse", reason: "invalidCatalog" };
  const latest = catalog.steps.at(-1)?.to ?? catalog.initial;
  if (header.format > latest) return { kind: "refuse", reason: "futureFormat" };
  if (header.ledger.length > catalog.steps.length)
    return { kind: "refuse", reason: "unknownMigration" };
  for (const [i, entry] of header.ledger.entries()) {
    const known = catalog.steps[i];
    if (!known || !sameStep(known, entry)) return { kind: "refuse", reason: "unknownMigration" };
  }
  if ((header.ledger.at(-1)?.to ?? catalog.initial) !== header.format)
    return { kind: "refuse", reason: "invalidLedger" };
  const next = catalog.steps[header.ledger.length];
  return next ? { kind: "migrationRequired", next } : { kind: "open" };
}

export type InstanceIdentity = {
  environmentId: EnvironmentId;
  stateDirectory: string;
  instanceId: HostInstanceId;
  version: string;
};
const instanceIdentity = {
  environmentId: EnvironmentIdSchema,
  stateDirectory: text,
  instanceId: HostInstanceIdSchema,
};
export const InstancePublicationSchema = v.strictObject({
  ...instanceIdentity,
  endpoint: text,
  pid: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  version: text,
});
export type InstancePublication = v.InferOutput<typeof InstancePublicationSchema>;
export type WriterLockObservation =
  | { kind: "acquired"; owner: InstanceIdentity }
  | { kind: "held"; owner: InstanceIdentity; publication: InstancePublication | null };
const writerBrand: unique symbol = Symbol("directory writer");
export type DirectoryWriter = InstanceIdentity & { readonly [writerBrand]: true };
export type WriterDecision =
  | { kind: "writer"; lease: DirectoryWriter }
  | { kind: "existingInstance"; instance: InstancePublication }
  | { kind: "wait" };
function sameInstance(a: InstanceIdentity, b: InstanceIdentity) {
  return (
    a.environmentId === b.environmentId &&
    a.stateDirectory === b.stateDirectory &&
    a.instanceId === b.instanceId &&
    a.version === b.version
  );
}
/** The host supplies the outcome of an atomic OS lock acquisition. A stale instance file is never a lock grant. */
export function observeWriter(
  start: InstanceIdentity,
  lock: WriterLockObservation,
): WriterDecision {
  if (
    start.stateDirectory !== lock.owner.stateDirectory ||
    start.environmentId !== lock.owner.environmentId
  )
    return { kind: "wait" };
  if (lock.kind === "acquired")
    return sameInstance(start, lock.owner)
      ? { kind: "writer", lease: { ...start, [writerBrand]: true } }
      : { kind: "wait" };
  return lock.publication && sameInstance(lock.owner, lock.publication)
    ? { kind: "existingInstance", instance: lock.publication }
    : { kind: "wait" };
}

const directory = { environmentId: EnvironmentIdSchema, stateDirectory: text };
export const UpgradeBackupSchema = v.strictObject({
  ...directory,
  commandId: CommandIdSchema,
  version: text,
  path: text,
  digest: ReleaseSchema.entries.digest,
  header: DatabaseHeaderSchema,
});
export type UpgradeBackup = v.InferOutput<typeof UpgradeBackupSchema>;
/** Whether the target release continues the previous one's catalog step for step. */
export function compatibleSuccessor(previous: Release, target: Release) {
  if (
    previous.version === target.version ||
    !validCatalog(previous.catalog) ||
    !validCatalog(target.catalog) ||
    previous.catalog.initial !== target.catalog.initial
  )
    return false;
  return previous.catalog.steps.every((step, i) => {
    const other = target.catalog.steps[i];
    return other !== undefined && sameStep(step, other);
  });
}

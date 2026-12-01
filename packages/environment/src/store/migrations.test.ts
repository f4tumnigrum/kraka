import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  DatabaseHeaderSchema,
  MigrationSchema,
  ReleaseSchema,
  inspectDatabase,
} from "./migrations";

const old = v.parse(ReleaseSchema, {
  version: "1.0.0",
  digest: "a".repeat(64),
  catalog: { initial: 1, steps: [] },
});
const first = v.parse(MigrationSchema, { id: "first", from: 1, to: 2 }),
  last = v.parse(MigrationSchema, { id: "second", from: 2, to: 3 });
const next = v.parse(ReleaseSchema, {
  version: "2.0.0",
  digest: "b".repeat(64),
  catalog: { initial: 1, steps: [first, last] },
});
const db = v.parse(DatabaseHeaderSchema, { format: 1, ledger: [] });

test("an older release refuses a future marker or an unknown migration without changing any metadata", () => {
  const future = { format: 3, ledger: [first, last] },
    unknown = { format: 1, ledger: [first] };
  for (const [header, reason] of [
    [future, "futureFormat"],
    [unknown, "unknownMigration"],
  ] as const) {
    const before = JSON.stringify(header);
    expect(inspectDatabase(old.catalog, header)).toEqual({ kind: "refuse", reason });
    expect(JSON.stringify(header)).toBe(before);
  }
  expect(inspectDatabase(next.catalog, { format: 3, ledger: [first] })).toEqual({
    kind: "refuse",
    reason: "invalidLedger",
  });
  expect(inspectDatabase(next.catalog, { format: 2, ledger: [last] })).toEqual({
    kind: "refuse",
    reason: "unknownMigration",
  });
  expect(inspectDatabase({ initial: 1, steps: [first, first] }, db)).toEqual({
    kind: "refuse",
    reason: "invalidCatalog",
  });
  expect(inspectDatabase(next.catalog, { format: 3, ledger: [first, last] })).toEqual({
    kind: "open",
  });
});

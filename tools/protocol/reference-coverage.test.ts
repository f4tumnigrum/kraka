import { expect, test } from "bun:test";
import * as protocol from "@kraka/protocol";

const outsideReference: Readonly<Record<string, string>> = {
  ActiveReleasePointerSchema:
    "The file that selects the installed release. A host reads it from disk and never sends it.",
  BranchOperationResultSchema:
    "A union of the branch results. CommandReceipt lists its members one by one, and nothing sends the union itself.",
  CapabilityIdSchema:
    "The capability names as a list. On the wire they are the keys of CapabilityMatrix.",
  ForgeIssueResultSchema:
    "A union of the issue results. CommandReceipt lists its members one by one, and nothing sends the union itself.",
  ForgePullResultSchema:
    "A union of the pull request results. CommandReceipt lists its members one by one, and nothing sends the union itself.",
  ForgeWatchResultSchema:
    "A union of the watch results. CommandReceipt lists its members one by one, and nothing sends the union itself.",
  MethodTargetSchema:
    "The kind of object a method's grant is checked against. It describes the method table and is printed in its Grant target column.",
  QuotaWindowSchema:
    "The fields of a quota window. AccountQuotaSnapshot copies them into each of its windows and adds two.",
  StoredRegistrationSchema:
    "An executor registration as the environment stores it. A client sends RegistrationInput and reads ExecutorInstanceSnapshot.",
  TransportSchema: "A table of schemas, not a schema. It is the table of wire/transport.ts.",
};

function collectParts(value: unknown, parts: Set<unknown>): void {
  if (typeof value !== "object" || value === null || parts.has(value)) return;
  parts.add(value);
  for (const part of Array.isArray(value) ? value : Object.values(value)) collectParts(part, parts);
}

const described = new Set<unknown>();
for (const schema of Object.values(protocol.protocolSchemas)) collectParts(schema, described);

const exported = Object.entries(protocol).filter(([name]) => name.endsWith("Schema"));

test("the reference describes every schema the package exports, or the schema is left out for a stated reason", () => {
  const undecided = exported
    .filter(([name, value]) => !described.has(value) && !(name in outsideReference))
    .map(([name]) => name);

  expect(undecided).toEqual([]);
}, 30000);

test("every schema left out of the reference is still exported and still left out", () => {
  const exportedValues = new Map(exported);
  const stale = Object.keys(outsideReference).filter(
    (name) => !exportedValues.has(name) || described.has(exportedValues.get(name)),
  );

  expect(stale).toEqual([]);
}, 30000);

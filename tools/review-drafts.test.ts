import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  CommandIdSchema,
  EnvironmentIdSchema,
  ForgeReviewWriteRequestSchema,
  type CommandReceipt,
  type ForgeReviewWrite,
} from "@kraka/protocol";
import { ReviewDrafts } from "../packages/client-runtime/src";

const environmentId = v.parse(EnvironmentIdSchema, "environment");
const commandId = v.parse(CommandIdSchema, "c-1");
const pull = { repository: { platform: "github", host: "one.example", id: "101" }, number: 7 };
const request = v.parse(ForgeReviewWriteRequestSchema, {
  threadId: "thread",
  pull,
  headOid: "a".repeat(40),
  action: { kind: "comment", body: "Draft text" },
});
const receipt = (write: ForgeReviewWrite): CommandReceipt => ({
  kind: "accepted",
  commandId,
  result: { kind: "forgeReviewWrite", write },
});

test("a draft survives a reload and every answer short of a verified publication", () => {
  let stored: string | null = null;
  const storage = {
    read: () => stored,
    write(text: string) {
      stored = text;
    },
  };
  const kept = new ReviewDrafts(storage).keep(environmentId, commandId, request);
  expect(kept).toMatchObject({ commandId, delivery: "unsent" });
  // A second object over the same storage is the page after a reload.
  const drafts = new ReviewDrafts(storage);
  expect(drafts.keep(environmentId, commandId, request)).toEqual(kept);
  expect(drafts.pending(environmentId)).toEqual([kept]);
  const keptInPlace: ForgeReviewWrite[] = [
    { kind: "refused", reason: "locked", sent: false },
    { kind: "staleLine", anchors: [0] },
    { kind: "unavailable", reason: "unreachable", message: "GitHub could not be reached." },
  ];
  for (const write of keptInPlace)
    expect(drafts.settle(receipt(write))).toEqual({ released: false, draft: kept });
  expect(
    drafts.settle({ kind: "rejected", commandId, failure: { kind: "idConflict" } }).released,
  ).toBe(false);
  expect(drafts.settle(receipt({ kind: "deliveryUnknown", platformIds: ["41"] })).draft).toEqual({
    ...kept,
    delivery: "unknown",
    platformIds: ["41"],
  });
  expect(new ReviewDrafts(storage).pending()[0]?.request).toEqual(request);
  const published = receipt({
    kind: "published",
    accountId: "10",
    pull: request.pull,
    proof: "reconciled",
    publication: {
      kind: "comment",
      comment: { id: "41", author: null, body: "Draft text", createdAt: 1, updatedAt: null },
    },
  });
  expect(drafts.settle(published).released).toBe(true);
  expect(drafts.pending()).toEqual([]);
  // Unreadable storage holds no drafts. It is not an error.
  stored = "{";
  expect(drafts.pending()).toEqual([]);
});

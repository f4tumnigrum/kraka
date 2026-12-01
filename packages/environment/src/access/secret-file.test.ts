import { expect, test } from "bun:test";
import * as v from "valibot";
import { DeliveryIdSchema, SecretReceiptSchema } from "@kraka/protocol";
import { secretFileGrant } from "./secret-file";

test("a winning private receipt grants file delivery only for the originally confirmed command", () => {
  const target = {
    environmentId: "env",
    projectId: "p",
    threadId: "t",
    todoRequestId: "todo",
    version: "2",
    attemptId: "a",
    instanceId: "inst",
    sessionId: "s",
    requestId: "r",
    purpose: { kind: "commandFile", tool: "reader", commandId: "file-command" },
  };
  const receipt = v.parse(SecretReceiptSchema, {
    receiptCommandId: "receipt",
    ownerId: "owner",
    target,
    savedAt: 1,
    expiresAt: 10,
    decision: "stored",
  });
  const winner = {
    ownerId: receipt.ownerId,
    receiptCommandId: receipt.receiptCommandId,
    decisionCommandId: receipt.receiptCommandId,
  };
  const delivery = v.parse(DeliveryIdSchema, "delivery");
  expect(secretFileGrant(receipt, receipt.target, winner, delivery, 9)?.deliveryId).toBe(delivery);
  expect(secretFileGrant(receipt, receipt.target, winner, delivery, 10)).toBeNull();
  expect(
    secretFileGrant(
      receipt,
      { ...receipt.target, purpose: { kind: "toolOnce", tool: "reader" } },
      winner,
      delivery,
      9,
    ),
  ).toBeNull();
  expect(
    secretFileGrant({ ...receipt, decision: "declined" }, receipt.target, winner, delivery, 9),
  ).toBeNull();
});

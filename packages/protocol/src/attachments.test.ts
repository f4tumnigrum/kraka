import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  AttachmentClaimStateSchema,
  UploadedAttachmentSchema,
  WorkspaceAssetSourceSchema,
} from "./attachments";
import { AttachmentReferenceSchema } from "./objects";
import { REQUEST_METHODS } from "./requests/request-methods";
import { QuestionAnswerSchema } from "./requests/todo-requests";

const attachment = {
  id: "attachment-1",
  reference: { kind: "image", id: "attachment-1", version: "1" },
  owner: { kind: "person", principalId: "owner" },
  target: { kind: "project", projectId: "project" },
  mediaType: "image/png",
  byteLength: 3,
  digest: "a".repeat(64),
  version: "1",
  expiresAt: 2_000,
  claim: { kind: "available" },
};

test("uploaded attachment records reject extra fields and keep claim states explicit", () => {
  expect(v.parse(UploadedAttachmentSchema, attachment).claim).toEqual({ kind: "available" });
  expect(
    v.parse(AttachmentClaimStateSchema, {
      kind: "claimed",
      address: {
        kind: "message",
        commandId: "command",
        threadId: "thread",
        messageId: "message",
      },
    }),
  ).toMatchObject({ kind: "claimed", address: { messageId: "message" } });
  expect(
    v.safeParse(UploadedAttachmentSchema, { ...attachment, filename: "private name.png" }).success,
  ).toBe(false);
});

test("keyed question answers keep attachment references optional", () => {
  const reference = v.parse(AttachmentReferenceSchema, attachment.reference);
  const legacy = v.parse(QuestionAnswerSchema, { questionKey: "proof", answer: "done" });
  const attached = v.parse(QuestionAnswerSchema, {
    questionKey: "proof",
    answer: "done",
    attachments: [reference],
  });
  expect(legacy.attachments).toBeUndefined();
  expect(attached.attachments).toEqual([reference]);
  expect(v.safeParse(QuestionAnswerSchema, { ...attached, extra: true }).success).toBe(false);
  expect(REQUEST_METHODS.answerTodo.method).toBe("todo.answer");
});

test("workspace asset sources include a directory binding and its generation", () => {
  expect(
    v.parse(WorkspaceAssetSourceSchema, {
      kind: "workspaceAsset",
      binding: { kind: "projectRoot", directoryId: "directory", generation: "1" },
      generation: "1",
      path: "assets/image.png",
    }).path,
  ).toBe("assets/image.png");
  expect(
    v.safeParse(WorkspaceAssetSourceSchema, {
      kind: "workspaceAsset",
      binding: { kind: "projectRoot", directoryId: "directory", generation: "1" },
      generation: "2",
      path: "../secret.png",
    }).success,
  ).toBe(false);
});

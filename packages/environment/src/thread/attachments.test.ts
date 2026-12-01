import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttachmentIdSchema,
  CommandIdSchema,
  HostInstanceIdSchema,
  MessageIdSchema,
  PrincipalIdSchema,
  ExecutorPrincipalSchema,
  REQUEST_METHODS,
} from "@kraka/protocol";
import { openWriter } from "../store/writer";
import { readMessage, readReceipt, readThread } from "../store/store";
import { openStore } from "../store-features/composition";
import { acceptFirstInput } from "./thread-commands";
import { registerProject } from "../project/project-register-command";
import { applyInputCommand } from "./input-command";
import { ownerForUpload } from "./attachments";
import { removeFixtureState } from "../../../../tools/fixtures/shared/replay-process";

const signed = {
  kind: "signedRequest",
  protocolVersion: { major: 1, minor: 3 },
  environmentId: "environment",
  connectionId: "connection",
  challengeId: "challenge",
  challenge: "A".repeat(43),
  signature: "B".repeat(86),
  sequence: 1,
  signer: { kind: "device", deviceId: "device", keyId: "key" },
};

async function fixture() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-attachments-")));
  const lock = await openWriter(
    dir,
    v.parse(HostInstanceIdSchema, crypto.randomUUID()),
    performance.now() + 3000,
  );
  if (lock.kind !== "writer") throw Error(lock.kind);
  const store = openStore(lock.lease);
  const environmentId = lock.lease.environmentId;
  const actor = {
    id: v.parse(PrincipalIdSchema, "owner"),
    environmentId,
    allows: () => true,
  };
  const root = join(dir, "project");
  mkdirSync(root);
  const registered = registerProject({
    transaction: store,
    actor,
    environmentId,
    realPath: root,
    commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
  });
  if (registered.kind !== "accepted" || registered.result.kind !== "projectRegistered")
    throw Error("Project registration failed");
  const started = acceptFirstInput({
    transaction: store,
    verifiedActor: actor,
    commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
    threadStart: {
      projectId: registered.result.project.id,
      worktreeId: null,
      content: { text: "thread", references: [], attachments: [] },
    },
  });
  if (started.kind !== "accepted" || started.result.kind !== "threadStarted")
    throw Error("Thread creation failed");
  const thread = readThread(store.db, started.result.threadId);
  if (!thread) throw Error("Thread was not saved");
  const owner = ownerForUpload(actor);
  const now = Date.now();
  const upload = (bytes: Uint8Array, id = crypto.randomUUID(), digest?: string) => {
    const attachmentId = v.parse(AttachmentIdSchema, id);
    const transferId = crypto.randomUUID();
    const result = store.services.attachments.beginUpload({
      id: attachmentId,
      transferId,
      owner,
      target: { kind: "thread", threadId: thread.id },
      byteLength: bytes.byteLength,
      mediaType: "application/octet-stream",
      ...(digest ? { digest } : {}),
      now,
    });
    if (result.kind !== "opened") throw Error("Upload did not open");
    const appended = store.services.attachments.appendChunk(
      attachmentId,
      transferId,
      result.offsetBytes,
      bytes,
      now + 1,
    );
    if (appended.kind !== "accepted" || !appended.attachment)
      throw Error("Upload did not complete");
    return appended.attachment;
  };
  return {
    dir,
    lock,
    store,
    actor,
    owner,
    projectId: thread.projectId,
    threadId: thread.id,
    now,
    upload,
    command(attachmentId: string = crypto.randomUUID(), commandId: string = crypto.randomUUID()) {
      const attachment = store.services.attachments.record(attachmentId);
      if (!attachment) throw Error("Attachment is missing");
      return v.parse(REQUEST_METHODS.sendInput.schema, {
        ...signed,
        environmentId,
        commandId,
        method: "input.send",
        payload: {
          threadId: thread.id,
          content: {
            text: "message with attachment",
            references: [],
            attachments: [attachment.reference],
          },
        },
      });
    },
    async close() {
      store.db.close(true);
      lock.close();
      await removeFixtureState(dir);
    },
  };
}

function sha256(bytes: Uint8Array) {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

test("a wrong offset does not advance the upload", async () => {
  const f = await fixture();
  try {
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    const id = crypto.randomUUID();
    const transferId = crypto.randomUUID();
    const begun = f.store.services.attachments.beginUpload({
      id: v.parse(AttachmentIdSchema, id),
      transferId,
      owner: f.owner,
      target: { kind: "thread", threadId: f.threadId },
      byteLength: bytes.byteLength,
      mediaType: "application/octet-stream",
      now: f.now,
    });
    expect(begun).toEqual({ kind: "opened", offsetBytes: 0 });
    expect(
      f.store.services.attachments.appendChunk(id, transferId, 2, bytes.subarray(2), f.now + 1),
    ).toEqual({ kind: "rejected", reason: "invalidState" });
    expect(f.store.services.attachments.status(id)).toMatchObject({
      kind: "uploading",
      offsetBytes: 0,
    });
  } finally {
    await f.close();
  }
}, 60000);

test("a changed digest cannot replace a completed upload", async () => {
  const f = await fixture();
  try {
    const id = crypto.randomUUID();
    const transferId = crypto.randomUUID();
    const expected = new Uint8Array([1, 2, 3]);
    const changed = new Uint8Array([1, 2, 4]);
    const saved = f.upload(expected, id, sha256(expected));
    const retry = (digest: string) =>
      f.store.services.attachments.beginUpload({
        id: saved.id,
        transferId,
        owner: f.owner,
        target: saved.target,
        byteLength: saved.byteLength,
        mediaType: saved.mediaType,
        digest,
        now: f.now + 2,
      });
    expect(retry(sha256(changed))).toEqual({ kind: "rejected", reason: "idConflict" });
    expect(retry(sha256(expected))).toEqual({ kind: "complete", attachment: saved });
  } finally {
    await f.close();
  }
}, 60000);

test("a claim and receipt commit together", async () => {
  const f = await fixture();
  try {
    const bytes = new Uint8Array([8, 7, 6]);
    const attachment = f.upload(bytes);
    const commandId = v.parse(CommandIdSchema, crypto.randomUUID());
    const command = f.command(attachment.id, commandId);
    f.store.beforeCommit = (method) => {
      if (method === "input.send") throw Error("simulated transaction failure");
    };
    expect(() => applyInputCommand({ actor: f.actor, command, transaction: f.store })).toThrow(
      "simulated transaction failure",
    );
    f.store.beforeCommit = () => {};
    expect(f.store.services.attachments.record(attachment.id)?.claim).toEqual({
      kind: "available",
    });
    expect(readReceipt(f.store.db, f.actor.id, commandId)).toBeNull();

    const receipt = applyInputCommand({ actor: f.actor, command, transaction: f.store });
    expect(receipt).toMatchObject({ kind: "accepted", result: { kind: "inputScheduled" } });
    if (receipt.kind !== "accepted" || receipt.result.kind !== "inputScheduled")
      throw Error("Input was not accepted");
    const message = readMessage(f.store.db, receipt.result.messageId);
    expect(message?.attachments).toEqual([attachment.reference]);
    expect(f.store.services.attachments.record(attachment.id)?.claim).toMatchObject({
      kind: "claimed",
      address: { kind: "message", commandId, messageId: receipt.result.messageId },
    });
    expect(readReceipt(f.store.db, f.actor.id, commandId)?.receipt).toEqual(receipt);
  } finally {
    await f.close();
  }
}, 60000);

test("an identical claim retry returns its first result", async () => {
  const f = await fixture();
  try {
    const attachment = f.upload(new Uint8Array([3, 2, 1]));
    const commandId = v.parse(CommandIdSchema, crypto.randomUUID());
    const command = f.command(attachment.id, commandId);
    const first = applyInputCommand({ actor: f.actor, command, transaction: f.store });
    const retry = applyInputCommand({ actor: f.actor, command, transaction: f.store });
    expect(retry).toEqual(first);
    expect(
      f.store.db
        .query(
          "SELECT count(*) AS n FROM messages WHERE json_extract(data,'$.text')='message with attachment'",
        )
        .get(),
    ).toEqual({ n: 1 });
    expect(f.store.services.attachments.record(attachment.id)?.claim).toMatchObject({
      kind: "claimed",
      address: { commandId },
    });
  } finally {
    await f.close();
  }
}, 60000);

test("a claimed upload cannot be released", async () => {
  const f = await fixture();
  try {
    const attachment = f.upload(new Uint8Array([4, 4, 4]));
    const command = f.command(attachment.id);
    const receipt = applyInputCommand({ actor: f.actor, command, transaction: f.store });
    expect(receipt.kind).toBe("accepted");
    expect(f.store.services.attachments.release(attachment.id, f.owner, f.now + 2)).toEqual({
      kind: "rejected",
      reason: "invalidState",
    });
    expect(f.store.services.attachments.read(attachment.reference, f.threadId)).not.toBeNull();
  } finally {
    await f.close();
  }
}, 60000);

test("a stale executor grant cannot claim an upload", async () => {
  const f = await fixture();
  try {
    const executorOwner = (attemptId: string) =>
      ownerForUpload({
        id: v.parse(PrincipalIdSchema, "executor-principal"),
        executor: v.parse(ExecutorPrincipalSchema, {
          kind: "executor",
          id: "executor-principal",
          executorInstanceId: "replay",
          threadId: f.threadId,
          attemptId,
        }),
      });
    const oldOwner = executorOwner("old-attempt");
    const bytes = new Uint8Array([5, 5, 5]);
    const id = v.parse(AttachmentIdSchema, crypto.randomUUID());
    const transferId = crypto.randomUUID();
    const upload = f.store.services.attachments.beginUpload({
      id,
      transferId,
      owner: oldOwner,
      target: { kind: "thread", threadId: f.threadId },
      byteLength: bytes.byteLength,
      mediaType: "application/octet-stream",
      now: f.now,
    });
    if (upload.kind !== "opened") throw Error("Upload did not open");
    const completed = f.store.services.attachments.appendChunk(id, transferId, 0, bytes, f.now + 1);
    if (completed.kind !== "accepted" || !completed.attachment)
      throw Error("Upload did not complete");
    const claim = f.store.services.attachments.claim(
      [{ reference: completed.attachment.reference }],
      {
        owner: executorOwner("new-attempt"),
        threadId: f.threadId,
        projectId: f.projectId,
        address: {
          commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
          threadId: f.threadId,
          messageId: v.parse(MessageIdSchema, crypto.randomUUID()),
        },
      },
      f.now + 2,
    );
    expect(claim).toEqual({
      kind: "rejected",
      attachmentId: id,
      reason: "notFound",
    });
    expect(f.store.services.attachments.record(id)?.claim).toEqual({ kind: "available" });
  } finally {
    await f.close();
  }
}, 60000);

test("a first thread message claims its project attachment with thread creation", async () => {
  const f = await fixture();
  try {
    const bytes = new Uint8Array([6, 2, 4]);
    const attachmentId = v.parse(AttachmentIdSchema, crypto.randomUUID());
    const transferId = crypto.randomUUID();
    const opened = f.store.services.attachments.beginUpload({
      id: attachmentId,
      transferId,
      owner: f.owner,
      target: { kind: "project", projectId: f.projectId },
      byteLength: bytes.byteLength,
      mediaType: "application/octet-stream",
      now: f.now,
    });
    if (opened.kind !== "opened") throw Error("Project attachment upload did not open");
    const completed = f.store.services.attachments.appendChunk(
      attachmentId,
      transferId,
      0,
      bytes,
      f.now + 1,
    );
    if (completed.kind !== "accepted" || !completed.attachment)
      throw Error("Project attachment upload did not complete");
    const attachment = completed.attachment;
    const commandId = v.parse(CommandIdSchema, crypto.randomUUID());
    const receipt = acceptFirstInput({
      transaction: f.store,
      verifiedActor: f.actor,
      commandId,
      threadStart: {
        projectId: f.projectId,
        worktreeId: null,
        content: {
          text: "message with project attachment",
          references: [],
          attachments: [attachment.reference],
        },
      },
    });
    expect(receipt).toMatchObject({ kind: "accepted", result: { kind: "threadStarted" } });
    if (receipt.kind !== "accepted" || receipt.result.kind !== "threadStarted")
      throw Error("Thread creation was not accepted");
    expect(readMessage(f.store.db, receipt.result.messageId)?.attachments).toEqual([
      attachment.reference,
    ]);
    expect(f.store.services.attachments.record(attachment.id)?.claim).toMatchObject({
      kind: "claimed",
      address: {
        kind: "message",
        commandId,
        threadId: receipt.result.threadId,
        messageId: receipt.result.messageId,
      },
    });
  } finally {
    await f.close();
  }
}, 60000);

test("an incomplete upload expires at its exclusive deadline and removes its temporary bytes", async () => {
  const f = await fixture();
  try {
    const id = crypto.randomUUID();
    const begun = f.store.services.attachments.beginUpload({
      id: v.parse(AttachmentIdSchema, id),
      transferId: crypto.randomUUID(),
      owner: f.owner,
      target: { kind: "thread", threadId: f.threadId },
      byteLength: 4,
      mediaType: "application/octet-stream",
      now: f.now,
    });
    expect(begun).toEqual({ kind: "opened", offsetBytes: 0 });
    const tempName = f.store.services.attachments.record(id)?.tempName;
    if (!tempName) throw Error("Missing upload temporary file");
    const tempPath = join(f.store.writer.stateDirectory, "attachments", id, tempName);
    expect(existsSync(tempPath)).toBe(true);
    expect(f.store.services.attachments.expire(f.now + 3_599_999)).toBe(0);
    expect(f.store.services.attachments.expire(f.now + 3_600_000)).toBe(1);
    expect(f.store.services.attachments.status(id)).toMatchObject({
      kind: "expired",
      attachmentId: id,
    });
    expect(f.store.services.attachments.record(id)?.tempName).toBeNull();
    expect(existsSync(tempPath)).toBe(false);
  } finally {
    await f.close();
  }
}, 60000);

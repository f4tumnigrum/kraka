// Live cases 6; required groups ["1.", "2.", "3.", "4.", "5.", "6."]
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttachmentIdSchema,
  AttachmentReferenceSchema,
  MessageSchema,
  CommandIdSchema,
  ContentTransferIdSchema,
  binarySource,
  type AttachmentReference,
  type MessageReference,
  type ThreadId,
  SubscriptionIdSchema,
} from "@kraka/protocol";
import { readThread } from "@kraka/environment";
import { ThreadReplica } from "@kraka/client-runtime";
import { accepted } from "../fixtures/common/writer-fixture";
import { openLocalInputs } from "@kraka/client-runtime/sqlite";
import type { OutboxConnection } from "@kraka/client-runtime";
import { toolScenario, type ToolScenario } from "../fixtures/executor/executor-tools-scenario";
import { commandId as id } from "../fixtures/shared/command-id";
import { removeFixtureState } from "../fixtures/shared/replay-process";
import { settled } from "../fixtures/shared/settled";

const png = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p2kAAAAASUVORK5CYII=",
    "base64",
  ),
);

function bytes(length: number) {
  const value = new Uint8Array(length);
  for (let offset = 0; offset < value.length; offset += 65_536)
    crypto.getRandomValues(value.subarray(offset, Math.min(offset + 65_536, value.length)));
  return value;
}

function sha256(value: Uint8Array) {
  return new Bun.CryptoHasher("sha256").update(value).digest("hex");
}

function inputContent(
  text: string,
  attachments: readonly AttachmentReference[] = [],
  references: MessageReference[] = [],
) {
  return { text, references, attachments };
}

type ScenarioDevice = Awaited<ReturnType<ToolScenario["device"]>>;

function cachedMessages(device: ScenarioDevice) {
  return Object.values(device.cache.read().rows)
    .map((entry) => entry.row)
    .flatMap((row) => (row?.objectType === "message" ? [row] : []));
}

function cachedMessage(device: ScenarioDevice, messageId: string) {
  return cachedMessages(device).find(
    (row) => row.objectType === "message" && row.value.id === messageId,
  );
}

function claimCount(f: ToolScenario, commandId: string) {
  return f.read(
    (db) =>
      db
        .query<{ count: number }, [string]>(
          "SELECT count(*) AS count FROM attachments WHERE json_extract(data,'$.claim.address.commandId')=?",
        )
        .get(commandId)?.count ?? 0,
  );
}

async function sendPrefix(input: {
  client: ThreadReplica;
  transferId: string;
  streamId: number;
  prefix: Uint8Array;
}) {
  const sent = Promise.withResolvers<void>();
  let streamId = 0;
  const transferId = v.parse(ContentTransferIdSchema, input.transferId);
  const pull = binarySource({
    epoch: input.client.peer.epoch,
    streamId: input.streamId,
    transferId,
    length: input.prefix.byteLength,
    utf8: input.client.peer.port.utf8,
    read: (offset, length) => input.prefix.subarray(offset, offset + length),
  });
  streamId = input.client.peer.send.open(
    v.parse(SubscriptionIdSchema, transferId),
    pull,
    (frame) => {
      if (
        "payload" in frame &&
        frame.message.offsetBytes + frame.payload.byteLength === input.prefix.byteLength
      )
        input.client.peer.send.finishAfterConsumption(streamId);
    },
    () => sent.resolve(),
    input.streamId,
  );
  if (streamId !== input.streamId) {
    input.client.peer.send.finish(streamId);
    throw Error("Unexpected upload stream");
  }
  input.client.peer.pump();
  await sent.promise;
}

async function uploaded(
  client: ThreadReplica,
  input: { attachmentId?: string; threadId: ThreadId; mediaType: string; bytes: Uint8Array },
) {
  return client.uploadAttachment({
    attachmentId: v.parse(AttachmentIdSchema, input.attachmentId ?? crypto.randomUUID()),
    target: { kind: "thread", threadId: input.threadId },
    mediaType: input.mediaType,
    bytes: input.bytes,
  });
}

test(
  "1. Failed first send (S-THREAD-001)",
  async () =>
    toolScenario(async (f) => {
      const parent = await f.start("resume partial attachment");
      let phone = await f.device("owner", parent.threadId, 3);
      const source = bytes(120_000);
      const attachmentId = v.parse(AttachmentIdSchema, crypto.randomUUID());
      const transferId = v.parse(ContentTransferIdSchema, crypto.randomUUID());
      const opened = accepted(
        await phone.client.rpc("attachment.upload", {
          transferId,
          attachmentId,
          target: { kind: "project", projectId: f.project.id },
          byteLength: source.byteLength,
          mediaType: "application/octet-stream",
          digest: sha256(source),
        }),
        "contentTransferOpened",
      );
      const prefix = source.subarray(0, 32_000);
      await sendPrefix({
        client: phone.client,
        transferId,
        streamId: opened.streamId,
        prefix,
      });
      await f.until("offsetCommitted", {
        attachmentId,
        offsetBytes: prefix.byteLength,
      });
      await phone.close();

      phone = await f.device("owner", parent.threadId, 3);
      const status = accepted(
        await phone.client.rpc("attachment.status", { attachmentId }),
        "attachmentStatus",
      );
      expect(status.status).toMatchObject({ kind: "uploading", offsetBytes: prefix.byteLength });
      const partial = v.parse(AttachmentReferenceSchema, {
        kind: "file",
        id: attachmentId,
        version: "1",
      });
      const failedCommand = id();
      expect(
        await phone.client.rpc(
          "input.send",
          {
            threadId: parent.threadId,
            content: inputContent("file is still uploading", [partial]),
          },
          failedCommand,
        ),
      ).toMatchObject({
        kind: "rejected",
        failure: {
          kind: "attachmentRefused",
          attachmentId,
          reason: "invalidState",
        },
      });
      expect(claimCount(f, failedCommand)).toBe(0);
      expect(
        cachedMessages(phone).some(
          (row) =>
            row.objectType === "message" &&
            row.value.attachments.some((ref) => ref.id === attachmentId),
        ),
      ).toBe(false);

      const complete = await phone.client.uploadAttachment({
        attachmentId,
        target: { kind: "project", projectId: f.project.id },
        mediaType: "application/octet-stream",
        bytes: source,
      });
      expect(complete.digest).toBe(sha256(source));
      const sent = accepted(
        await phone.client.rpc("input.send", {
          threadId: parent.threadId,
          content: inputContent("resumed upload", [complete.reference]),
        }),
        "inputScheduled",
      );
      await phone.close();
      phone = await f.device("owner", parent.threadId, 3);
      const message = cachedMessage(phone, sent.messageId);
      expect(message?.value.attachments).toEqual([complete.reference]);
    }, ""),
  120000,
);

test(
  "2. Definite refusal",
  async () =>
    toolScenario(async (f) => {
      const parent = await f.start("release choices");
      const phone = await f.device("owner", parent.threadId, 3);
      const keep = await uploaded(phone.client, {
        threadId: parent.threadId,
        mediaType: "text/plain",
        bytes: bytes(90),
      });
      const release = await uploaded(phone.client, {
        threadId: parent.threadId,
        mediaType: "image/png",
        bytes: png,
      });

      const keepCommand = id();
      await f.control("refuseInput", { commandId: keepCommand });
      expect(
        await phone.client.rpc(
          "input.send",
          { threadId: parent.threadId, content: inputContent("retry this", [keep.reference]) },
          keepCommand,
        ),
      ).toMatchObject({ kind: "rejected", failure: { kind: "invalidState" } });
      expect(claimCount(f, keepCommand)).toBe(0);
      expect(
        cachedMessages(phone).some(
          (row) =>
            row.objectType === "message" && row.value.attachments.some((ref) => ref.id === keep.id),
        ),
      ).toBe(false);
      expect(
        accepted(
          await phone.client.rpc("input.send", {
            threadId: parent.threadId,
            content: inputContent("corrected send", [keep.reference]),
          }),
          "inputScheduled",
        ).messageId,
      ).toBeTruthy();

      const releaseCommand = id();
      await f.control("refuseInput", { commandId: releaseCommand });
      expect(
        await phone.client.rpc(
          "input.send",
          { threadId: parent.threadId, content: inputContent("release this", [release.reference]) },
          releaseCommand,
        ),
      ).toMatchObject({ kind: "rejected", failure: { kind: "invalidState" } });
      expect(claimCount(f, releaseCommand)).toBe(0);
      expect(
        accepted(
          await phone.client.rpc("attachment.release", { attachmentId: release.id }),
          "attachmentReleased",
        ).attachmentId,
      ).toBe(release.id);
      expect(
        accepted(
          await phone.client.rpc("attachment.status", { attachmentId: release.id }),
          "attachmentStatus",
        ).status,
      ).toMatchObject({ kind: "released", attachmentId: release.id });
    }),
  120000,
);

test(
  "3. Lost receipt and replaced source",
  async () =>
    toolScenario(async (f) => {
      const parent = await f.start("lost receipt and immutable bytes");
      const phone = await f.device("owner", parent.threadId, 3);
      const sourceDirectory = mkdtempSync(join(tmpdir(), "kraka-attachment-source-"));
      const local = openLocalInputs(join(sourceDirectory, "outbox.sqlite"));
      try {
        const filePath = join(sourceDirectory, "source.bin");
        const imagePath = join(sourceDirectory, "source.png");
        const file = bytes(240_000);
        writeFileSync(filePath, file);
        writeFileSync(imagePath, png);
        const savedFile = await uploaded(phone.client, {
          threadId: parent.threadId,
          mediaType: "application/octet-stream",
          bytes: readFileSync(filePath),
        });
        const savedImage = await uploaded(phone.client, {
          threadId: parent.threadId,
          mediaType: "image/png",
          bytes: readFileSync(imagePath),
        });
        writeFileSync(filePath, bytes(240_000));
        writeFileSync(imagePath, new Uint8Array([9, 9, 9]));

        const scope = {
          environmentId: phone.client.hello.identity.id,
          principalId: phone.principal,
          threadId: parent.threadId,
        };
        const refs = [savedFile.reference, savedImage.reference];
        const draft = await local.outbox.saveDraft(scope, "file and screenshot", {
          references: [],
          attachments: refs,
        });
        const { commandId } = await local.outbox.queueInput(scope, draft.revision);
        const connection = (dev: ScenarioDevice): OutboxConnection => ({
          writable: () => dev.client.peer.epoch,
          installed: async (_, messageId) =>
            !!cachedMessage(dev, v.parse(MessageSchema.entries.id, messageId)),
          send: async (intent) => ({
            principalId: dev.principal,
            ...(await dev.client.submitInput(intent, () => true)),
          }),
        });
        await f.control("dropReceipt", { commandId });
        const send = local.outbox.flushHead(scope, connection(phone)).then(
          () => false,
          () => true,
        );
        const committed = await f.until("claimCommitted", { commandId });
        if (!committed.messageId) throw Error("Missing committed message");
        expect(committed.references).toHaveLength(2);
        expect(claimCount(f, commandId)).toBe(2);
        await phone.close();
        expect(await send).toBe(true);
        const retriedByOwner = await f.device("owner", parent.threadId, 3);
        expect(await local.outbox.flushHead(scope, connection(retriedByOwner))).toEqual({
          kind: "settled",
        });
        expect(
          (await local.outbox.inspect(scope)).receipts.bindings[
            v.parse(CommandIdSchema, commandId)
          ],
        ).toBe(v.parse(MessageSchema.entries.id, committed.messageId));
        const other = await f.device("mobile", parent.threadId, 3);
        const head = other.heads.at(-1);
        if (!head) throw Error("Fresh device has no installed thread head");
        await other.client.history(head, null, () => true);
        const message = cachedMessage(
          other,
          v.parse(MessageSchema.entries.id, committed.messageId),
        );
        expect(message?.value.attachments).toEqual([savedFile.reference, savedImage.reference]);
        expect(claimCount(f, commandId)).toBe(2);
        expect(
          await retriedByOwner.client.downloadAttachment({
            threadId: parent.threadId,
            source: { kind: "attachment", attachment: savedFile.reference },
          }),
        ).toEqual(file);
        expect(
          await retriedByOwner.client.downloadAttachment({
            threadId: parent.threadId,
            source: { kind: "attachment", attachment: savedImage.reference },
          }),
        ).toEqual(png);
        for (const saved of [savedFile, savedImage]) {
          expect(
            f.read(
              (db) =>
                db
                  .query<{ count: number }, [string, string]>(
                    "SELECT count(*) AS count FROM attachments WHERE id=? AND json_extract(data,'$.claim.address.commandId')=?",
                  )
                  .get(saved.id, commandId)?.count,
            ),
          ).toBe(1);
        }
        expect(
          await other.client.downloadAttachment({
            threadId: parent.threadId,
            source: { kind: "attachment", attachment: savedFile.reference },
          }),
        ).toEqual(file);
        expect(
          await other.client.downloadAttachment({
            threadId: parent.threadId,
            source: { kind: "attachment", attachment: savedImage.reference },
          }),
        ).toEqual(png);
      } finally {
        local.close();
        await removeFixtureState(sourceDirectory);
      }
    }),
  150000,
);

test(
  "4. Answer from another device (J-3.6)",
  async () =>
    toolScenario(async (f) => {
      const parent = await f.start("keyed answer attachment");
      const phone = await f.device("mobile", parent.threadId, 3);
      await f.control("question", { attempt: parent.attemptId, text: "" });
      const readQuestion = () =>
        Object.values(phone.cache.read().rows)
          .map((entry) => entry.row)
          .find(
            (row) =>
              row?.objectType === "todoRequest" &&
              row.value.body.kind === "question" &&
              row.value.state.kind === "open",
          );
      await phone.until(() => !!readQuestion(), "open keyed question installed on phone");
      const row = readQuestion();
      if (row?.objectType !== "todoRequest") throw Error("Question missing from phone session");
      const owner = await f.device("owner", parent.threadId, 3);
      const image = await uploaded(owner.client, {
        threadId: parent.threadId,
        mediaType: "image/png",
        bytes: png,
      });
      const target = { threadId: parent.threadId, todoRequestId: row.value.id };
      await owner.client
        .rpc("todo.answer", {
          ...target,
          answers: [
            {
              questionKey: "title",
              answer: "answered from another device",
              attachments: [image.reference],
            },
          ],
        })
        .then((receipt) => accepted(receipt, "todoAnswerStored"));
      await phone.until(() => {
        const current = Object.values(phone.cache.read().rows)
          .map((entry) => entry.row)
          .find((value) => value?.objectType === "todoRequest" && value.value.id === row.value.id);
        return current?.objectType === "todoRequest" && current.value.state.kind === "answered";
      }, "answered question installed");
      const answered = Object.values(phone.cache.read().rows)
        .map((entry) => entry.row)
        .find((value) => value?.objectType === "todoRequest" && value.value.id === row.value.id);
      if (answered?.objectType !== "todoRequest" || answered.value.state.kind !== "answered")
        throw Error("Resolved question state was not installed");
      expect(answered.value.state.answer).toMatchObject({
        authorId: owner.principal,
        deviceId: owner.deviceId,
        content: { kind: "message" },
      });
      expect(answered.value.state.answer.at).toBeGreaterThan(0);
      const record = accepted(await phone.client.rpc("todo.readAnswer", target), "todoAnswerRead");
      expect(record).toMatchObject({
        messageId:
          answered.value.state.answer.content.kind === "message"
            ? answered.value.state.answer.content.messageId
            : "",
        authorId: owner.principal,
        deviceId: owner.deviceId,
        content: {
          kind: "question",
          answers: [
            {
              questionKey: "title",
              answer: "answered from another device",
              attachments: [image.reference],
            },
          ],
        },
      });

      await phone.close();
      const reopened = await f.device("mobile", parent.threadId, 3);
      const reopenedAnswer = accepted(
        await reopened.client.rpc("todo.readAnswer", target),
        "todoAnswerRead",
      );
      if (reopenedAnswer.content.kind !== "question") throw Error("Keyed answer missing");
      const refs = reopenedAnswer.content.answers.find(
        (answer) => answer.questionKey === "title",
      )?.attachments;
      expect(refs).toEqual([image.reference]);
      expect(
        await reopened.client.downloadAttachment({
          threadId: parent.threadId,
          source: { kind: "attachment", attachment: image.reference },
        }),
      ).toEqual(png);
    }),
  120000,
);

test(
  "5. Moved mention (S-THREAD-039)",
  async () =>
    toolScenario(async (f) => {
      const parent = await f.start("workspace asset mention");
      const phone = await f.device("owner", parent.threadId, 3);
      const sourceDirectory = join(f.cwd, "assets");
      const oldPath = join(sourceDirectory, "source.bin");
      const newPath = join(sourceDirectory, "moved.bin");
      const original = bytes(700);
      const replaced = bytes(800);
      mkdirSync(sourceDirectory, { recursive: true });
      writeFileSync(oldPath, original);
      try {
        const saved = await uploaded(phone.client, {
          threadId: parent.threadId,
          mediaType: "application/octet-stream",
          bytes: readFileSync(oldPath),
        });
        await phone.client
          .rpc("input.send", {
            threadId: parent.threadId,
            content: inputContent(
              "original mention",
              [saved.reference],
              [{ kind: "mention", path: "assets/source.bin", availability: "available" }],
            ),
          })
          .then((receipt) => accepted(receipt, "inputScheduled"));
        writeFileSync(oldPath, replaced);
        renameSync(oldPath, newPath);
        const thread = f.read((db) => readThread(db, parent.threadId));
        if (!thread?.directory) throw Error("Thread directory binding missing");
        const source = {
          kind: "workspaceAsset" as const,
          binding: thread.directory,
          generation: thread.directory.generation,
          path: "assets/moved.bin",
        };
        await phone.client
          .rpc("input.send", {
            threadId: parent.threadId,
            content: inputContent(
              "updated mention",
              [],
              [{ kind: "mention", path: "assets/moved.bin", availability: "available" }],
            ),
          })
          .then((receipt) => accepted(receipt, "inputScheduled"));
        expect(
          await phone.client.downloadAttachment({ threadId: parent.threadId, source }),
        ).toEqual(replaced);
        expect(
          await settled(
            phone.client.downloadAttachment({
              threadId: parent.threadId,
              source: { ...source, path: "assets/source.bin" },
            }),
          ),
        ).toThrow("notFound");
        await phone.client
          .rpc("input.send", {
            threadId: parent.threadId,
            content: inputContent(
              "missing old mention",
              [],
              [{ kind: "mention", path: "assets/source.bin", availability: "unavailable" }],
            ),
          })
          .then((receipt) => accepted(receipt, "inputScheduled"));
        await phone.until(
          () => cachedMessages(phone).some((row) => row.value.text === "missing old mention"),
          "missing mention installed",
        );
        const mentions = cachedMessages(phone)
          .flatMap((message) => message.value.references)
          .filter(
            (reference): reference is Extract<typeof reference, { kind: "mention" }> =>
              reference.kind === "mention",
          );
        expect(mentions).toContainEqual({
          kind: "mention",
          path: "assets/moved.bin",
          availability: "available",
        });
        expect(mentions).toContainEqual({
          kind: "mention",
          path: "assets/source.bin",
          availability: "unavailable",
        });
        expect(
          await phone.client.downloadAttachment({
            threadId: parent.threadId,
            source: { kind: "attachment", attachment: saved.reference },
          }),
        ).toEqual(original);
      } finally {
        await removeFixtureState(sourceDirectory);
      }
    }),
  120000,
);

test(
  "6. Ownership and expiry",
  async () =>
    toolScenario(async (f) => {
      const parent = await f.start("executor-owned uploads");
      const executor = await f.executorSocket(parent.attemptId, parent.threadId, 3);
      const keepBytes = bytes(1_200);
      const keep = await uploaded(executor.client, {
        threadId: parent.threadId,
        mediaType: "application/octet-stream",
        bytes: keepBytes,
      });
      const release = await uploaded(executor.client, {
        threadId: parent.threadId,
        mediaType: "image/png",
        bytes: png,
      });
      const firstSend = accepted(
        await executor.client.rpc("input.send", {
          threadId: parent.threadId,
          content: inputContent("executor message", [keep.reference]),
        }),
        "inputScheduled",
      );
      await executor.client
        .rpc("attachment.release", { attachmentId: release.id })
        .then((receipt) => accepted(receipt, "attachmentReleased"));

      const incompleteId = crypto.randomUUID();
      const incomplete = accepted(
        await f.callTool(parent.attemptId, "prepareAttachment", {
          transferId: crypto.randomUUID(),
          attachmentId: incompleteId,
          target: { kind: "thread", threadId: parent.threadId },
          byteLength: 50,
          mediaType: "application/octet-stream",
        }),
        "contentTransferOpened",
      );
      expect(incomplete.offsetBytes).toBe(0);
      const unclaimed = await uploaded(executor.client, {
        threadId: parent.threadId,
        mediaType: "application/octet-stream",
        bytes: bytes(2_000),
      });
      const partialExpiry = f.read(
        (db) =>
          db
            .query<{ expiresAt: number }, [string]>(
              "SELECT json_extract(data,'$.expiresAt') AS expiresAt FROM attachments WHERE id=?",
            )
            .get(incompleteId)?.expiresAt,
      );
      const completeExpiry = f.read(
        (db) =>
          db
            .query<{ expiresAt: number }, [string]>(
              "SELECT json_extract(data,'$.expiresAt') AS expiresAt FROM attachments WHERE id=?",
            )
            .get(unclaimed.id)?.expiresAt,
      );
      if (partialExpiry === undefined || completeExpiry === undefined)
        throw Error("Missing attachment deadlines");

      await f.control("finish", { attempt: parent.attemptId, text: "finish owner attempt" });
      await f.until("start", { attempt: firstSend.attemptId });
      const newer = await f.executorSocket(firstSend.attemptId, parent.threadId, 3);
      expect(
        await newer.client.rpc("input.send", {
          threadId: parent.threadId,
          content: inputContent("stale claim", [keep.reference]),
        }),
      ).toMatchObject({
        kind: "rejected",
        failure: { kind: "attachmentRefused", attachmentId: keep.id },
      });
      expect(await newer.client.rpc("attachment.release", { attachmentId: keep.id })).toMatchObject(
        { kind: "rejected" },
      );
      expect(
        await newer.client.rpc("input.send", {
          threadId: parent.threadId,
          content: inputContent("released claim", [release.reference]),
        }),
      ).toMatchObject({ kind: "rejected" });
      expect(
        await newer.client.rpc("attachment.release", { attachmentId: release.id }),
      ).toMatchObject({ kind: "rejected" });

      const original = f.read((db) =>
        db
          .query<{ data: string }, [string]>("SELECT data FROM attachments WHERE id=?")
          .get(keep.id),
      );
      if (!original) throw Error("Missing original upload owner record");
      expect(JSON.parse(original.data)).toMatchObject({
        owner: { kind: "executor", attemptId: parent.attemptId },
        claim: { kind: "claimed" },
      });
      await f.control("advanceClock", { at: partialExpiry });
      await f.until("sweepFinished", { at: partialExpiry });
      expect(
        f.read(
          (db) =>
            db
              .query<{ status: string }, [string]>(
                "SELECT json_extract(data,'$.status') AS status FROM attachments WHERE id=?",
              )
              .get(incompleteId)?.status,
        ),
      ).toBe("expired");
      expect(
        f.read(
          (db) =>
            db
              .query<{ claim: string }, [string]>(
                "SELECT json_extract(data,'$.claim.kind') AS claim FROM attachments WHERE id=?",
              )
              .get(unclaimed.id)?.claim,
        ),
      ).toBe("available");
      const reader = await f.device("owner", parent.threadId, 3);
      expect(
        await reader.client.downloadAttachment({
          threadId: parent.threadId,
          source: { kind: "attachment", attachment: keep.reference },
        }),
      ).toEqual(keepBytes);

      await f.control("advanceClock", { at: completeExpiry });
      await f.until("sweepFinished", { at: completeExpiry });
      expect(
        f.read(
          (db) =>
            db
              .query<{ claim: string }, [string]>(
                "SELECT json_extract(data,'$.claim.kind') AS claim FROM attachments WHERE id=?",
              )
              .get(unclaimed.id)?.claim,
        ),
      ).toBe("expired");
      expect(
        f.read(
          (db) =>
            db
              .query<{ claim: string }, [string]>(
                "SELECT json_extract(data,'$.claim.kind') AS claim FROM attachments WHERE id=?",
              )
              .get(keep.id)?.claim,
        ),
      ).toBe("claimed");
      expect(
        await reader.client.downloadAttachment({
          threadId: parent.threadId,
          source: { kind: "attachment", attachment: keep.reference },
        }),
      ).toEqual(keepBytes);
      await newer.close();
    }),
  180000,
);

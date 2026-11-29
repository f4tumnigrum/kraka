import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttachmentClaimStateSchema,
  AttachmentDigestSchema,
  AttachmentOwnerSchema,
  AttachmentTargetSchema,
  AttachmentUploadStatusSchema,
  AttachmentIdSchema,
  AttachmentReferenceSchema,
  MAX_ATTACHMENT_BYTES,
  MAX_MESSAGE_ATTACHMENT_BYTES,
  ObjectVersionSchema,
  TodoRequestIdSchema,
  UNCLAIMED_ATTACHMENT_LIFETIME_MS,
  INCOMPLETE_ATTACHMENT_IDLE_MS,
  UploadedAttachmentSchema,
  type AttachmentClaimAddress,
  type AttachmentOwner,
  type AttachmentTarget,
  type AttachmentUploadStatus,
  type UploadedAttachment,
} from "@kraka/protocol";
import type { LocalActor } from "./command-receipts";
import type { FirstSendStore } from "./first-send-store";

const storedUploadSchema = v.strictObject({
  id: AttachmentIdSchema,
  reference: AttachmentReferenceSchema,
  owner: AttachmentOwnerSchema,
  target: AttachmentTargetSchema,
  mediaType: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
  byteLength: v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(MAX_ATTACHMENT_BYTES)),
  expectedDigest: v.nullable(AttachmentDigestSchema),
  digest: v.nullable(AttachmentDigestSchema),
  version: ObjectVersionSchema,
  transferId: v.nullable(v.string()),
  offsetBytes: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  lastProgressAt: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  tempName: v.nullable(v.string()),
  status: v.picklist(["uploading", "complete", "released", "expired"]),
  expiresAt: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  claim: v.nullable(AttachmentClaimStateSchema),
});
type StoredUpload = v.InferOutput<typeof storedUploadSchema>;

const claimReferenceSchema = v.strictObject({
  reference: AttachmentReferenceSchema,
  questionKey: v.optional(v.pipe(v.string(), v.minLength(1), v.maxLength(256))),
});
type ClaimReference = v.InferOutput<typeof claimReferenceSchema>;
export type AttachmentObservation =
  | { kind: "offsetCommitted"; attachmentId: string; offsetBytes: number }
  | { kind: "sweepFinished"; at: number; expired: number };

export type BeginAttachmentUpload = {
  id: UploadedAttachment["id"];
  transferId: string;
  owner: AttachmentOwner;
  target: AttachmentTarget;
  byteLength: number;
  mediaType: string;
  digest?: string;
  now: number;
};
export type BeginAttachmentUploadResult =
  | { kind: "opened"; offsetBytes: number }
  | { kind: "complete"; attachment: UploadedAttachment }
  | { kind: "rejected"; reason: "idConflict" | "expired" | "invalidState" | "sizeMismatch" };
export type AppendAttachmentChunkResult =
  | { kind: "accepted"; offsetBytes: number; attachment?: UploadedAttachment }
  | { kind: "rejected"; reason: "expired" | "idConflict" | "invalidState" | "sizeMismatch" };
export type ClaimAttachmentsResult =
  | { kind: "claimed" }
  | {
      kind: "rejected";
      attachmentId: UploadedAttachment["id"];
      reason: "expired" | "idConflict" | "invalidState" | "notFound";
    };

function hash(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

function attachmentKind(mediaType: string): UploadedAttachment["reference"]["kind"] {
  if (mediaType.startsWith("image/")) return "image";
  if (mediaType.startsWith("text/")) return "text";
  return "file";
}

function safeId(id: string) {
  return /^[A-Za-z0-9_-]{1,128}$/.test(id) && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(id);
}

function diskKey(id: string) {
  return /^[a-f0-9-]{36}$/.test(id) ? id : "id-" + hash(Buffer.from(id));
}

function targetMatchesThread(target: AttachmentTarget, threadId: string, projectId: string) {
  return target.kind === "thread" ? target.threadId === threadId : target.projectId === projectId;
}

export class AttachmentStore {
  private readonly root: string;
  onChange: (() => void) | undefined;
  observer: ((event: AttachmentObservation) => void) | undefined;
  clock: () => number = Date.now;

  constructor(private readonly store: FirstSendStore) {
    this.root = join(store.writer.stateDirectory, "attachments");
    this.ensureDirectory(this.root);
  }

  private ensureDirectory(path: string) {
    mkdirSync(path, { recursive: true, mode: 0o700 });
    if (!lstatSync(path).isDirectory() || realpathSync.native(path) !== path)
      throw Error("Invalid attachment directory");
  }

  private directory(id: string) {
    const path = join(this.root, diskKey(id));
    this.ensureDirectory(path);
    return path;
  }

  private temporaryPath(row: StoredUpload) {
    if (!row.tempName || !/^[0-9a-f-]{36}\.tmp$/.test(row.tempName))
      throw Error("Invalid attachment temporary name");
    return join(this.directory(row.id), row.tempName);
  }

  private finalPath(row: StoredUpload) {
    return join(this.directory(row.id), row.version);
  }

  private readStored(id: string) {
    const row = this.store.db
      .query<{ data: string }, [string]>("SELECT data FROM attachments WHERE id=?")
      .get(id);
    return row ? v.parse(storedUploadSchema, JSON.parse(row.data)) : null;
  }

  private save(row: StoredUpload) {
    this.store.db.run("UPDATE attachments SET data=? WHERE id=?", [JSON.stringify(row), row.id]);
    this.onChange?.();
  }

  private publicAttachment(row: StoredUpload): UploadedAttachment {
    if (!row.digest || row.status !== "complete" || !row.claim)
      throw Error("Incomplete attachment has no public record");
    return v.parse(UploadedAttachmentSchema, {
      id: row.id,
      reference: row.reference,
      owner: row.owner,
      target: row.target,
      mediaType: row.mediaType,
      byteLength: row.byteLength,
      digest: row.digest,
      version: row.version,
      expiresAt: row.expiresAt,
      claim: row.claim,
    });
  }

  private statusFor(row: StoredUpload): AttachmentUploadStatus {
    if (
      (row.status === "uploading" ||
        (row.status === "complete" && row.claim?.kind === "available")) &&
      this.clock() >= row.expiresAt
    )
      return v.parse(AttachmentUploadStatusSchema, {
        kind: "expired",
        attachmentId: row.id,
        offsetBytes: row.offsetBytes,
        at: row.expiresAt,
      });
    if (row.status === "uploading")
      return v.parse(AttachmentUploadStatusSchema, {
        kind: "uploading",
        attachmentId: row.id,
        target: row.target,
        mediaType: row.mediaType,
        byteLength: row.byteLength,
        offsetBytes: row.offsetBytes,
        expiresAt: row.expiresAt,
      });
    if (row.status === "released" || (row.status === "expired" && !row.digest))
      return v.parse(AttachmentUploadStatusSchema, {
        kind: row.status,
        attachmentId: row.id,
        offsetBytes: row.offsetBytes,
        at: row.expiresAt,
      });
    return v.parse(AttachmentUploadStatusSchema, {
      kind: "complete",
      attachment: this.publicAttachment(row),
    });
  }

  beginUpload(input: BeginAttachmentUpload): BeginAttachmentUploadResult {
    const id = v.parse(AttachmentIdSchema, input.id);
    const owner = v.parse(AttachmentOwnerSchema, input.owner);
    const target = v.parse(AttachmentTargetSchema, input.target);
    const byteLength = v.pipe(
      v.number(),
      v.safeInteger(),
      v.minValue(0),
      v.maxValue(MAX_ATTACHMENT_BYTES),
    );
    if (!v.is(byteLength, input.byteLength)) return { kind: "rejected", reason: "sizeMismatch" };
    const parsedLength = input.byteLength;
    const mediaType = v.parse(
      v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
      input.mediaType,
    );
    const expectedDigest = input.digest ? v.parse(AttachmentDigestSchema, input.digest) : null;

    const transferId = v.parse(v.string(), input.transferId);
    const current = this.readStored(id);
    if (current) {
      if (
        !Bun.deepEquals(current.owner, owner) ||
        !Bun.deepEquals(current.target, target) ||
        current.byteLength !== parsedLength ||
        current.mediaType !== mediaType ||
        (current.status === "complete" ? current.digest : current.expectedDigest) !== expectedDigest
      )
        return { kind: "rejected", reason: "idConflict" };
      if (current.claim?.kind === "expired") return { kind: "rejected", reason: "expired" };
      if (current.status === "complete") {
        if (expectedDigest === null || expectedDigest !== current.digest)
          return { kind: "rejected", reason: "idConflict" };
        return { kind: "complete", attachment: this.publicAttachment(current) };
      }
      if (current.status === "expired") return { kind: "rejected", reason: "expired" };
      if (current.status === "released") return { kind: "rejected", reason: "invalidState" };
      if (input.now >= current.expiresAt)
        return { kind: "rejected", reason: "expired" };
      current.transferId = transferId;
      this.save(current);
      if (parsedLength === current.offsetBytes) {
        const complete = this.completeUpload(id, transferId, input.now);
        return complete.kind === "complete"
          ? { kind: "complete", attachment: complete.attachment }
          : { kind: "rejected", reason: complete.reason };
      }
      return { kind: "opened", offsetBytes: current.offsetBytes };
    }

    const directory = this.directory(id);
    const tempName = `${crypto.randomUUID()}.tmp`;
    const path = join(directory, tempName);
    const fd = openSync(path, "wx", 0o600);
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    this.syncDirectory(directory);
    const version = v.parse(ObjectVersionSchema, "1");
    const reference = v.parse(AttachmentReferenceSchema, {
      kind: attachmentKind(mediaType),
      id,
      version,
    });
    const row = v.parse(storedUploadSchema, {
      id,
      reference,
      owner,
      target,
      mediaType,
      byteLength: parsedLength,
      expectedDigest,
      digest: null,
      version,
      transferId,
      offsetBytes: 0,
      lastProgressAt: input.now,
      tempName,
      status: "uploading",
      expiresAt: input.now + INCOMPLETE_ATTACHMENT_IDLE_MS,
      claim: null,
    });
    try {
      this.store.db.run("INSERT INTO attachments(id,data) VALUES(?,?)", [id, JSON.stringify(row)]);
    } catch (error) {
      unlinkSync(path);
      throw error;
    }
    this.onChange?.();
    if (parsedLength === 0) {
      const complete = this.completeUpload(id, transferId, input.now);
      return complete.kind === "complete"
        ? { kind: "complete", attachment: complete.attachment }
        : { kind: "rejected", reason: complete.reason };
    }
    return { kind: "opened", offsetBytes: 0 };
  }

  appendChunk(
    id: string,
    transferId: string,
    offsetBytes: number,
    payload: Uint8Array,
    now: number,
  ): AppendAttachmentChunkResult {
    const row = this.readStored(id);
    if (!row || row.status !== "uploading") return { kind: "rejected", reason: "invalidState" };
    if (now >= row.expiresAt) return { kind: "rejected", reason: "invalidState" };
    if (row.transferId !== transferId) return { kind: "rejected", reason: "idConflict" };
    if (row.offsetBytes !== offsetBytes) return { kind: "rejected", reason: "invalidState" };
    if (
      payload.byteLength < 1 ||
      !Number.isSafeInteger(payload.byteLength) ||
      offsetBytes + payload.byteLength > row.byteLength
    )
      return { kind: "rejected", reason: "sizeMismatch" };
    const fd = openSync(this.temporaryPath(row), "r+");
    try {
      let written = 0;
      while (written < payload.byteLength)
        written += writeSync(
          fd,
          payload,
          written,
          payload.byteLength - written,
          offsetBytes + written,
        );
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    row.offsetBytes += payload.byteLength;
    row.lastProgressAt = now;
    row.expiresAt = now + INCOMPLETE_ATTACHMENT_IDLE_MS;
    this.save(row);
    this.observer?.({ kind: "offsetCommitted", attachmentId: id, offsetBytes: row.offsetBytes });
    if (row.offsetBytes < row.byteLength) return { kind: "accepted", offsetBytes: row.offsetBytes };
    const complete = this.completeUpload(id, transferId, now);
    return complete.kind === "complete"
      ? { kind: "accepted", offsetBytes: row.offsetBytes, attachment: complete.attachment }
      : { kind: "rejected", reason: complete.reason };
  }

  completeUpload(id: string, transferId: string, now: number) {
    const current = this.readStored(id);
    if (!current) return { kind: "rejected" as const, reason: "invalidState" as const };
    if (current.status === "complete")
      return { kind: "complete" as const, attachment: this.publicAttachment(current) };
    if (current.status !== "uploading" || current.transferId !== transferId)
      return { kind: "rejected" as const, reason: "idConflict" as const };
    if (now >= current.expiresAt)
      return { kind: "rejected" as const, reason: "expired" as const };
    if (current.offsetBytes !== current.byteLength)
      return { kind: "rejected" as const, reason: "invalidState" as const };

    const temporary = current.tempName ? this.temporaryPath(current) : null;
    const final = this.finalPath(current);
    const source =
      temporary && existsSync(temporary) ? temporary : existsSync(final) ? final : null;
    if (!source) return { kind: "rejected" as const, reason: "invalidState" as const };
    const bytes = readFileSync(source);
    if (bytes.byteLength !== current.byteLength)
      return { kind: "rejected" as const, reason: "sizeMismatch" as const };
    const digest = v.parse(AttachmentDigestSchema, hash(bytes));
    if (current.expectedDigest && digest !== current.expectedDigest) {
      current.status = "released";
      current.transferId = null;
      current.expiresAt = now;
      this.save(current);
      return { kind: "rejected" as const, reason: "idConflict" as const };
    }
    if (source === temporary) {
      if (existsSync(final)) {
        const existing = readFileSync(final);
        if (existing.byteLength !== current.byteLength || hash(existing) !== digest)
          return { kind: "rejected" as const, reason: "idConflict" as const };
        unlinkSync(temporary);
      } else renameSync(temporary, final);
      this.syncDirectory(this.directory(current.id));
    }
    current.status = "complete";
    current.digest = digest;
    current.transferId = null;
    current.tempName = null;
    current.lastProgressAt = now;
    current.expiresAt = now + UNCLAIMED_ATTACHMENT_LIFETIME_MS;
    current.claim = { kind: "available" };
    this.save(current);
    return { kind: "complete" as const, attachment: this.publicAttachment(current) };
  }

  status(id: string): AttachmentUploadStatus | null {
    const row = this.readStored(id);
    return row ? this.statusFor(row) : null;
  }

  record(id: string) {
    return this.readStored(id);
  }

  prepareClaim(
    references: readonly ClaimReference[],
    input: {
      owner: AttachmentOwner;
      threadId: string;
      projectId: string;
      address: Omit<Extract<AttachmentClaimAddress, { kind: "message" }>, "kind">;
      todoRequestId?: v.InferOutput<typeof TodoRequestIdSchema>;
    },
    now: number,
  ): Extract<ClaimAttachmentsResult, { kind: "rejected" }> | { kind: "ready"; commit(): void } {
    const claims = new Map<string, StoredUpload>();
    let total = 0;
    for (const { reference, questionKey } of references) {
      const attachmentId = reference.id;
      const refuse = (reason: Extract<ClaimAttachmentsResult, { kind: "rejected" }>["reason"]) =>
        ({ kind: "rejected", attachmentId, reason }) as const;
      if (claims.has(attachmentId)) return refuse("idConflict");
      const row = this.readStored(attachmentId);
      if (
        !row ||
        !Bun.deepEquals(row.owner, input.owner) ||
        !targetMatchesThread(row.target, input.threadId, input.projectId)
      )
        return refuse("notFound");
      if (
        row.status === "expired" ||
        row.claim?.kind === "expired" ||
        (row.claim?.kind === "available" && now >= row.expiresAt)
      )
        return refuse("expired");
      if (
        row.status !== "complete" ||
        row.claim?.kind !== "available" ||
        !Bun.deepEquals(row.reference, reference)
      )
        return refuse("invalidState");
      total += row.byteLength;
      if (total > MAX_MESSAGE_ATTACHMENT_BYTES) return refuse("invalidState");
      let address: AttachmentClaimAddress = { kind: "message", ...input.address };
      if (input.todoRequestId) {
        if (!questionKey) return refuse("invalidState");
        address = {
          kind: "answer",
          ...input.address,
          questionKey,
          todoRequestId: input.todoRequestId,
        };
      }
      row.claim = { kind: "claimed", address };
      claims.set(attachmentId, row);
    }
    return {
      kind: "ready",
      commit: () => {
        for (const row of claims.values()) this.save(row);
      },
    };
  }

  claim(...args: Parameters<AttachmentStore["prepareClaim"]>): ClaimAttachmentsResult {
    return this.store.db.transaction((): ClaimAttachmentsResult => {
      const prepared = this.prepareClaim(...args);
      if (prepared.kind === "rejected") return prepared;
      prepared.commit();
      return { kind: "claimed" };
    })();
  }

  release(id: string, owner: AttachmentOwner, now: number) {
    const row = this.readStored(id);
    if (!row) return { kind: "rejected" as const, reason: "notFound" as const };
    if (!Bun.deepEquals(row.owner, owner))
      return { kind: "rejected" as const, reason: "invalidState" as const };
    if (
      (row.status === "uploading" && now >= row.expiresAt) ||
      (row.status === "complete" && row.claim?.kind === "available" && now >= row.expiresAt)
    ) {
      return { kind: "rejected" as const, reason: "expired" as const };
    }
    if (row.status === "complete" && row.claim?.kind === "claimed")
      return { kind: "rejected" as const, reason: "invalidState" as const };
    if (row.status === "expired" || (row.claim?.kind === "expired" && row.status === "complete"))
      return { kind: "rejected" as const, reason: "expired" as const };
    if (row.status === "released") return { kind: "released" as const };
    row.status = "released";
    row.claim = { kind: "released", releasedAt: now };
    row.transferId = null;
    row.expiresAt = now;
    this.save(row);
    return { kind: "released" as const };
  }

  read(reference: UploadedAttachment["reference"], threadId: string) {
    const row = this.readStored(reference.id);
    if (
      !row ||
      row.status !== "complete" ||
      !row.claim ||
      row.claim.kind !== "claimed" ||
      row.claim.address.threadId !== threadId ||
      !Bun.deepEquals(row.reference, reference)
    )
      return null;
    return { attachment: this.publicAttachment(row), path: this.finalPath(row) };
  }

  expire(now: number) {
    let expired = 0;
    const rows = this.store.db
      .query<{ data: string }, []>("SELECT data FROM attachments")
      .all()
      .map(({ data }) => v.parse(storedUploadSchema, JSON.parse(data)));
    for (const row of rows) {
      if (row.status === "uploading" && now >= row.expiresAt) {
        const path = row.tempName ? this.temporaryPath(row) : null;
        row.status = "expired";
        row.transferId = null;
        this.save(row);
        if (path) rmSync(path, { force: true });
        row.tempName = null;
        this.save(row);
        expired++;
      } else if (
        row.status === "complete" &&
        row.claim?.kind === "available" &&
        now >= row.expiresAt
      ) {
        row.claim = { kind: "expired", expiredAt: now };
        this.save(row);
        rmSync(this.finalPath(row), { force: true });
        expired++;
      } else if (row.status === "released" || row.claim?.kind === "expired") {
        if (row.status === "released" && row.tempName)
          rmSync(this.temporaryPath(row), { force: true });
        rmSync(this.finalPath(row), { force: true });
        if (row.tempName) {
          row.tempName = null;
          this.save(row);
        }
      }
    }
    this.observer?.({ kind: "sweepFinished", at: now, expired });
    return expired;
  }

  nextExpiry() {
    const rows = this.store.db
      .query<{ data: string }, []>("SELECT data FROM attachments")
      .all()
      .map(({ data }) => v.parse(storedUploadSchema, JSON.parse(data)));
    return rows.reduce((next, row) => {
      if (
        row.status === "uploading" ||
        (row.status === "complete" && row.claim?.kind === "available")
      )
        return Math.min(next, row.expiresAt);
      if (
        (row.status === "released" &&
          (this.pathExists(row.tempName ? this.temporaryPath(row) : this.finalPath(row)) ||
            this.pathExists(this.finalPath(row)))) ||
        (row.claim?.kind === "expired" && this.pathExists(this.finalPath(row)))
      )
        return Math.min(next, this.clock());
      return next;
    }, Infinity);
  }

  recoverAndSweep(now: number) {
    for (const { data } of this.store.db
      .query<{ data: string }, []>(
        "SELECT data FROM attachments WHERE json_extract(data,'$.status')='uploading' AND json_extract(data,'$.byteLength')=json_extract(data,'$.offsetBytes')",
      )
      .all()) {
      const row = v.parse(storedUploadSchema, JSON.parse(data));
      if (now >= row.expiresAt) {
        row.status = "expired";
        row.transferId = null;
        this.save(row);
        const path = row.tempName ? this.temporaryPath(row) : null;
        if (path) rmSync(path, { force: true });
        row.tempName = null;
        this.save(row);
      } else if (row.transferId) this.completeUpload(row.id, row.transferId, now);
    }
    this.expire(now);
    this.removeOrphans();
  }

  private syncDirectory(path: string) {
    if (process.platform === "win32") return;
    const fd = openSync(path, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }

  private pathExists(path: string) {
    return existsSync(path);
  }

  private removeOrphans() {
    const rows = new Map(
      this.store.db
        .query<{ data: string }, []>("SELECT data FROM attachments")
        .all()
        .map(({ data }) => {
          const row = v.parse(storedUploadSchema, JSON.parse(data));
          return [diskKey(row.id), row] as const;
        }),
    );
    for (const name of readdirSync(this.root)) {
      if (!safeId(name)) continue;
      const directory = join(this.root, name);
      if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) continue;
      const row = rows.get(name);
      const retained = new Set<string>();
      if (row?.status === "uploading" && row.tempName) retained.add(row.tempName);
      if (row?.status === "complete" && row.claim?.kind !== "expired") retained.add(row.version);
      for (const file of readdirSync(directory))
        if (!retained.has(file)) rmSync(join(directory, file), { force: true });
      if (!retained.size) rmSync(directory, { recursive: true, force: true });
    }
  }
}

export const attachmentTables =
  "CREATE TABLE IF NOT EXISTS attachments(id TEXT PRIMARY KEY, data TEXT NOT NULL);";

export function ownerForUpload(actor: Pick<LocalActor, "id" | "executor">): AttachmentOwner {
  return actor.executor
    ? {
        kind: "executor",
        principalId: actor.id,
        instanceId: actor.executor.executorInstanceId,
        threadId: actor.executor.threadId,
        attemptId: actor.executor.attemptId,
      }
    : { kind: "person", principalId: actor.id };
}

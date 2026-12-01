import { createHash } from "node:crypto";
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import * as v from "valibot";
import {
  AttachmentReferenceSchema,
  ATTACHMENT_TRANSFERS_MINOR,
  MAX_ATTACHMENT_BYTES,
  REQUEST_METHODS,
  WorkspaceRelativePathSchema,
  type AttachmentTarget,
  type CommandReceipt,
  type SignedRequest,
  type RequestResult,
  type WorkspaceAssetSource,
} from "@kraka/protocol";
import { ownerForUpload, readThread, threadDirectory } from "@kraka/environment";
import {
  plain,
  type FeatureOffer,
  type Handler,
  type RequestContext,
  type RouteTraits,
  type ToolReceiptScope,
} from "./context";

export const attachmentOffer = {
  feature: "attachmentTransfers",
  minor: ATTACHMENT_TRANSFERS_MINOR,
} as const satisfies FeatureOffer;
/** The request names an attachment, so the session must have negotiated attachment transfers. */
export const namesAttachment = { ...plain, needs: { offer: attachmentOffer } } as const;

/**
 * An executor's upload is accepted by the tool host, and the stream is this connection's to open.
 * The receipt carries the connection's own stream number and the offset the store already holds.
 */
function openToolUpload(
  request: Extract<SignedRequest, { method: "attachment.upload" }>,
  receipt: CommandReceipt,
  scope: ToolReceiptScope,
): CommandReceipt {
  if (receipt.kind !== "accepted" || receipt.result.kind !== "contentTransferOpened")
    return receipt;
  const status = scope.store.services.attachments.status(request.payload.attachmentId);
  const streamId =
    status?.kind === "uploading"
      ? scope.attachmentTransfers.openUpload({
          attachmentId: request.payload.attachmentId,
          transferId: request.payload.transferId,
          allowed: scope.allowed,
          totalBytes: request.payload.byteLength,
          offsetBytes: status.offsetBytes,
        })
      : null;
  return streamId
    ? {
        ...receipt,
        result: {
          ...receipt.result,
          streamId,
          ...(status?.kind === "uploading" ? { offsetBytes: status.offsetBytes } : {}),
        },
      }
    : { kind: "rejected", commandId: request.commandId, failure: { kind: "invalidState" } };
}
export const uploadTraits = {
  ...namesAttachment,
  toolReceipt: openToolUpload,
} as const satisfies RouteTraits<"attachment.upload">;

function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

function accepted(commandId: SignedRequest["commandId"], result: RequestResult) {
  return { kind: "accepted" as const, commandId, result };
}

function rejected(
  commandId: SignedRequest["commandId"],
  kind: "expired" | "idConflict" | "invalidState" | "notFound" | "sizeMismatch" | "unsupported",
) {
  return { kind: "rejected" as const, commandId, failure: { kind } };
}

function upload(
  request: Extract<SignedRequest, { method: "attachment.upload" }>,
  context: RequestContext,
) {
  if (!context.principal.allows("thread.send", request.payload.target)) {
    return {
      kind: "rejected" as const,
      commandId: request.commandId,
      failure: {
        kind: "missingPermission" as const,
        permission: REQUEST_METHODS.beginAttachmentUpload.permission,
        target: request.payload.target,
      },
    };
  }
  const result = context.store.services.attachments.beginUpload({
    id: request.payload.attachmentId,
    transferId: request.payload.transferId,
    owner: ownerForUpload(context.principal),
    target: request.payload.target,
    byteLength: request.payload.byteLength,
    mediaType: request.payload.mediaType,
    ...(request.payload.digest ? { digest: request.payload.digest } : {}),
    now: context.store.services.attachments.clock(),
  });
  if (result.kind === "rejected") return rejected(request.commandId, result.reason);
  if (result.kind === "complete")
    return accepted(request.commandId, {
      kind: "attachmentUploaded",
      attachment: result.attachment,
    });
  const streamId = context.attachmentTransfers.openUpload({
    attachmentId: request.payload.attachmentId,
    transferId: request.payload.transferId,
    allowed: () => context.principal.allows("thread.send", request.payload.target),
    totalBytes: request.payload.byteLength,
    offsetBytes: result.offsetBytes,
  });
  return streamId
    ? accepted(request.commandId, {
        kind: "contentTransferOpened",
        transferId: request.payload.transferId,
        streamId,
        offsetBytes: result.offsetBytes,
      })
    : rejected(request.commandId, "invalidState");
}

function ownedRecord(context: RequestContext, id: string) {
  const record = context.store.services.attachments.record(id);
  if (!record || !Bun.deepEquals(ownerForUpload(context.principal), record.owner)) return null;
  if (!context.principal.allows("thread.send", record.target)) return null;
  return record;
}

function status(
  request: Extract<SignedRequest, { method: "attachment.status" }>,
  context: RequestContext,
) {
  if (!ownedRecord(context, request.payload.attachmentId))
    return rejected(request.commandId, "notFound");
  const value = context.store.services.attachments.status(request.payload.attachmentId);
  return value
    ? accepted(request.commandId, { kind: "attachmentStatus", status: value })
    : rejected(request.commandId, "notFound");
}

function release(
  request: Extract<SignedRequest, { method: "attachment.release" }>,
  context: RequestContext,
) {
  if (!ownedRecord(context, request.payload.attachmentId))
    return rejected(request.commandId, "notFound");
  const result = context.store.services.attachments.release(
    request.payload.attachmentId,
    ownerForUpload(context.principal),
    context.store.services.attachments.clock(),
  );
  return result.kind === "released"
    ? accepted(request.commandId, {
        kind: "attachmentReleased",
        attachmentId: request.payload.attachmentId,
      })
    : rejected(request.commandId, result.reason);
}

function workspaceBytes(context: RequestContext, threadId: string, source: WorkspaceAssetSource) {
  const thread = readThread(context.store.db, threadId);
  const root = thread && threadDirectory(context.store, thread);
  if (
    !thread ||
    !root ||
    !thread.directory ||
    !Bun.deepEquals(thread.directory, source.binding) ||
    source.generation !== source.binding.generation
  )
    return null;
  const components = v.parse(WorkspaceRelativePathSchema, source.path).split(/[\\/]/);
  if (components.some((part) => !part || part === "." || part === "..")) return null;
  const path = resolve(root, ...components);
  const fromRoot = relative(root, path);
  if (fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || fromRoot === "") return null;
  let cursor = root;
  for (const component of components) {
    cursor = join(cursor, component);
    const observation = lstatSync(cursor, { throwIfNoEntry: false });
    if (!observation || observation.isSymbolicLink()) return null;
  }
  const realPath = realpathSync(path);
  const resolvedFromRoot = relative(root, realPath);
  if (
    realPath !== path ||
    resolvedFromRoot === ".." ||
    resolvedFromRoot.startsWith(`..${sep}`) ||
    resolvedFromRoot === ""
  )
    return null;
  const fd = openSync(path, "r");
  try {
    const opened = fstatSync(fd);
    const observed = lstatSync(path);
    if (
      !opened.isFile() ||
      opened.isSymbolicLink() ||
      opened.dev !== observed.dev ||
      opened.ino !== observed.ino ||
      opened.size > MAX_ATTACHMENT_BYTES
    )
      return null;
    const bytes = readFileSync(fd);
    const afterRead = fstatSync(fd);
    const current = readThread(context.store.db, threadId);
    if (
      bytes.byteLength !== opened.size ||
      afterRead.size !== opened.size ||
      afterRead.mtimeMs !== opened.mtimeMs ||
      !current ||
      !Bun.deepEquals(current.directory, source.binding) ||
      threadDirectory(context.store, current) !== root
    )
      return null;
    return bytes;
  } finally {
    closeSync(fd);
  }
}

function download(
  request: Extract<SignedRequest, { method: "attachment.download" }>,
  context: RequestContext,
) {
  const { threadId } = request.payload;
  const target = { kind: "thread" as const, threadId };
  if (!context.allows(threadId, "thread.view")) {
    return {
      kind: "rejected" as const,
      commandId: request.commandId,
      failure: { kind: "missingPermission" as const, permission: "thread.view" as const, target },
    };
  }
  let bytes: Uint8Array | null;
  const source =
    "source" in request.payload
      ? request.payload.source
      : { kind: "attachment" as const, attachment: request.payload.attachment };
  if ("streamId" in request.payload && !context.peer.send.canOpen(request.payload.streamId))
    return rejected(request.commandId, "invalidState");
  if (source.kind === "workspaceAsset") bytes = workspaceBytes(context, threadId, source);
  else {
    const reference = source.attachment;
    const stored = context.store.services.attachments.read(reference, threadId);
    if (!stored) return rejected(request.commandId, "notFound");
    bytes = readFileSync(stored.path);
    if (
      bytes.byteLength !== stored.attachment.byteLength ||
      digest(bytes) !== stored.attachment.digest
    )
      return rejected(request.commandId, "invalidState");
  }
  if (!bytes) return rejected(request.commandId, "notFound");
  const transferDigest = digest(bytes);
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) return rejected(request.commandId, "sizeMismatch");
  const streamOpened = bytes.byteLength
    ? context.attachmentTransfers.openDownload({
        transferId: request.payload.transferId,
        bytes,
        allowed: () => context.allows(threadId, "thread.view"),
      })
    : context.attachmentTransfers.openEmptyDownload();
  if (streamOpened === null) return rejected(request.commandId, "invalidState");
  return accepted(request.commandId, {
    kind: "attachmentDownloadOpened",
    transferId: request.payload.transferId,
    streamId: streamOpened,
    byteLength: bytes.byteLength,
    digest: transferDigest,
  });
}

export const attachment: Handler<
  "attachment.upload" | "attachment.status" | "attachment.release" | "attachment.download"
> = (request, context) => {
  switch (request.method) {
    case "attachment.upload":
      context.disclose(upload(request, context), () =>
        context.principal.allows("thread.send", request.payload.target),
      );
      return;
    case "attachment.status":
      context.disclose(
        status(request, context),
        () => !!ownedRecord(context, request.payload.attachmentId),
      );
      return;
    case "attachment.release":
      return release(request, context);
    case "attachment.download":
      return download(request, context);
    default: {
      const exhaustive: never = request;
      return exhaustive;
    }
  }
};

import { newWorkRequest } from "@kraka/client-runtime";
import {
  type Catalog,
  type InputDraft,
  type Staged,
  type ThreadStart,
  isImage,
  missingOf,
} from "@kraka/interface-core";
import {
  type AttachmentReference,
  AttachmentIdSchema,
  ChildModelSchema,
  ExecutorInstanceIdSchema,
  type InputContent,
  type MessageReference,
  ProjectIdSchema,
  type ProjectId,
  WorktreeIdSchema,
} from "@kraka/protocol";
import type { CatalogFeed } from "./catalog-feed";
import type { EnvironmentLink } from "./link";
import { parsed, refusal, requestResult, sendableOf } from "./work-request";

function bytesOf(data: string): Uint8Array {
  const text = atob(data);
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index++) bytes[index] = text.charCodeAt(index);
  return bytes;
}

function kindOf(staged: Staged): AttachmentReference["kind"] {
  if (isImage(staged.media)) return "image";
  return staged.media.startsWith("text/") ? "text" : "file";
}

async function upload(
  link: EnvironmentLink,
  projectId: ProjectId,
  staged: Staged,
): Promise<AttachmentReference> {
  let bytes: Uint8Array;
  try {
    bytes = bytesOf(staged.data);
  } catch {
    throw refusal("err.proto.invalid_params", { path: "attachments" });
  }
  const uploaded = await link.uploadAttachment({
    attachmentId: parsed(AttachmentIdSchema, crypto.randomUUID(), "attachments"),
    target: { kind: "project", projectId },
    mediaType: staged.media === "" ? "application/octet-stream" : staged.media,
    bytes,
  });
  return { ...uploaded.reference, kind: kindOf(staged) };
}

async function contentOf(
  link: EnvironmentLink,
  projectId: ProjectId,
  input: InputDraft,
): Promise<InputContent> {
  const attachments: AttachmentReference[] = [];
  for (const staged of input.attachments) attachments.push(await upload(link, projectId, staged));
  const references: MessageReference[] = input.mentions.map((path) => ({
    kind: "mention",
    path,
    availability: "available",
  }));
  return { text: input.text, references, attachments };
}

function executorRefusal(catalog: Catalog, start: ThreadStart) {
  const chosen = catalog.executors.find((held) => held.id === start.executor.instanceId);
  if (chosen?.enabled === false) return refusal("err.binding.executor_unavailable/disabled");
  return refusal(
    chosen?.signedIn === "no"
      ? "err.binding.executor_unavailable/not_logged_in"
      : "err.binding.executor_unavailable",
  );
}

export async function startWork(
  link: EnvironmentLink,
  catalog: Catalog,
  start: ThreadStart,
): Promise<string> {
  const { input } = start;
  if (input.text === "" && input.mentions.length === 0 && input.attachments.length === 0)
    throw refusal("err.proto.invalid_params", { path: "input" });
  const session = sendableOf(link);
  if (session === null) throw refusal("local.client.offline");
  const project = catalog.projects.find((held) => held.id === start.projectId);
  if (project === undefined) throw refusal("err.project.not_active");
  if (missingOf(catalog, start.executor) !== null) throw executorRefusal(catalog, start);
  const projectId = parsed(ProjectIdSchema, start.projectId, "projectId");
  const isolated = start.checkout === "new" && project.repository;
  const worktreeId = isolated ? parsed(WorktreeIdSchema, crypto.randomUUID(), "worktreeId") : null;
  if (worktreeId !== null) {
    const prepare = newWorkRequest(session.authorization.features, {
      projectId,
      worktreeId,
      branch: null,
      baseRef: start.base,
      source: null,
    });
    if (prepare.kind === "send" && prepare.method === "worktree.prepare")
      await requestResult(link, prepare.method, prepare.payload, "worktreeBaseSelected");
  }
  const content = await contentOf(link, projectId, input);
  const model = start.executor.model;
  const result = await requestResult(
    link,
    "thread.start",
    {
      projectId,
      worktreeId,
      instanceId: parsed(ExecutorInstanceIdSchema, start.executor.instanceId, "instanceId"),
      requestedMode: start.mode,
      ...(model === null ? {} : { model: parsed(ChildModelSchema, model, "model") }),
      content,
    },
    "threadStarted",
  );
  return result.threadId;
}

function absolute(path: string): boolean {
  return path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) || /^\\\\[^\\]+\\[^\\]+/.test(path);
}

export async function addProject(
  link: EnvironmentLink,
  feed: CatalogFeed,
  path: string,
): Promise<string> {
  const realPath = path.trim();
  if (!absolute(realPath)) throw refusal("err.workspace.root_invalid");
  if (feed.catalog.get().projects.some((held) => held.root === realPath))
    throw refusal("err.workspace.root_overlaps");
  const result = await requestResult(link, "project.register", { realPath }, "projectRegistered");
  return feed.added(result.project).id;
}

export async function openScratch(link: EnvironmentLink, feed: CatalogFeed): Promise<string> {
  const result = await requestResult(link, "project.scratch", {}, "projectRegistered");
  return feed.added(result.project).id;
}

import * as v from "valibot";
import {
  EnvironmentIdSchema,
  ProjectIdSchema,
  ThreadIdSchema,
  WorktreeIdSchema,
  WorktreeGenerationSchema,
  SubscriptionIdSchema,
} from "./ids";
import { GitObjectIdSchema, WorkspaceRelativePathSchema } from "./git-types";
import { LINK_FACTS_MINOR } from "./link-facts";

const text = v.pipe(v.string(), v.minLength(1));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
export const WORKSPACE_FILE_READ_LIMIT_BYTES = 1_048_576;
const returnedBytes = v.pipe(count, v.maxValue(WORKSPACE_FILE_READ_LIMIT_BYTES));
const digest = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/));
const directoryId = text;
export const RepositoryIdentitySchema = v.strictObject({
  host: v.pipe(text, v.regex(/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])$/)),
  port: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(65535))),
  path: text,
});
export const ProjectRootSchema = v.strictObject({
  directoryId,
  generation: WorktreeGenerationSchema,
  realPath: text,
  repository: v.nullable(RepositoryIdentitySchema),
  origin: v.nullable(RepositoryIdentitySchema),
  relativeToCheckout: v.nullable(v.string()),
});
export const ProjectSourceSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("created"), name: text }),
  v.strictObject({ kind: v.literal("clone"), remote: text }),
  v.strictObject({ kind: v.literal("scratch") }),
]);
export type ProjectSource = v.InferOutput<typeof ProjectSourceSchema>;
const common = { directoryId, generation: WorktreeGenerationSchema };
export const DirectoryBindingSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("projectRoot"), ...common }),
  v.strictObject({
    kind: v.literal("managedWorktree"),
    ...common,
    worktreeId: WorktreeIdSchema,
    ownerThreadId: ThreadIdSchema,
  }),
  v.strictObject({ kind: v.literal("temporary"), ...common, ownerThreadId: ThreadIdSchema }),
]);
export type DirectoryBinding = v.InferOutput<typeof DirectoryBindingSchema>;
export const DirectoryRecordSchema = v.strictObject({
  binding: DirectoryBindingSchema,
  projectId: ProjectIdSchema,
  environmentId: EnvironmentIdSchema,
  realPath: text,
});
export type DirectoryRecord = v.InferOutput<typeof DirectoryRecordSchema>;
export const WorkspaceTargetSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("project"), projectId: ProjectIdSchema, ...common }),
  v.strictObject({ kind: v.literal("thread"), threadId: ThreadIdSchema, ...common }),
]);
export const GitGranularitySchema = v.picklist(["branch", "detailed"]);
const head = v.variant("kind", [
  v.strictObject({ kind: v.literal("branch"), name: text, tip: v.nullable(GitObjectIdSchema) }),
  v.strictObject({ kind: v.literal("detached"), tip: GitObjectIdSchema }),
]);
const pathChange = v.strictObject({
  path: WorkspaceRelativePathSchema,
  status: text,
  insertions: v.nullable(count),
  deletions: v.nullable(count),
});
const remote = v.pipe(
  v.variant("kind", [
    v.strictObject({ kind: v.literal("unverified") }),
    v.strictObject({ kind: v.literal("verified"), upstream: text, ahead: count, behind: count }),
    v.strictObject({ kind: v.literal("local"), upstream: text, ahead: count, behind: count }),
  ]),
  v.description(
    "How the branch compares with its upstream. verified counts commits against the tip the remote reported. local, from protocol minor 11, counts commits against the remote-tracking ref already in the checkout, without asking the remote, so it is only as fresh as the last fetch. unverified means there is no upstream, HEAD is detached, or the counts are not known; clients below minor 11 receive unverified in place of local.",
  ),
);
const gitAddress = { target: WorkspaceTargetSchema, sequence: count };
export const GitStatusSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("notRepository"),
    ...gitAddress,
    granularity: GitGranularitySchema,
  }),
  v.strictObject({
    kind: v.literal("invalidated"),
    ...gitAddress,
    granularity: GitGranularitySchema,
  }),
  v.strictObject({ kind: v.literal("branch"), ...gitAddress, head }),
  v.strictObject({
    kind: v.literal("detailed"),
    ...gitAddress,
    head,
    staged: v.array(pathChange),
    unstaged: v.array(pathChange),
    untracked: v.array(WorkspaceRelativePathSchema),
    remote,
  }),
]);
const gitRequest = { target: WorkspaceTargetSchema, granularity: GitGranularitySchema };
export const GitStatusRequestSchema = v.strictObject({
  ...gitRequest,
  watch: v.optional(
    v.pipe(
      v.boolean(),
      v.description(
        "From protocol minor 11. true also starts a watch: while it holds, the connection sends git.statusChanged after the status of this target and granularity changes. false stops that watch. Omitted reads without changing watches. A connection holds at most 16 watches.",
      ),
    ),
  ),
});
export const GIT_STATUS_WATCH_LIMIT = 16;
export const GitStatusChangedSchema = v.pipe(
  v.strictObject({
    kind: v.literal("git.statusChanged"),
    target: WorkspaceTargetSchema,
    granularity: GitGranularitySchema,
    sequence: count,
  }),
  v.description(
    "Sent from protocol minor 11 on a connection that started a watch with git.readStatus and watch true, after the status of the target at that granularity changed. sequence is the status sequence now current. Read git.readStatus again when it differs from the one last read. The watch ends without notice when the connection loses read access to the target.",
  ),
);
export const GitSubscribeSchema = v.strictObject({
  ...gitRequest,
  subscriptionId: SubscriptionIdSchema,
  streamId: v.pipe(count, v.minValue(1), v.maxValue(2147483647)),
});
const path = WorkspaceRelativePathSchema;
const address = { target: WorkspaceTargetSchema, path };
export const BrowseWorkspaceSchema = v.strictObject({
  target: WorkspaceTargetSchema,
  directory: v.nullable(path),
  after: v.nullable(text),
});
export const ReadWorkspaceFileSchema = v.strictObject(address);
export const WorkspaceFileReadSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("complete"),
    ...address,
    text: v.string(),
    bytes: returnedBytes,
    digest,
  }),
  v.strictObject({
    kind: v.literal("truncated"),
    ...address,
    prefix: v.string(),
    readBytes: returnedBytes,
    totalBytes: count,
  }),
]);
export const SearchWorkspaceSchema = v.strictObject({
  target: WorkspaceTargetSchema,
  mode: v.picklist(["name", "content"]),
  query: text,
  after: v.nullable(text),
});
const contentHit = v.strictObject({
  kind: v.literal("content"),
  path,
  line: v.pipe(count, v.minValue(1)),
  column: v.pipe(count, v.minValue(1)),
  preview: v.string(),
});
const hit = v.union([
  contentHit,
  v.strictObject({ kind: v.literal("name"), path, entryKind: v.picklist(["file", "directory"]) }),
]);
export const WorkspaceSearchResultSchema = v.variant("coverage", [
  v.strictObject({ coverage: v.literal("complete"), hits: v.array(hit) }),
  v.strictObject({
    coverage: v.literal("partial"),
    hits: v.array(hit),
    next: v.nullable(text),
    reason: text,
  }),
]);
export const WorkspaceDirectorySchema = v.strictObject({
  entries: v.array(v.strictObject({ name: text, kind: v.picklist(["file", "directory"]) })),
  next: v.nullable(text),
});
export const WriteWorkspaceFileSchema = v.strictObject({
  ...address,
  text: v.string(),
  bytes: count,
  digest,
  expected: v.variant("kind", [
    v.strictObject({ kind: v.literal("absent") }),
    v.strictObject({ kind: v.literal("complete"), digest }),
  ]),
});
export const WorkspaceWriteResultSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("verified"), ...address, digest, bytes: count }),
  v.strictObject({ kind: v.picklist(["conflict", "unknown"]), ...address, reason: text }),
]);
const position = v.pipe(count, v.minValue(1));
export const OpenWorkspaceEditorSchema = v.strictObject({
  ...address,
  line: position,
  column: position,
});
export const WorkspaceEditorLaunchSchema = v.strictObject({
  ...address,
  line: position,
  column: position,
  outcome: v.variant("kind", [
    v.strictObject({ kind: v.literal("launched") }),
    v.strictObject({ kind: v.literal("unknown"), reason: text }),
  ]),
});
export const WorkspaceRefusalSchema = v.strictObject({
  kind: v.literal("workspaceRefused"),
  operation: v.picklist(["hostList", "list", "read", "search", "write", "openEditor"]),
  reason: v.picklist([
    "bindingUnavailable",
    "outsideRoot",
    "danglingLink",
    "privatePath",
    "missing",
    "notFile",
    "notDirectory",
    "notText",
    "unreadable",
    "cursorInvalid",
    "contentMismatch",
    "editorUnavailable",
  ]),
});
export type GitStatus = v.InferOutput<typeof GitStatusSchema>;
export type GitStatusChanged = v.InferOutput<typeof GitStatusChangedSchema>;

export function gitStatusForProtocol(status: GitStatus, minor: number): GitStatus {
  if (minor >= LINK_FACTS_MINOR || status.kind !== "detailed" || status.remote.kind !== "local")
    return status;
  return { ...status, remote: { kind: "unverified" } };
}
export type WorkspaceFileRead = v.InferOutput<typeof WorkspaceFileReadSchema>;
export type WorkspaceTarget = v.InferOutput<typeof WorkspaceTargetSchema>;
export type WorkspaceDirectory = v.InferOutput<typeof WorkspaceDirectorySchema>;
export type WorkspaceSearchResult = v.InferOutput<typeof WorkspaceSearchResultSchema>;
export type WorkspaceWriteResult = v.InferOutput<typeof WorkspaceWriteResultSchema>;
export type WorkspaceEditorLaunch = v.InferOutput<typeof WorkspaceEditorLaunchSchema>;
export type WorkspaceRefusal = v.InferOutput<typeof WorkspaceRefusalSchema>;

export function workspaceAuthorizationTarget(target: v.InferOutput<typeof WorkspaceTargetSchema>) {
  return target.kind === "project"
    ? { kind: "project" as const, projectId: target.projectId }
    : { kind: "thread" as const, threadId: target.threadId };
}

export const workspaceSchemas = {
  RepositoryIdentity: RepositoryIdentitySchema,
  ProjectRoot: ProjectRootSchema,
  DirectoryBinding: DirectoryBindingSchema,
  DirectoryRecord: DirectoryRecordSchema,
  WorkspaceTarget: WorkspaceTargetSchema,
  GitStatus: GitStatusSchema,
  GitStatusRequest: GitStatusRequestSchema,
  GitSubscribe: GitSubscribeSchema,
  GitStatusChanged: GitStatusChangedSchema,
  WorkspaceFileRead: WorkspaceFileReadSchema,
  WorkspaceSearchResult: WorkspaceSearchResultSchema,
  WorkspaceDirectory: WorkspaceDirectorySchema,
  WorkspaceWriteResult: WorkspaceWriteResultSchema,
  WorkspaceEditorLaunch: WorkspaceEditorLaunchSchema,
  WorkspaceRefusal: WorkspaceRefusalSchema,
} as const;

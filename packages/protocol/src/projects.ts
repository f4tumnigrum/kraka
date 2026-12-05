import * as v from "valibot";
import { ForgeRepositorySchema, ForgeUnavailableSchema } from "./forge";
import {
  CommandIdSchema,
  ObjectVersionSchema,
  ProjectIdSchema,
  ThreadIdSchema,
  WorktreeGenerationSchema,
} from "./ids";
import { ProjectNameSchema, ProjectSchema, type Project } from "./objects";

export const PROJECT_ADDING_MINOR = 13;
export const PROJECT_THREAD_COUNTS_MINOR = 14;

const text = v.pipe(v.string(), v.minLength(1));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const hostPath = v.pipe(v.string(), v.regex(/^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/));
const typedPath = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(4096),
  v.description("An absolute host path, or ~ or ~/... for the host user's home directory."),
);

export const ProjectInitializeSchema = v.strictObject({
  projectId: ProjectIdSchema,
  directoryId: text,
  generation: WorktreeGenerationSchema,
});
export const STARTER_FILE_LIMIT = 256;
export const StarterFileSchema = v.strictObject({ path: text, text: v.string() });
export const ProjectCreateSchema = v.strictObject({
  parentPath: hostPath,
  name: text,
  files: v.pipe(v.array(StarterFileSchema), v.maxLength(STARTER_FILE_LIMIT)),
  git: v.optional(
    v.pipe(
      v.strictObject({ commit: v.boolean() }),
      v.description(
        "From protocol minor 13: run git init in the new folder, and with commit true record the starter files as the first commit.",
      ),
    ),
  ),
});
export const ProjectCloneSchema = v.strictObject({
  source: v.pipe(
    text,
    v.maxLength(2048),
    v.description(
      "A host path or file: URL of a repository on the host. From protocol minor 13 also an https:// or ssh:// URL, git@host:owner/repo, owner/repo on github.com, or a repository web page URL on github.com, gitlab.com, bitbucket.org or codeberg.org. Never include credentials: the host's own git credentials are used.",
    ),
  ),
  destination: hostPath,
});
export const PROJECT_CREATION_WAIT_LIMIT_MS = 45_000;
export const ProjectCreationReadSchema = v.strictObject({
  operationId: CommandIdSchema,
  after: v.nullable(count),
  waitMs: v.pipe(count, v.maxValue(PROJECT_CREATION_WAIT_LIMIT_MS)),
});
export const ProjectCreationCancelSchema = v.strictObject({ operationId: CommandIdSchema });

export const ProjectCreationStageSchema = v.picklist([
  "validating",
  "writing",
  "cloning",
  "initializing",
  "verifying",
  "registering",
]);
export const ProjectCreationFailureSchema = v.picklist([
  "invalidName",
  "parentUnavailable",
  "absolutePath",
  "traversal",
  "duplicatePath",
  "existingFile",
  "writeFailed",
  "sourceUnavailable",
  "destinationOccupied",
  "gitFailed",
  "verificationFailed",
  "ownershipUnconfirmed",
  "interrupted",
  "unsupportedSource",
  "authenticationRequired",
  "authenticationFailed",
  "repositoryNotFound",
  "hostUnreachable",
]);
export const ProjectCreationProgressSchema = v.strictObject({
  phase: text,
  percent: v.nullable(v.pipe(count, v.maxValue(100))),
  completed: v.nullable(count),
  total: v.nullable(count),
});
export const ProjectCreationStateSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("queued") }),
  v.strictObject({
    kind: v.literal("started"),
    stage: ProjectCreationStageSchema,
    progress: v.nullable(ProjectCreationProgressSchema),
  }),
  v.strictObject({ kind: v.literal("completed"), project: ProjectSchema }),
  v.strictObject({
    kind: v.literal("failed"),
    stage: ProjectCreationStageSchema,
    reason: ProjectCreationFailureSchema,
    path: v.optional(text),
  }),
  v.strictObject({ kind: v.literal("cancelled"), stage: ProjectCreationStageSchema }),
]);
export const ProjectCreationSchema = v.strictObject({
  operationId: CommandIdSchema,
  operation: v.picklist(["initialize", "create", "clone"]),
  sequence: count,
  state: ProjectCreationStateSchema,
});
export const ProjectAddSchema = v.strictObject({
  path: typedPath,
  createMissing: v.boolean(),
});
export const ProjectRelationSchema = v.strictObject({
  kind: v.picklist(["inside", "contains"]),
  projectId: ProjectIdSchema,
  path: text,
});
export const ProjectAddedSchema = v.strictObject({
  project: ProjectSchema,
  existing: v.boolean(),
  createdDirectories: count,
  relations: v.pipe(
    v.array(ProjectRelationSchema),
    v.description(
      "Registered projects whose folder holds this one (inside) or lies within it (contains). Adding is allowed; show a warning.",
    ),
  ),
});
export const ProjectRenameSchema = v.strictObject({
  projectId: ProjectIdSchema,
  baseVersion: ObjectVersionSchema,
  name: v.nullable(ProjectNameSchema),
});
export const ProjectRemoveSchema = v.strictObject({
  projectId: ProjectIdSchema,
  expectedThreadCount: count,
});
export const ProjectRemovedSchema = v.strictObject({
  projectId: ProjectIdSchema,
  threadIds: v.array(ThreadIdSchema),
});
export const ProjectRefusalSchema = v.strictObject({
  kind: v.literal("projectRefused"),
  operation: v.picklist(["add", "rename", "remove"]),
  reason: v.picklist([
    "missing",
    "notDirectory",
    "unreadable",
    "privatePath",
    "notCreatable",
    "replacedDirectory",
    "scratch",
    "versionConflict",
    "threadCountChanged",
    "roundRunning",
  ]),
  currentVersion: v.optional(ObjectVersionSchema),
  threadCount: v.optional(count),
});
export const HostListSchema = v.strictObject({
  directory: v.string(),
  after: v.nullable(text),
  directoriesOnly: v.optional(v.boolean()),
  prefix: v.optional(v.pipe(v.string(), v.maxLength(255))),
});
export const HostEntrySchema = v.strictObject({
  name: text,
  kind: v.picklist(["file", "directory"]),
  hidden: v.boolean(),
  projectId: v.nullable(ProjectIdSchema),
  git: v.boolean(),
});
export const HostDirectorySchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("listed"),
    path: text,
    parent: v.nullable(text),
    projectId: v.nullable(ProjectIdSchema),
    entries: v.array(HostEntrySchema),
    next: v.nullable(text),
  }),
  v.strictObject({
    kind: v.literal("missing"),
    path: text,
    nearest: v.nullable(text),
    remainder: v.array(text),
    creatable: v.boolean(),
  }),
]);
export const HostPlacesSchema = v.strictObject({
  platform: v.picklist(["darwin", "linux", "win32", "other"]),
  separator: v.picklist(["/", "\\"]),
  home: text,
  places: v.array(
    v.strictObject({
      kind: v.picklist(["home", "project", "projectParent", "root"]),
      path: text,
    }),
  ),
});
export const ProjectAccessSchema = v.strictObject({
  scope: v.pipe(
    v.picklist(["environment", "project"]),
    v.description(
      "environment: every project and thread, the environment-wide thread list and usage. project: only the projects this device was granted; use per-project reads.",
    ),
  ),
  pairedDevicesFullAccess: v.pipe(
    v.boolean(),
    v.description("The owner's switch. When false, paired devices fall back to project scope."),
  ),
  addProjects: v.boolean(),
  browseHost: v.boolean(),
  manageProjects: v.pipe(
    v.boolean(),
    v.description("May rename and remove any project except the scratch project."),
  ),
  refreshQuota: v.boolean(),
  administerAccess: v.pipe(
    v.boolean(),
    v.description("May create invites, approve pairing requests, grant and revoke access."),
  ),
});
export const RepositoryReferenceSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("name"),
    host: v.optional(ForgeRepositorySchema.entries.host),
    owner: text,
    name: text,
  }),
  v.strictObject({ kind: v.literal("url"), url: v.pipe(text, v.maxLength(2048)) }),
]);
export const RepositorySummarySchema = v.strictObject({
  host: ForgeRepositorySchema.entries.host,
  owner: text,
  name: text,
  httpsUrl: text,
  sshUrl: text,
  defaultBranch: v.nullable(text),
  description: v.nullable(v.string()),
  visibility: v.picklist(["public", "private", "internal"]),
  fork: v.boolean(),
  archived: v.boolean(),
  sizeKb: v.nullable(count),
  pushedAt: v.nullable(text),
});
export const RepositoryLookupSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("found"), repository: RepositorySummarySchema }),
  ForgeUnavailableSchema,
]);
export const AccountRepositoriesReadSchema = v.strictObject({
  host: v.optional(ForgeRepositorySchema.entries.host),
  filter: v.optional(v.pipe(v.string(), v.maxLength(100))),
  after: v.nullable(text),
});
export const AccountRepositoriesSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("listed"),
    repositories: v.array(RepositorySummarySchema),
    next: v.nullable(text),
  }),
  ForgeUnavailableSchema,
]);
export type HostDirectory = v.InferOutput<typeof HostDirectorySchema>;
export type HostEntry = v.InferOutput<typeof HostEntrySchema>;
export type HostPlaces = v.InferOutput<typeof HostPlacesSchema>;
export type ProjectAdded = v.InferOutput<typeof ProjectAddedSchema>;
export type ProjectRefusal = v.InferOutput<typeof ProjectRefusalSchema>;
export type ProjectAccess = v.InferOutput<typeof ProjectAccessSchema>;
export type RepositoryReference = v.InferOutput<typeof RepositoryReferenceSchema>;
export type RepositorySummary = v.InferOutput<typeof RepositorySummarySchema>;
export type RepositoryLookup = v.InferOutput<typeof RepositoryLookupSchema>;
export type AccountRepositories = v.InferOutput<typeof AccountRepositoriesSchema>;
export type StarterFile = v.InferOutput<typeof StarterFileSchema>;
export type ProjectCreationStage = v.InferOutput<typeof ProjectCreationStageSchema>;
export type ProjectCreationFailure = v.InferOutput<typeof ProjectCreationFailureSchema>;
export type ProjectCreationProgress = v.InferOutput<typeof ProjectCreationProgressSchema>;
export type ProjectCreationState = v.InferOutput<typeof ProjectCreationStateSchema>;
export type ProjectCreation = v.InferOutput<typeof ProjectCreationSchema>;
export function isSettledProjectCreation(state: ProjectCreationState) {
  return state.kind === "completed" || state.kind === "failed" || state.kind === "cancelled";
}
const legacyFailures: Partial<Record<ProjectCreationFailure, ProjectCreationFailure>> = {
  unsupportedSource: "sourceUnavailable",
  authenticationRequired: "gitFailed",
  authenticationFailed: "gitFailed",
  repositoryNotFound: "gitFailed",
  hostUnreachable: "gitFailed",
};
export function projectForProtocol(project: Project, minor: number): Project {
  if (minor >= PROJECT_ADDING_MINOR || project.name === undefined) return project;
  const { name: _name, ...known } = project;
  return known;
}
type ProjectListing = {
  readonly kind: "projectList";
  readonly projects: Project[];
  readonly threadCounts?: { readonly [projectId: string]: number } | undefined;
};
export function projectListForProtocol(list: ProjectListing, minor: number): ProjectListing {
  const projects = list.projects.map((p) => projectForProtocol(p, minor));
  if (minor >= PROJECT_THREAD_COUNTS_MINOR) return { ...list, projects };
  const { threadCounts: _counts, ...known } = list;
  return { ...known, projects };
}
export function projectCreationForProtocol(
  creation: ProjectCreation,
  minor: number,
): ProjectCreation {
  if (minor >= PROJECT_ADDING_MINOR) return creation;
  const { state } = creation;
  const stage = (s: ProjectCreationStage) => (s === "initializing" ? "writing" : s);
  if (state.kind === "completed")
    return { ...creation, state: { ...state, project: projectForProtocol(state.project, minor) } };
  if (state.kind === "failed")
    return {
      ...creation,
      state: {
        ...state,
        stage: stage(state.stage),
        reason: legacyFailures[state.reason] ?? state.reason,
      },
    };
  if (state.kind === "started" || state.kind === "cancelled")
    return { ...creation, state: { ...state, stage: stage(state.stage) } };
  return creation;
}
export const projectSchemas = {
  HostDirectory: HostDirectorySchema,
  HostPlaces: HostPlacesSchema,
  ProjectAdded: ProjectAddedSchema,
  ProjectAccess: ProjectAccessSchema,
  ProjectRefusal: ProjectRefusalSchema,
  RepositorySummary: RepositorySummarySchema,
  RepositoryLookup: RepositoryLookupSchema,
  AccountRepositories: AccountRepositoriesSchema,
  ProjectCreation: ProjectCreationSchema,
  ProjectCreationState: ProjectCreationStateSchema,
  ProjectCreationProgress: ProjectCreationProgressSchema,
  StarterFile: StarterFileSchema,
};

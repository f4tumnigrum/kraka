import * as v from "valibot";
import { RepositorySourceSchema } from "../forge";
import { ProjectIdSchema } from "../ids";
import { ProjectSchema } from "../objects";
import {
  AccountRepositoriesReadSchema,
  AccountRepositoriesSchema,
  HostPlacesSchema,
  ProjectAccessSchema,
  ProjectAddedSchema,
  ProjectAddSchema,
  ProjectRemovedSchema,
  ProjectRemoveSchema,
  ProjectRenameSchema,
  RepositoryLookupSchema,
  RepositoryReferenceSchema,
  ProjectCloneSchema,
  ProjectCreateSchema,
  ProjectCreationCancelSchema,
  ProjectCreationReadSchema,
  ProjectCreationSchema,
  ProjectInitializeSchema,
} from "../projects";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

export const projectMethods = {
  readRepositorySource: defineRequestMethod(
    "project.repositorySource",
    "thread.view",
    "project",
    v.strictObject({ projectId: ProjectIdSchema }),
  ),
  registerProject: defineRequestMethod(
    "project.register",
    "workspace.change",
    "environment",
    v.strictObject({
      realPath: v.pipe(v.string(), v.regex(/^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/)),
    }),
  ),
  initializeProject: defineRequestMethod(
    "project.initialize",
    "workspace.change",
    "environment",
    ProjectInitializeSchema,
  ),
  createProject: defineRequestMethod(
    "project.create",
    "workspace.change",
    "environment",
    ProjectCreateSchema,
  ),
  cloneProject: defineRequestMethod(
    "project.clone",
    "workspace.change",
    "environment",
    ProjectCloneSchema,
  ),
  readProjectCreation: defineRequestMethod(
    "project.creation",
    "thread.view",
    "environment",
    ProjectCreationReadSchema,
  ),
  cancelProjectCreation: defineRequestMethod(
    "project.cancelCreation",
    "workspace.change",
    "environment",
    ProjectCreationCancelSchema,
  ),
  listProjects: defineRequestMethod(
    "project.list",
    "thread.view",
    "environment",
    v.strictObject({}),
  ),
  openScratchProject: defineRequestMethod(
    "project.scratch",
    "thread.send",
    "environment",
    v.strictObject({}),
  ),
  readProjectAccess: defineRequestMethod(
    "project.access",
    "thread.view",
    "environment",
    v.strictObject({}),
  ),
  addProject: defineRequestMethod(
    "project.add",
    "workspace.change",
    "environment",
    ProjectAddSchema,
  ),
  listProjectCreations: defineRequestMethod(
    "project.creations",
    "thread.view",
    "environment",
    v.strictObject({}),
  ),
  renameProject: defineRequestMethod(
    "project.rename",
    "workspace.change",
    "environment",
    ProjectRenameSchema,
  ),
  removeProject: defineRequestMethod(
    "project.remove",
    "workspace.change",
    "environment",
    ProjectRemoveSchema,
  ),
  lookupRepository: defineRequestMethod(
    "project.lookupRepository",
    "thread.view",
    "environment",
    v.strictObject({ reference: RepositoryReferenceSchema }),
  ),
  listAccountRepositories: defineRequestMethod(
    "project.accountRepositories",
    "thread.view",
    "environment",
    AccountRepositoriesReadSchema,
  ),
  readHostPlaces: defineRequestMethod(
    "host.places",
    "thread.view",
    "environment",
    v.strictObject({}),
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const projectRequestResults = [
  v.strictObject({ kind: v.literal("projectRegistered"), project: ProjectSchema }),
  v.strictObject({ kind: v.literal("projectCreation"), creation: ProjectCreationSchema }),
  v.strictObject({
    kind: v.literal("projectList"),
    projects: v.array(ProjectSchema),
    threadCounts: v.optional(
      v.pipe(
        v.record(ProjectIdSchema, v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
        v.description(
          "From protocol minor 14: the number of conversations in each listed project, the value project.remove expects as expectedThreadCount.",
        ),
      ),
    ),
  }),
  v.strictObject({ kind: v.literal("repositorySource"), source: RepositorySourceSchema }),
  v.strictObject({ kind: v.literal("projectAccess"), access: ProjectAccessSchema }),
  v.strictObject({ kind: v.literal("projectAdded"), added: ProjectAddedSchema }),
  v.strictObject({
    kind: v.literal("projectCreations"),
    creations: v.array(ProjectCreationSchema),
  }),
  v.strictObject({ kind: v.literal("projectRenamed"), project: ProjectSchema }),
  v.strictObject({ kind: v.literal("projectRemoved"), removed: ProjectRemovedSchema }),
  v.strictObject({ kind: v.literal("repositoryLookup"), lookup: RepositoryLookupSchema }),
  v.strictObject({ kind: v.literal("accountRepositories"), list: AccountRepositoriesSchema }),
  v.strictObject({ kind: v.literal("hostPlaces"), places: HostPlacesSchema }),
] as const;

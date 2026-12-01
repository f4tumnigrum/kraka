import * as v from "valibot";
import { RepositorySourceSchema } from "../forge";
import { ProjectIdSchema } from "../ids";
import { ProjectSchema } from "../objects";
import {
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
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const projectRequestResults = [
  v.strictObject({ kind: v.literal("projectRegistered"), project: ProjectSchema }),
  v.strictObject({ kind: v.literal("projectCreation"), creation: ProjectCreationSchema }),
  v.strictObject({ kind: v.literal("projectList"), projects: v.array(ProjectSchema) }),
  v.strictObject({ kind: v.literal("repositorySource"), source: RepositorySourceSchema }),
] as const;

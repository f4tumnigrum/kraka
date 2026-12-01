import * as v from "valibot";
import { pageNext } from "../common-fields";
import {
  BrowseWorkspaceSchema,
  OpenWorkspaceEditorSchema,
  ReadWorkspaceFileSchema,
  SearchWorkspaceSchema,
  WorkspaceDirectorySchema,
  WorkspaceEditorLaunchSchema,
  WorkspaceFileReadSchema,
  WorkspaceSearchResultSchema,
  WorkspaceWriteResultSchema,
  WriteWorkspaceFileSchema,
} from "../workspace";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

export const workspaceMethods = {
  browseWorkspace: defineRequestMethod(
    "workspace.list",
    "thread.view",
    "workspace",
    BrowseWorkspaceSchema,
  ),
  readWorkspaceFile: defineRequestMethod(
    "workspace.readFile",
    "thread.view",
    "workspace",
    ReadWorkspaceFileSchema,
  ),
  writeWorkspaceFile: defineRequestMethod(
    "workspace.writeFile",
    "workspace.change",
    "workspace",
    WriteWorkspaceFileSchema,
    ["thread.view"],
  ),
  searchWorkspace: defineRequestMethod(
    "workspace.search",
    "thread.view",
    "workspace",
    SearchWorkspaceSchema,
  ),
  browseHost: defineRequestMethod(
    "host.listDirectory",
    "thread.view",
    "environment",
    v.strictObject({ directory: v.string(), after: pageNext }),
  ),
  openWorkspaceEditor: defineRequestMethod(
    "workspace.openEditor",
    "workspace.change",
    "workspace",
    OpenWorkspaceEditorSchema,
    ["thread.view"],
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const workspaceRequestResults = [
  v.strictObject({ kind: v.literal("directoryListed"), directory: WorkspaceDirectorySchema }),
  v.strictObject({ kind: v.literal("fileRead"), file: WorkspaceFileReadSchema }),
  v.strictObject({ kind: v.literal("fileWritten"), write: WorkspaceWriteResultSchema }),
  v.strictObject({ kind: v.literal("workspaceMatches"), search: WorkspaceSearchResultSchema }),
  v.strictObject({ kind: v.literal("editorLaunch"), launch: WorkspaceEditorLaunchSchema }),
] as const;

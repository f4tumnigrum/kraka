import type { GenericSchema } from "valibot";
import { AccessSchemas } from "./access";
import { accessManagementSchemas } from "./access-management";
import { accountUsageSchemas } from "./account-usage";
import { attachmentSchemas } from "./attachments";
import { attentionSchemas } from "./attention";
import { checkpointSchemas } from "./checkpoints";
import { contextOperationSchemas } from "./context-operations";
import { desktopOpenSchemas } from "./desktop-open";
import { desktopWorkIpcSchemas } from "./desktop-work-ipc";
import { deviceAdminSchemas } from "./device-admin";
import { devicePairingSchemas } from "./device-pairing";
import { deviceRegistrationSchemas } from "./device-registration";
import { executorCapabilitySchemas } from "./executor-capabilities";
import { executorInstanceSchemas } from "./executor-instance";
import { executorToolSchemas } from "./executor-tools";
import { executorWarmSchemas } from "./executor-warm";
import { forgeSchemas } from "./forge";
import { forgeIssueSchemas } from "./forge-issues";
import { forgePullSchemas } from "./forge-pulls";
import { forgeReviewSchemas } from "./forge-review";
import { forgeWatchSchemas } from "./forge-watch";
import { gitBranchSchemas } from "./git-branches";
import { gitTypeSchemas } from "./git-types";
import { handoffSchemas } from "./handoffs";
import { handshakeSchemas } from "./handshake";
import { idSchemas } from "./ids";
import { lifecycleSchemas } from "./lifecycle";
import { nativeSessionSchemas } from "./native-sessions";
import { objectSchemas } from "./objects";
import { portSchemas } from "./ports";
import { previewSchemas } from "./preview";
import { privateSecretSchemas } from "./private-secrets";
import { projectSchemas } from "./projects";
import { queueChangeSchemas } from "./queue-changes";
import { requestSchemas } from "./requests/request-methods";
import { requestResultSchemas } from "./requests/request-results";
import { todoRequestSchemas } from "./requests/todo-requests";
import { routeDiagnosticSchemas } from "./route-diagnostics";
import { RouteSchemas } from "./routes";
import { scheduledTaskSchemas } from "./scheduled-tasks";
import { sessionTransitionSchemas } from "./session-transitions";
import { settingSchemas } from "./settings";
import { sshProfileSchemas } from "./ssh-profiles";
import { terminalSchemas } from "./terminal";
import { threadListSchemas } from "./thread-list";
import { threadPageSchemas } from "./thread-pages";
import { threadModeSchemas } from "./thread-mode";
import { threadSearchSchemas } from "./thread-search";
import { timelineSchemas } from "./timeline";
import { toolActivitySchemas } from "./tool-activity";
import { upgradeSchemas } from "./upgrades";
import { replaySchemas } from "./wire/replay";
import { TransportSchema } from "./wire/transport";
import { transportLimitSchemas } from "./wire/transport-limits";
import { workflowSchemas } from "./workflows";
import { workspaceSchemas } from "./workspace";
import { workspaceMoveSchemas } from "./workspace-moves";
import { worktreeSchemas } from "./worktrees";
import { writingSchemas } from "./writing";

type SchemaTable = Readonly<Record<string, GenericSchema>>;

type SharedNames<Tables, Seen = never, Shared = never> = Tables extends readonly [
  infer First,
  ...infer Rest,
]
  ? SharedNames<Rest, Seen | keyof First, Shared | (keyof First & Seen)>
  : Shared;

function merge<const Tables extends readonly SchemaTable[]>(
  tables: Tables &
    ([SharedNames<Tables>] extends [never] ? unknown : { nameInTwoTables: SharedNames<Tables> }),
): SchemaTable {
  return Object.assign({}, ...tables);
}

export const protocolSchemas: SchemaTable = {
  ...merge([
    AccessSchemas,
    accessManagementSchemas,
    accountUsageSchemas,
    attachmentSchemas,
    attentionSchemas,
    checkpointSchemas,
    contextOperationSchemas,
    desktopOpenSchemas,
    desktopWorkIpcSchemas,
    deviceAdminSchemas,
    devicePairingSchemas,
    deviceRegistrationSchemas,
    executorCapabilitySchemas,
    executorInstanceSchemas,
    executorToolSchemas,
    executorWarmSchemas,
    forgeSchemas,
    forgeIssueSchemas,
    forgePullSchemas,
    forgeReviewSchemas,
    forgeWatchSchemas,
    gitBranchSchemas,
    gitTypeSchemas,
    handoffSchemas,
    handshakeSchemas,
    idSchemas,
    lifecycleSchemas,
    nativeSessionSchemas,
    objectSchemas,
    portSchemas,
    previewSchemas,
    privateSecretSchemas,
    projectSchemas,
    queueChangeSchemas,
    requestResultSchemas,
    todoRequestSchemas,
    routeDiagnosticSchemas,
    RouteSchemas,
    scheduledTaskSchemas,
    sessionTransitionSchemas,
    settingSchemas,
    sshProfileSchemas,
    terminalSchemas,
    threadListSchemas,
    threadModeSchemas,
    threadPageSchemas,
    threadSearchSchemas,
    timelineSchemas,
    toolActivitySchemas,
    upgradeSchemas,
    replaySchemas,
    TransportSchema,
    transportLimitSchemas,
    workflowSchemas,
    workspaceSchemas,
    workspaceMoveSchemas,
    worktreeSchemas,
    writingSchemas,
  ]),
  ...requestSchemas,
};

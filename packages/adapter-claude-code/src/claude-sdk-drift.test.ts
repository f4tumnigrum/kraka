import { test, expect } from "bun:test";
import { join } from "node:path";
import { claudeKnownSystem, claudeKnownTypes } from "./native";

const folder = join(import.meta.dir, "../node_modules/@anthropic-ai/claude-agent-sdk");
const sdk = await Bun.file(join(folder, "sdk.d.ts")).text();
const tools = await Bun.file(join(folder, "sdk-tools.d.ts")).text();
const bare = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const source = bare(sdk);
const toolSource = bare(tools);
function declaration(text: string, name: string) {
  const found = new RegExp(`export (?:declare )?(?:type|interface) ${name}\\b[^={]*=?\\s*`).exec(
    text,
  );
  if (!found) throw Error("Missing declaration " + name);
  let depth = 0,
    at = found.index + found[0].length;
  const start = at;
  for (; at < text.length; at++) {
    const c = text[at];
    if (c === "{" || c === "(" || c === "[" || c === "<") depth++;
    else if (c === "}" || c === ")" || c === "]" || c === ">") {
      depth--;
      if (depth === 0 && text[start] === "{" && c === "}") return text.slice(start, at + 1);
    } else if (c === ";" && depth === 0) break;
  }
  return text.slice(start, at);
}
const members = (text: string, name: string) =>
  declaration(text, name)
    .split("|")
    .map((part) => part.trim().replace(/;$/, ""))
    .filter(Boolean);
const literals = (text: string, name: string) =>
  members(text, name).map((part) => part.replace(/^'|'$/g, ""));
function topLevel(body: string) {
  let depth = 0,
    out = "";
  for (const c of body) {
    if (c === "{") {
      depth++;
      if (depth === 1) continue;
    }
    if (c === "}") {
      depth--;
      continue;
    }
    if (depth === 1) out += c;
  }
  return out;
}
const keys = (text: string, name: string) =>
  [...topLevel(declaration(text, name)).matchAll(/^\s*(\w+)\??:/gm)].map((m) => m[1]);
function tag(name: string, field: string) {
  const found = new RegExp(`^\\s*${field}: ('[^']*'(?:\\s*\\|\\s*'[^']*')*);`, "m").exec(
    topLevel(declaration(source, name)),
  );
  return found ? (found[1] ?? "").replace(/'/g, "").split(/\s*\|\s*/) : [];
}

const inventory = {
  SDKAssistantMessage: "assistant: translated (text, thinking, tool_use, server tool blocks)",
  SDKUserMessage: "user: tool results translated, echoes matched to the input",
  SDKUserMessageReplay: "user replay: local command output, ignored",
  SDKResultMessage: "result: round end, usage, cost, failure",
  SDKSystemMessage: "system/init: setup checks and permission mode",
  SDKPartialAssistantMessage: "stream_event: message start/delta, block start/delta",
  SDKCompactBoundaryMessage: "system/compact_boundary: compaction result and token counts",
  SDKStatusMessage: "system/status: ignored, compaction is read from its boundary and result",
  SDKAPIRetryMessage: "system/api_retry: session observation",
  SDKControlRequestProgressMessage: "system/control_request_progress: ignored",
  SDKModelRefusalFallbackMessage: "system/model_refusal_fallback: session observation",
  SDKModelRefusalNoFallbackMessage: "system/model_refusal_no_fallback: session observation",
  SDKLocalCommandOutputMessage: "system/local_command_output: ignored",
  SDKHookStartedMessage: "system/hook_started: ignored, the adapter loads no settings hooks",
  SDKHookProgressMessage: "system/hook_progress: ignored",
  SDKHookResponseMessage: "system/hook_response: ignored",
  SDKPluginInstallMessage: "system/plugin_install: ignored, the adapter installs no plugins",
  SDKToolProgressMessage: "tool_progress: tool progress",
  SDKAuthStatusMessage: "auth_status: ignored, sign-in is read from the account",
  SDKTaskNotificationMessage: "system/task_notification: child settled or shell note",
  SDKTaskStartedMessage: "system/task_started: child started",
  SDKTaskUpdatedMessage: "system/task_updated: child running",
  SDKTaskProgressMessage: "system/task_progress: child active",
  SDKBackgroundTasksChangedMessage: "system/background_tasks_changed: ignored, task_* carry it",
  SDKThinkingTokensMessage: "system/thinking_tokens: ignored, an estimate; usage has the count",
  SDKSessionStateChangedMessage: "system/session_state_changed: ignored, result ends the round",
  SDKWorkerShuttingDownMessage: "system/worker_shutting_down: session observation",
  SDKCommandsChangedMessage: "system/commands_changed: ignored, no runtime capability update",
  SDKNotificationMessage: "system/notification: session observation",
  SDKFilesPersistedEvent: "system/files_persisted: ignored, remote sessions only",
  SDKToolUseSummaryMessage: "tool_use_summary: ignored, not requested",
  SDKMemoryRecallMessage: "system/memory_recall: ignored",
  SDKRateLimitEvent: "rate_limit_event: quota rows, warning, usage-limit failure",
  SDKElicitationCompleteMessage: "system/elicitation_complete: ignored, no elicitation handler",
  SDKPermissionDeniedMessage: "system/permission_denied: session observation",
  SDKPromptSuggestionMessage: "prompt_suggestion: ignored, not requested",
  SDKMirrorErrorMessage: "system/mirror_error: session observation",
  SDKInformationalMessage: "system/informational: session observation",
  SDKConversationResetMessage: "conversation_reset: clear result",
  SDKSessionWritesLostMessage: "system/session_writes_lost: session observation",
};

test("every message the installed SDK declares is one this adapter reads or ignores on purpose", () => {
  const declared = members(source, "SDKMessage");
  expect(declared).toEqual(Object.keys(inventory));
  for (const name of declared) {
    if (name === "SDKResultMessage") continue;
    const [type] = tag(name, "type");
    expect({ name, type: claudeKnownTypes.some((known) => known === type) }).toEqual({
      name,
      type: true,
    });
    if (type !== "system") continue;
    for (const subtype of tag(name, "subtype"))
      expect({
        name,
        subtype:
          subtype.startsWith("task_") || claudeKnownSystem.some((known) => known === subtype),
      }).toEqual({ name, subtype: true });
  }
});

test("result, stop and failure variants match what the adapter classifies", () => {
  expect(tag("SDKResultError", "subtype")).toEqual([
    "error_during_execution",
    "error_max_turns",
    "error_max_budget_usd",
    "error_max_structured_output_retries",
  ]);
  expect(literals(source, "TerminalReason")).toEqual([
    "blocking_limit",
    "rapid_refill_breaker",
    "prompt_too_long",
    "image_error",
    "model_error",
    "api_error",
    "malformed_tool_use_exhausted",
    "aborted_streaming",
    "aborted_tools",
    "stop_hook_prevented",
    "hook_stopped",
    "tool_deferred",
    "max_turns",
    "background_requested",
    "completed",
    "budget_exhausted",
    "structured_output_retry_exhausted",
    "tool_deferred_unavailable",
    "turn_setup_failed",
  ]);
  expect(literals(source, "SDKStartupFailureReason")).toEqual([
    "org_pin_api_key_conflict",
    "provider_not_allowed",
    "org_verify_failed",
    "org_pin_mismatch",
    "managed_settings_invalid",
    "remote_settings_required_unavailable",
    "gateway_signin_required",
    "gateway_access_denied",
    "proxy_invalid",
    "temp_dir_unusable",
    "cwd_unavailable",
    "shell_tool_missing",
    "session_held_by_background",
    "worktree_resume_refused",
    "worktree_unverified",
    "cli_version_too_old",
    "bypass_root",
    "org_config_required_unavailable",
    "org_config_refused",
    "sandbox_required_unavailable",
    "initialize_not_first",
    "config_file_invalid",
    "managed_settings_not_delivered",
    "initialize_fields_not_delivered",
    "sideload_flags_disabled",
    "resume_target_not_found",
    "consumer_terms_review_in_terminal",
    "consumer_terms_accept_on_web",
  ]);
  expect(literals(source, "SDKAssistantMessageError")).toEqual([
    "authentication_failed",
    "oauth_org_not_allowed",
    "account_on_hold",
    "verification_required",
    "billing_error",
    "rate_limit",
    "overloaded",
    "invalid_request",
    "model_not_found",
    "server_error",
    "unknown",
    "max_output_tokens",
    "cloud_credential_error",
  ]);
  expect(literals(source, "PermissionMode")).toEqual([
    "default",
    "acceptEdits",
    "bypassPermissions",
    "plan",
    "dontAsk",
    "auto",
  ]);
  expect(literals(source, "PermissionUpdateDestination")).toEqual([
    "userSettings",
    "projectSettings",
    "localSettings",
    "session",
    "cliArg",
  ]);
});

test("usage, model usage, rate-limit and context fields match the ones the adapter reads", () => {
  expect(keys(source, "ModelUsage")).toEqual([
    "inputTokens",
    "outputTokens",
    "thinkingTokens",
    "cacheReadInputTokens",
    "cacheCreationInputTokens",
    "cacheCreationEphemeral5mInputTokens",
    "cacheCreationEphemeral1hInputTokens",
    "webSearchRequests",
    "costUSD",
    "contextWindow",
    "maxOutputTokens",
    "canonicalModel",
    "provider",
    "costBasis",
  ]);
  expect(keys(source, "SDKRateLimitInfo")).toEqual([
    "status",
    "resetsAt",
    "rateLimitType",
    "utilization",
    "overageStatus",
    "overageResetsAt",
    "overageDisabledReason",
    "isUsingOverage",
    "overageInUse",
    "overageEnabled",
    "surpassedThreshold",
    "limitScope",
    "errorCode",
    "canUserPurchaseCredits",
    "hasChargeableSavedPaymentMethod",
  ]);
  expect(tag("SDKRateLimitInfo", "status")).toEqual(["allowed", "allowed_warning", "rejected"]);
  expect(keys(source, "SDKControlGetContextUsageResponse")).toContain("autoCompactThreshold");
  expect(keys(source, "SDKCompactBoundaryMessage")).toContain("compact_metadata");
});

test("hook events, built-in tools and session controls match the inventory", () => {
  expect(literals(source, "HookEvent")).toEqual([
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "PostToolBatch",
    "Notification",
    "UserPromptSubmit",
    "UserPromptExpansion",
    "SessionStart",
    "SessionEnd",
    "Stop",
    "StopFailure",
    "Interrupt",
    "SubagentStart",
    "SubagentStop",
    "PreCompact",
    "PostCompact",
    "PreModelSwitch",
    "PostModelSwitch",
    "PermissionRequest",
    "PermissionDenied",
    "Setup",
    "TeammateIdle",
    "TaskCreated",
    "TaskCompleted",
    "Elicitation",
    "ElicitationResult",
    "ConfigChange",
    "WorktreeCreate",
    "WorktreeRemove",
    "InstructionsLoaded",
    "CwdChanged",
    "FileChanged",
    "DirectoryAdded",
    "MessageDisplay",
    "PreSkillShellCommand",
  ]);
  expect(members(toolSource, "ToolInputSchemas")).toEqual([
    "AgentInput",
    "BashInput",
    "ExitPlanModeInput",
    "FileEditInput",
    "FileReadInput",
    "FileWriteInput",
    "GlobInput",
    "GrepInput",
    "TaskStopInput",
    "ListMcpResourcesInput",
    "RefreshMcpToolsInput",
    "McpInput",
    "NotebookEditInput",
    "ReadMcpResourceDirInput",
    "ReadMcpResourceInput",
    "ReportFindingsInput",
    "TodoWriteInput",
    "WebFetchInput",
    "WebSearchInput",
    "AskUserQuestionInput",
    "SendFeedbackInput",
    "ClaudeDesignInput",
    "ProjectsInput",
    "EnterPlanModeInput",
    "TaskCreateInput",
    "TaskGetInput",
    "TaskUpdateInput",
    "TaskListInput",
    "WorkflowInput",
    "CronCreateInput",
    "CronDeleteInput",
    "CronListInput",
    "ScheduleWakeupInput",
    "RemoteTriggerInput",
    "ShowOnboardingRolePickerInput",
    "OfferChromeSetupInput",
    "ReadNotificationsInput",
    "MonitorInput",
    "ProposeSkillsInput",
    "ProposeGoalInput",
    "ArtifactInput",
    "PushNotificationInput",
    "EnterWorktreeInput",
    "ExitWorktreeInput",
    "ToolOutputSchemas",
  ]);
  expect(keys(toolSource, "BashOutput")).toContain("backgroundTaskId");
  expect(keys(toolSource, "BashOutput")).toContain("persistedOutputPath");
  expect(keys(toolSource, "BashOutput")).toContain("returnCodeInterpretation");
  const query = topLevel(declaration(source, "Query"));
  expect([...query.matchAll(/^\s{4}(\w+)\(/gm)].map((m) => m[1]).sort()).toEqual(
    [
      "accountInfo",
      "applyFlagSettings",
      "backgroundTasks",
      "close",
      "getContextUsage",
      "initializationResult",
      "interrupt",
      "mcpServerStatus",
      "readFile",
      "readMcpResource",
      "reconnectMcpServer",
      "reinitialize",
      "reloadOutputStyles",
      "reloadPlugins",
      "reloadSkills",
      "rewindFiles",
      "seedReadState",
      "setMaxThinkingTokens",
      "setMcpPermissionModeOverride",
      "setMcpServers",
      "setModel",
      "setPermissionMode",
      "stopTask",
      "streamInput",
      "supportedAgents",
      "supportedCommands",
      "supportedModels",
      "toggleMcpServer",
      "updateSettings",
      "usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET",
    ].sort(),
  );
});

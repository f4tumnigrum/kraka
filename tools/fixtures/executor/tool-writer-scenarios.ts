import { forgePublicationWriter } from "../forge/forge-publication-writer";
import { forgeWatchWriter } from "../forge/forge-watch-writer";
import { threadSearchWriter } from "../thread/thread-search-writer";
import { worktreeMoveWriter } from "../worktree/worktree-move-writer";
import { executorToolsWriter } from "./executor-tools-writer";
import { gatedDispatchWriter } from "./gated-dispatch-writer";
import type { ToolWriterScenario } from "./tool-writer-scenario";

export const toolWriterScenarios = {
  "executor-tools": executorToolsWriter,
  "forge-publication": forgePublicationWriter,
  "forge-watch": forgeWatchWriter,
  "gated-dispatch": gatedDispatchWriter,
  "thread-search": threadSearchWriter,
  "worktree-move": worktreeMoveWriter,
} satisfies Record<string, ToolWriterScenario>;
export type ToolWriterName = keyof typeof toolWriterScenarios;

import { forgePublicationWriter } from "../forge/forge-publication-writer";
import { forgeWatchWriter } from "../forge/forge-watch-writer";
import { threadSearchWriter } from "../thread/thread-search-writer";
import { worktreeMoveWriter } from "../worktree/worktree-move-writer";
import { executorToolsWriter } from "./executor-tools-writer";
import { gatedDispatchWriter } from "./gated-dispatch-writer";
import type { ToolWriterScenario } from "./tool-writer-scenario";

/**
 * The writers a tool scenario can start, by the name a test passes to `toolScenario`. A case
 * that needs a writer of its own adds a module that exports a ToolWriterScenario and one line
 * here. A writer that needs another executor family, or that reports ready some other way, is
 * not one of these: it is a main program of its own, started by its own fixture.
 */
export const toolWriterScenarios = {
  "executor-tools": executorToolsWriter,
  "forge-publication": forgePublicationWriter,
  "forge-watch": forgeWatchWriter,
  "gated-dispatch": gatedDispatchWriter,
  "thread-search": threadSearchWriter,
  "worktree-move": worktreeMoveWriter,
} satisfies Record<string, ToolWriterScenario>;
export type ToolWriterName = keyof typeof toolWriterScenarios;

import { runClaudeHistoryWorker } from "./history-worker";

await runClaudeHistoryWorker(process.argv[2]);

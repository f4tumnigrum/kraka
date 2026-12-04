import type { ClaudeCodeSessionHandle } from "./session";
import { SparePool } from "./spare-pool";

export const claudeSpares = new SparePool<ClaudeCodeSessionHandle>({ guardExit: true });
export const closeClaudeSpares = () => claudeSpares.closeAll();

import { join } from "node:path";

/** The stand-in Claude command line of this directory, by absolute path. A fixture spawns or compiles it. */
export const claudeCliPeerEntry = join(import.meta.dir, "claude-cli-peer.ts");

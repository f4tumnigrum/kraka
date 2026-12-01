import { join } from "node:path";

/** The stand-in OpenCode server of this directory, by absolute path. A fixture spawns or compiles it. */
export const openCodePeerEntry = join(import.meta.dir, "opencode-peer.ts");

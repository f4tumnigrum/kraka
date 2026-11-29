// Live cases 5; required groups ["1.", "2.", "3.", "4.", "5."]
// Live junit native-session-import.xml
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildNativePeers, openNativeImport, type NativePeers } from "../fixtures/native-import-daemon";
import { seeds, type Family } from "../fixtures/native-history";
import { removeFixtureState } from "../fixtures/replay-process";

let root: string, peers: NativePeers;
beforeAll(async () => {
  expect(Bun.version).toBe("1.4.5");
  root = await mkdtemp(join(tmpdir(), "kraka-s40-peers-"));
  peers = await buildNativePeers(root);
}, 180_000);
afterAll(async () => {
  if (root) await removeFixtureState(root);
}, 60_000);
const families: Family[] = ["codex", "claude-code", "pi", "acp"];

test("1. Four history sources in the selected project (J-1.1)", async () => {
  const f = await openNativeImport(peers);
  try {
    for (const family of families) {
      const instance = f.instances[family];
      const listed = await f.rpc(
        0,
        "executor.listNativeSessions",
        { projectId: f.projectId, instanceId: instance.id, cursor: null },
        "nativeSessionsListed",
      );
      console.log(JSON.stringify(listed));
    }
  } finally {
    console.log(JSON.stringify(await f.close()).slice(0, 3000));
  }
}, 120_000);

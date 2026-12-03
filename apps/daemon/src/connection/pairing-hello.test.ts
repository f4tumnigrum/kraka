import { expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { DEVICE_ADMIN_MINOR } from "@kraka/protocol";
import WebSocket from "ws";
import { localOwnerState, ownerAccess } from "../../testing/local-writer";
import { replayScriptExecutor } from "../../testing/replay-scripts";
import { advertisedMinor } from "../signed-requests/registry";
import { listenBrowserDaemon } from "./browser-daemon";

async function pairingHello(origin: string) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const socket = new WebSocket(
    `${origin.replace(/^http/, "ws")}/ws?nonce=${nonce}`,
    "kraka.flow.v1",
    {
      origin,
    },
  );
  try {
    const first = await new Promise<string>((resolve, reject) => {
      socket.once("message", (data) => resolve(String(data)));
      socket.once("error", reject);
      socket.once("close", (code) => reject(Error(`closed ${code}`)));
    });
    return (
      JSON.parse(first) as {
        message: { kind: string; protocolVersion: { major: number; minor: number } };
      }
    ).message;
  } finally {
    socket.close();
  }
}

test("the pairing peer of a daemon with a writer advertises the writer's protocol minor, so applicants send their label", async () => {
  const state = localOwnerState();
  (await ownerAccess(state.directory, state.privateKey)).host.close();
  const daemon = await listenBrowserDaemon(
    state.directory,
    { host: "127.0.0.1", port: 0 },
    { families: [replayScriptExecutor({ paceMs: 0 }).family] },
  );
  try {
    const hello = await pairingHello(daemon.ready.origin);
    expect(hello.kind).toBe("server.hello");
    expect(hello.protocolVersion).toEqual({ major: 1, minor: advertisedMinor });
    expect(hello.protocolVersion.minor).toBeGreaterThanOrEqual(DEVICE_ADMIN_MINOR);
  } finally {
    await daemon.shutdown();
    rmSync(state.directory, { recursive: true, force: true });
  }
}, 60_000);

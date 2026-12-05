import { expect, test } from "bun:test";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { readInstancePublication } from "@kraka/environment";
import { removeFixtureState, within } from "../shared/replay-process";

const entry = join(import.meta.dir, "replay-daemon.ts");
const message = v.variant("event", [
  v.object({
    event: v.literal("ready"),
    origin: v.string(),
    restarted: v.boolean(),
    instanceId: v.string(),
    models: v.record(v.string(), v.string()),
  }),
  v.object({ event: v.literal("released"), count: v.number() }),
  v.object({ event: v.literal("stopped") }),
]);

function start(stateDir: string, scripts: string) {
  const child = Bun.spawn(
    [process.execPath, entry, "--state-dir", stateDir, "--scripts", scripts],
    { stdin: "pipe", stdout: "pipe", stderr: "ignore" },
  );
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  async function next() {
    for (;;) {
      const end = buffered.indexOf("\n");
      if (end >= 0) {
        const line = buffered.slice(0, end);
        buffered = buffered.slice(end + 1);
        return v.parse(message, JSON.parse(line));
      }
      const chunk = await reader.read();
      if (chunk.done) throw Error("The replay daemon ended early");
      buffered += decoder.decode(chunk.value, { stream: true });
    }
  }
  return {
    next: () => within(next(), 30_000, "a replay daemon message"),
    send(line: string) {
      child.stdin.write(`${line}\n`);
      child.stdin.flush();
    },
    async stop() {
      this.send("stop");
      const stopped = await this.next();
      await child.exited;
      return stopped;
    },
    kill: () => child.kill(),
  };
}

test("a replay-script daemon starts, restarts on the same state with fresh scripts and serves its origin", async () => {
  const stateDir = join(
    await realpath(await mkdtemp(join(tmpdir(), "kraka-replay-daemon-"))),
    "state",
  );
  const first = start(stateDir, "long-turn,tool-turn");
  try {
    const ready = await first.next();
    expect(ready).toMatchObject({
      event: "ready",
      restarted: false,
      instanceId: "replay-script",
      models: { "long-turn": "replay-long", "tool-turn": "replay-tools" },
    });
    if (ready.event !== "ready") throw Error("Expected ready");
    expect((await fetch(new URL("/", ready.origin))).status).toBe(200);
    const published = await readInstancePublication(stateDir);
    const socket = new URL("/ws", ready.origin);
    socket.protocol = "ws:";
    expect(published?.endpoint).toBe(socket.href);
    first.send("release");
    expect(await first.next()).toEqual({ event: "released", count: 0 });
    expect(await first.stop()).toEqual({ event: "stopped" });
    const second = start(stateDir, "conversation");
    try {
      expect(await second.next()).toMatchObject({
        event: "ready",
        restarted: true,
        models: { conversation: "replay-conversation" },
      });
      expect(await second.stop()).toEqual({ event: "stopped" });
    } finally {
      second.kill();
    }
  } finally {
    first.kill();
    await removeFixtureState(join(stateDir, ".."));
  }
}, 90_000);

import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import type { SshChild } from "./ssh-forward";

export async function freeLoopbackPort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  server.close();
  await once(server, "close");
  if (!address || typeof address === "string") throw Error("No loopback port available");
  return address.port;
}

export function spawnSystemSsh(args: readonly string[]): SshChild {
  const child = spawn("ssh", [...args], {
    stdio: ["ignore", "ignore", "pipe"],
    shell: false,
    windowsHide: true,
  });
  const listeners: Array<(line: string) => void> = [];
  const output = createInterface({ input: child.stderr, crlfDelay: Infinity });
  output.on("line", (line) => {
    for (const listener of listeners) listener(line);
  });
  const exited = new Promise<void>((resolve) => {
    child.once("error", () => resolve());
    child.once("close", () => resolve());
  });
  return {
    pid: child.pid ?? -1,
    lines(listener) {
      listeners.push(listener);
    },
    exited,
    kill() {
      child.kill();
    },
  };
}

import { spawn } from "node:child_process";
import { closeSync, constants, mkdirSync, openSync, readFileSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { inspectInstancePublication } from "@kraka/environment";
import { listenOwnerStandIn } from "./owner-stand-in";

export const socketRecord = "desktop-interface-socket.json";

export const fixtureEnv = {
  bun: "KRAKA_FIXTURE_BUN",
  daemon: "KRAKA_FIXTURE_DAEMON",
  interface: "KRAKA_FIXTURE_INTERFACE",
  pace: "KRAKA_FIXTURE_PACE",
  control: "KRAKA_FIXTURE_CONTROL",
} as const;

function stateDirOf(args: string[], json: boolean) {
  const { values } = parseArgs({
    args,
    options: { "state-dir": { type: "string" }, json: { type: "boolean" } },
    allowPositionals: false,
  });
  const stateDir = values["state-dir"];
  if (!stateDir || (json && !values.json)) throw Error("Expected --state-dir DIR");
  return resolve(stateDir);
}

async function instance(stateDir: string) {
  const observed = await inspectInstancePublication(stateDir);
  if (observed === "unconfirmed") throw Error("Writer present or inaccessible");
  if (observed === "stopped") return null;
  let listening: { readonly origin: string; readonly pid: number };
  try {
    listening = JSON.parse(readFileSync(join(stateDir, socketRecord), "utf8")) as typeof listening;
  } catch {
    throw Error("Writer present but not yet listening");
  }
  if (listening.pid !== observed.pid) throw Error("Writer present but not yet listening");
  const endpoint = new URL("/ws", listening.origin);
  endpoint.protocol = "ws:";
  return { ...observed, endpoint: endpoint.href };
}

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "")
    throw Error(`The desktop fixture launcher needs ${name}`);
  return value;
}

async function serve(stateDir: string) {
  const controlPath = required(fixtureEnv.control);
  const child = Bun.spawn(
    [
      required(fixtureEnv.bun),
      required(fixtureEnv.daemon),
      "--state-dir",
      stateDir,
      "--interface",
      required(fixtureEnv.interface),
      "--pace",
      process.env[fixtureEnv.pace] ?? "40",
      "--scratch",
      `${stateDir}-fixture`,
      "--tailscale-path",
      `${stateDir}-fixture/bin`,
    ],
    { stdin: "pipe", stdout: "pipe", stderr: openSync(`${stateDir}-daemon.log`, "a") },
  );
  const asking = new Map<string, Socket>();
  let ready: Record<string, unknown> | null = null;
  const announced = Promise.withResolvers<void>();
  const server = createServer((socket) => {
    socket.setEncoding("utf8");
    const lines = createInterface({ input: socket, crlfDelay: Infinity });
    lines.on("line", (line) => {
      let message: { readonly id?: unknown; readonly op?: unknown };
      try {
        message = JSON.parse(line) as typeof message;
      } catch {
        return;
      }
      const id = String(message.id);
      if (message.op === "ready") {
        socket.write(`${JSON.stringify({ response: id, value: ready })}\n`);
        return;
      }
      if (message.op === "shutdown") {
        socket.write(`${JSON.stringify({ response: id, value: true })}\n`);
        void end(0);
        return;
      }
      if (message.op === "kill") {
        child.kill("SIGKILL");
        socket.write(`${JSON.stringify({ response: id, value: true })}\n`);
        return;
      }
      asking.set(id, socket);
      child.stdin.write(`${line}\n`);
    });
    socket.on("error", () => socket.destroy());
  });
  let ending: Promise<void> | null = null;
  let owner: Awaited<ReturnType<typeof listenOwnerStandIn>> | null = null;
  const end = (code: number) => {
    ending ??= (async () => {
      await owner?.close();
      if (child.exitCode === null && child.signalCode === null) {
        child.stdin.write(`${JSON.stringify({ id: "stop", op: "stop" })}\n`);
        await Promise.race([child.exited, Bun.sleep(10_000)]);
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        await child.exited;
      }
      server.close();
      await rm(controlPath, { force: true });
      process.exit(code);
    })();
    return ending;
  };
  void (async () => {
    const decoder = new TextDecoder();
    let buffered = "";
    for await (const chunk of child.stdout) {
      buffered += decoder.decode(chunk, { stream: true });
      for (let at = buffered.indexOf("\n"); at !== -1; at = buffered.indexOf("\n")) {
        const line = buffered.slice(0, at);
        buffered = buffered.slice(at + 1);
        let message: Record<string, unknown>;
        try {
          message = JSON.parse(line) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (message["event"] === "ready") {
          ready = { ...message, daemonPid: child.pid, launcherPid: process.pid };
          announced.resolve();
          continue;
        }
        const id = message["response"];
        if (typeof id === "string") {
          asking.get(id)?.write(`${line}\n`);
          asking.delete(id);
        }
      }
    }
  })();
  void child.exited.then(() => {
    announced.reject(Error("The replay daemon exited before it was ready"));
    void end(ending === null ? 1 : 0);
  });
  await announced.promise;
  const observed = await inspectInstancePublication(stateDir);
  if (typeof observed === "string") throw Error(`The replay daemon is ${observed}`);
  if (process.platform !== "win32")
    owner = await listenOwnerStandIn(stateDir, join(stateDir, "web-fixture.json"));
  await writeFile(
    join(stateDir, socketRecord),
    JSON.stringify({ origin: ready?.["origin"], pid: observed.pid }),
    { mode: 0o600 },
  );
  await rm(controlPath, { force: true });
  await new Promise<void>((settle) => server.listen(controlPath, settle));
  process.once("SIGTERM", () => void end(0));
  process.once("SIGINT", () => void end(0));
}

function selfScript(): string[] {
  return import.meta.path.startsWith("/$bunfs/") || import.meta.path.includes("~BUN")
    ? []
    : [import.meta.path];
}

async function ensure(stateDir: string) {
  const deadline = Date.now() + 30_000;
  let started = false;
  for (;;) {
    const observed = await inspectInstancePublication(stateDir).catch(() => "unconfirmed" as const);
    if (observed === "stopped" && !started) {
      started = true;
      mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      const log = openSync(
        join(stateDir, "background.log"),
        constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND,
        0o600,
      );
      try {
        spawn(process.execPath, [...selfScript(), "serve", "--state-dir", stateDir], {
          detached: true,
          stdio: ["ignore", log, log],
        }).unref();
      } finally {
        closeSync(log);
      }
    }
    const publication = await instance(stateDir).catch(() => null);
    if (publication !== null) return { kind: started ? "started" : "running", publication };
    if (Date.now() > deadline)
      throw Error(`The environment at ${stateDir} did not become ready in time`);
    await Bun.sleep(100);
  }
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "instance") {
    process.stdout.write(`${JSON.stringify(await instance(stateDirOf(rest, true)))}\n`);
  } else if (command === "ensure") {
    process.stdout.write(`${JSON.stringify(await ensure(stateDirOf(rest, true)))}\n`);
  } else if (command === "serve") {
    await serve(stateDirOf(rest, false));
  } else {
    process.stderr.write("The desktop fixture launcher answers instance, ensure and serve\n");
    process.exit(2);
  }
}

import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EnvironmentId } from "@kraka/protocol";
import { localDaemon, type DaemonCommands, type DaemonOutput } from "./local-daemon";

const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
});

const publication = {
  pid: 4242,
  environmentId: "env-local" as EnvironmentId,
  instanceId: "instance-1",
  endpoint: "ws://127.0.0.1:1/ws",
};
const instance = { environmentId: publication.environmentId, endpoint: publication.endpoint };

const done = (value: unknown): DaemonOutput => ({
  stdout: `${JSON.stringify(value)}\n`,
  stderr: "",
  failed: null,
});

async function place() {
  const home = await mkdtemp(join(tmpdir(), "kraka-local-daemon-"));
  made.push(home);
  return {
    folders: {
      platform: process.platform,
      home,
      env: { KRAKA_LAUNCHER: "/opt/kraka", KRAKA_STATE_DIR: join(home, "state") },
      uid: process.getuid?.(),
    },
    installed: () => Promise.reject(Error("not installed")),
  };
}

function recording(answer: (args: readonly string[]) => DaemonOutput, log = "") {
  const calls: string[][] = [];
  const commands: DaemonCommands = {
    run: async (launcher, args) => {
      calls.push([launcher, ...args]);
      return answer(args);
    },
    log: async () => log,
  };
  return { calls, commands };
}

test("a running environment is used as it is and nothing is started", async () => {
  const where = await place();
  const { calls, commands } = recording(() => done(publication));
  const daemon = localDaemon({ ...where, commands });
  let starting = 0;
  expect(await daemon.ensure(() => (starting += 1))).toEqual({ kind: "running", instance });
  expect(calls).toEqual([
    ["/opt/kraka", "instance", "--state-dir", join(where.folders.home, "state"), "--json"],
  ]);
  expect(starting).toBe(0);
});

test("a stopped environment is ensured through the daemon, once even when two windows ask together", async () => {
  let running = false;
  const where = await place();
  const { calls, commands } = recording((args) => {
    if (args[0] === "instance") return running ? done(publication) : done(null);
    running = true;
    return done({ kind: "started", publication });
  });
  const daemon = localDaemon({ ...where, commands });
  let starting = 0;
  const [first, second] = await Promise.all([
    daemon.ensure(() => (starting += 1)),
    daemon.ensure(() => (starting += 1)),
  ]);
  expect(first).toEqual({ kind: "running", instance });
  expect(second).toEqual({ kind: "running", instance });
  expect(calls.map((call) => call[1])).toEqual(["instance", "ensure", "instance"]);
  expect(calls[1]).toEqual([
    "/opt/kraka",
    "ensure",
    "--state-dir",
    join(where.folders.home, "state"),
    "--json",
  ]);
  expect(starting).toBe(1);
});

test("an environment whose ownership cannot be confirmed yet is left to ensure, which waits for it", async () => {
  const { calls, commands } = recording((args) =>
    args[0] === "instance"
      ? { stdout: "", stderr: "Writer present or inaccessible", failed: "exit 1" }
      : done({ kind: "running", publication }),
  );
  const daemon = localDaemon({ ...(await place()), commands });
  expect(await daemon.ensure(() => undefined)).toEqual({ kind: "running", instance });
  expect(calls.map((call) => call[1])).toEqual(["instance", "ensure"]);
});

test("a daemon that cannot start reports its error output and background log for the details", async () => {
  const { commands } = recording(
    (args) =>
      args[0] === "instance"
        ? done(null)
        : {
            stdout: "",
            stderr: "The background environment exited with status 1\n",
            failed: "exit 1",
          },
    "kraka: the state directory is not private\n",
  );
  const daemon = localDaemon({ ...(await place()), commands });
  expect(await daemon.ensure(() => undefined)).toEqual({
    kind: "failed",
    detail:
      "The background environment exited with status 1\n\nbackground.log:\nkraka: the state directory is not private",
  });
});

test("with no launcher the app falls back to saved routes", async () => {
  const where = await place();
  const { calls, commands } = recording(() => done(publication));
  const daemon = localDaemon({
    folders: { ...where.folders, env: { KRAKA_STATE_DIR: where.folders.env.KRAKA_STATE_DIR } },
    installed: where.installed,
    commands,
  });
  expect(await daemon.ensure(() => undefined)).toEqual({ kind: "absent" });
  expect(calls).toEqual([]);
});

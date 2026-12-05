import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { lstat, mkdtemp, readFile, readlink, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as v from "valibot";
import type {
  DesktopAddStep,
  DesktopIpcPush,
  DesktopWorkPush,
  DesktopWorkReply,
  EnvironmentId,
} from "@kraka/protocol";
import type { SessionSnapshot } from "@kraka/client-runtime";
import { openLocalInputs } from "@kraka/client-runtime/sqlite";
import {
  desktopDeviceLabel,
  desktopPairing,
  openMachines,
  openRemoteMachine,
  registeredEnvironments,
  sshPlaces,
  systemSshAdding,
  systemSshLink,
  workGate,
} from "@kraka/desktop/testing";
import {
  fixtureRelease,
  sshMachineUnavailable,
  startSshMachine,
  type SshMachine,
} from "../fixtures/ssh/ssh-machine";

type Contents = {
  readonly mainFrame: { readonly url: string };
  readonly isDestroyed: () => boolean;
  readonly send: (channel: string, message: DesktopIpcPush) => void;
};

const page = "kraka://app/";
const installed = process.env.KRAKA_SSH_RELEASE_PREFIX ?? null;
let version = "0.0.0-ssh-fixture";
let prefix = "";
const repo = resolve(import.meta.dir, "..", "..");
const pushes: DesktopIpcPush[] = [];
const contents: Contents = {
  mainFrame: { url: page },
  isDestroyed: () => false,
  send: (_channel, message) => {
    pushes.push(message);
  },
};
const localService = {
  handle: async (): Promise<DesktopWorkReply> => ({ kind: "done", value: null }),
  forget: () => undefined,
  foreground: () => undefined,
  start: () => undefined,
  suspend: () => undefined,
  close: async () => undefined,
  environment: () => null,
};

let scratch = "";
let remote: SshMachine | null = null;
let storage: ReturnType<typeof openLocalInputs> | null = null;
let machines: ReturnType<typeof openMachines> | null = null;
let gate: ReturnType<typeof workGate<Contents["mainFrame"], Contents>> | null = null;
let added: EnvironmentId | null = null;

async function trial(): Promise<string | null> {
  const missing = sshMachineUnavailable();
  if (missing !== null) return missing;
  try {
    remote = await startSshMachine(await realpath(tmpdir()));
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

const unavailable = await trial();
if (unavailable !== null) console.warn(`Skipping the SSH machine cases: ${unavailable}`);

async function ask(message: unknown): Promise<DesktopWorkReply> {
  if (!gate) throw Error("No gate");
  return gate({ sender: contents, senderFrame: contents.mainFrame }, message);
}

async function answer(message: unknown): Promise<unknown> {
  const reply = await ask(message);
  if (reply.kind !== "done") throw Error(`Refused ${JSON.stringify(message)}: ${reply.failure}`);
  return reply.value;
}

async function until<T>(read: () => T | undefined | null | false, what: string, ms = 60_000) {
  const end = performance.now() + ms;
  for (;;) {
    const found = read();
    if (found) return found;
    if (performance.now() > end) throw Error(`Timed out waiting for ${what}`);
    await Bun.sleep(25);
  }
}

async function untilAsync<T>(read: () => Promise<T | null>, what: string, ms = 60_000) {
  const end = performance.now() + ms;
  for (;;) {
    const found = await read();
    if (found !== null) return found;
    if (performance.now() > end) throw Error(`Timed out waiting for ${what}`);
    await Bun.sleep(100);
  }
}

function stepsOf(addition: string): DesktopAddStep[] {
  return pushes.flatMap((push) =>
    "machines" in push && push.machines.kind === "addition" && push.machines.addition === addition
      ? [push.machines.step]
      : [],
  );
}

function listedMachines() {
  const found = [...pushes]
    .reverse()
    .find((push) => "machines" in push && push.machines.kind === "list");
  return found && "machines" in found && found.machines.kind === "list"
    ? found.machines.machines
    : null;
}

function workOf(machine: string, from = 0): DesktopWorkPush[] {
  return pushes
    .slice(from)
    .flatMap((push) => ("work" in push && push.machine === machine ? [push.work] : []));
}

function phase(machine: string, from = 0): SessionSnapshot["phase"] | null {
  const state = workOf(machine, from)
    .reverse()
    .find((push) => push.kind === "state");
  return state?.kind === "state" ? (state.session as SessionSnapshot).phase : null;
}

async function settled(addition: string) {
  return until(() => {
    const last = stepsOf(addition).at(-1);
    return last && (last.kind === "added" || last.kind === "failed") ? last : null;
  }, `addition ${addition} to settle`);
}

async function begin(destination: string): Promise<string> {
  const value = v.parse(
    v.object({ addition: v.string() }),
    await answer({ machines: { kind: "addSsh", destination } }),
  );
  return value.addition;
}

async function forwards(): Promise<number[]> {
  if (!remote) return [];
  const listed = Bun.spawnSync(["ps", "-axo", "pid=,command="], { stdout: "pipe" });
  return listed.stdout
    .toString()
    .split("\n")
    .filter((line) => line.includes(remote?.config ?? "") && line.includes(" -N "))
    .map((line) => Number(line.trim().split(/\s+/)[0]));
}

async function remoteJson(command: string): Promise<unknown> {
  if (!remote) throw Error("No remote");
  const ran = await remote.run(`"$HOME/.kraka/bin/kraka" ${command}`);
  if (ran.code !== 0) throw Error(`${command} failed: ${ran.stderr}`);
  return JSON.parse(ran.stdout);
}

function openAll() {
  const machine = remote;
  if (!storage || !machine) throw Error("No storage");
  const catalog = storage.state;
  const desk = join(scratch, "desk");
  const devices = join(scratch, "device");
  const places = sshPlaces(
    { KRAKA_SSH_CONFIG: machine.config, KRAKA_SSH_KNOWN_HOSTS: machine.knownHosts },
    scratch,
    true,
  );
  const pair = desktopPairing(devices, desktopDeviceLabel("Fixture Mac"));
  machines = openMachines({
    local: () => localService,
    remote: (environmentId, hooks) =>
      openRemoteMachine({
        desk,
        devices,
        catalog,
        environmentId,
        hooks,
        renewal: null,
        ssh: systemSshLink({ places, environmentId, catalog }),
      }),
    state: catalog,
    pair,
    ssh: systemSshAdding({ places, home: scratch, prefix, pair }),
  });
  const service = machines;
  gate = workGate<Contents["mainFrame"], Contents>({
    channel: "kraka:work-push",
    isPage: (url) => url === page,
    isWindow: (each) => each === contents,
    service,
    watch: () => undefined,
  });
  service.start();
}

beforeAll(async () => {
  if (unavailable !== null) return;
  scratch = await realpath(await mkdtemp(join(tmpdir(), "kraka-desktop-ssh-")));
  if (installed === null) {
    prefix = join(scratch, "prefix");
    await fixtureRelease(prefix, version, [
      process.execPath,
      join(repo, "apps", "daemon", "src", "index.ts"),
    ]);
  } else {
    prefix = installed;
    version = v.parse(
      v.object({ version: v.string() }),
      JSON.parse(await readFile(join(prefix, "bin", "active.json"), "utf8")),
    ).version;
  }
  storage = openLocalInputs(join(scratch, "work.sqlite"));
  openAll();
  await answer({ machines: { kind: "watch" } });
}, 60_000);

afterAll(async () => {
  await machines?.close();
  storage?.close();
  await remote?.stop();
  if (scratch) await rm(scratch, { recursive: true, force: true });
}, 60_000);

test.skipIf(unavailable !== null)(
  "the hosts come from the given SSH config and known hosts, and an unknown host key stops the addition",
  async () => {
    const hosts = v.parse(v.array(v.string()), await answer({ machines: { kind: "sshHosts" } }));
    expect(hosts).toContain("kraka-ssh-machine");
    expect(hosts).toContain("kraka-ssh-stranger");
    expect(hosts).not.toContain("*");
    const addition = await begin("kraka-ssh-stranger");
    expect(await settled(addition)).toEqual({ kind: "failed", problem: "hostKey", detail: null });
    expect(existsSync(join(remote?.home ?? "", ".kraka"))).toBe(false);
  },
  60_000,
);

test.skipIf(unavailable !== null)(
  "a machine without Kraka gets this computer's release, starts, and is added once the person sees both codes match",
  async () => {
    const machine = remote;
    if (!machine) throw Error("No remote");
    const addition = await begin("kraka-ssh-machine");
    const reached = await until(
      () =>
        stepsOf(addition).find(
          (each) => each.kind === "failed" || (each.kind === "confirming" && each.remote?.code),
        ),
      "both codes",
      120_000,
    );
    if (reached.kind !== "confirming")
      throw Error(`The addition failed: ${JSON.stringify(stepsOf(addition))}`);
    const shown = reached;
    const stages = stepsOf(addition).flatMap((step) =>
      step.kind === "preparing" ? [step.stage] : [],
    );
    expect(stages).toEqual(["checking", "installing", "starting", "inviting", "forwarding"]);
    const here = shown.code;
    const there = shown.remote?.code;
    const pending = v.parse(
      v.array(v.object({ confirmationCode: v.string(), label: v.nullable(v.string()) })),
      await remoteJson("device pending --json"),
    );
    expect(pending.map((each) => each.confirmationCode)).toEqual([there ?? ""]);
    expect(pending[0]?.label).toBe("Kraka desktop on Fixture Mac");
    if (here !== there) throw Error("The codes differ, so the person would not approve");
    expect(await answer({ machines: { kind: "approve", addition } })).toBe(true);
    const done = await settled(addition);
    expect(done).toMatchObject({ kind: "added" });
    if (done.kind !== "added") throw Error("Not added");
    added = done.machine as EnvironmentId;
    expect(await readlink(join(machine.home, ".kraka", "bin"))).toBe(`releases/${version}`);
    expect((await lstat(join(machine.home, ".kraka", "releases", version, "kraka"))).isFile()).toBe(
      true,
    );
    expect(registeredEnvironments(join(scratch, "device"))).toEqual([added]);
    const entry = listedMachines()?.find((each) => each.id === added);
    expect(entry).toMatchObject({ ssh: "kraka-ssh-machine", origin: null });
    await answer({ machine: added, work: { kind: "attach" } });
    await until(() => phase(added ?? "") === "sendable", "the SSH machine to be sendable", 90_000);
    expect(
      await answer({ machine: added, work: { kind: "rpc", method: "project.list", payload: {} } }),
    ).toMatchObject({ kind: "accepted", result: { kind: "projectList" } });
    expect(await forwards()).toHaveLength(1);
  },
  180_000,
);

test.skipIf(unavailable !== null)(
  "when the SSH forward dies the machine goes offline and comes back through a new forward",
  async () => {
    const machine = added;
    if (!machine) throw Error("Nothing was added");
    const [first] = await forwards();
    if (first === undefined) throw Error("No forward is running");
    const mark = pushes.length;
    process.kill(first, "SIGKILL");
    await until(() => phase(machine, mark) !== "sendable" && phase(machine, mark), "offline");
    await until(() => phase(machine, mark) === "sendable", "the machine to reconnect", 90_000);
    const now = await forwards();
    expect(now).toHaveLength(1);
    expect(now).not.toContain(first);
    expect(
      await answer({ machine, work: { kind: "rpc", method: "project.list", payload: {} } }),
    ).toMatchObject({ kind: "accepted" });
  },
  120_000,
);

test.skipIf(unavailable !== null)(
  "the saved machine reconnects after a restart, and removing it tells the machine and stops the forward",
  async () => {
    const machine = added;
    if (!machine) throw Error("Nothing was added");
    await machines?.close();
    expect(
      await untilAsync(async () => ((await forwards()).length === 0 ? true : null), "no forward"),
    ).toBe(true);
    pushes.length = 0;
    openAll();
    await answer({ machines: { kind: "watch" } });
    await answer({ machine, work: { kind: "attach" } });
    await until(() => phase(machine) === "sendable", "the machine after a restart", 90_000);
    const listed = async () =>
      v.parse(
        v.array(v.object({ label: v.nullable(v.string()) })),
        await remoteJson("device list --json"),
      );
    expect((await listed()).map((each) => each.label)).toContain("Kraka desktop on Fixture Mac");
    await answer({ machines: { kind: "remove", machine } });
    expect(listedMachines()?.map((each) => each.id)).toEqual(["local"]);
    expect(registeredEnvironments(join(scratch, "device"))).toEqual([]);
    expect(
      await untilAsync(
        async () => ((await forwards()).length === 0 ? true : null),
        "the forward to stop",
      ),
    ).toBe(true);
    expect((await listed()).map((each) => each.label)).not.toContain(
      "Kraka desktop on Fixture Mac",
    );
  },
  150_000,
);

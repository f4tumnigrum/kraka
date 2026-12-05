import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  CommandIdSchema,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  P256PublicKeySchema,
  PairingInviteIdSchema,
  type DesktopAddStep,
  type DesktopIpcPush,
  type DesktopWorkPush,
  type DesktopWorkReply,
  type EnvironmentId,
} from "@kraka/protocol";
import type { SessionSnapshot } from "@kraka/client-runtime";
import { openLocalInputs } from "@kraka/client-runtime/sqlite";
import { listenBrowserDaemon, openAccessHost, replayScriptExecutor } from "@kraka/daemon/testing";
import { createPairingInvite } from "@kraka/environment";
import {
  desktopPairing,
  machineDirectory,
  openMachines,
  openRemoteMachine,
  readDeviceKey,
  registeredEnvironments,
  workGate,
} from "@kraka/desktop/testing";
import { configureLocalOwner } from "../fixtures/common/local-owner";

type Daemon = Awaited<ReturnType<typeof listenBrowserDaemon>>;
type Access = Awaited<ReturnType<typeof openAccessHost>>;
type Host = {
  readonly name: string;
  readonly stateDir: string;
  readonly access: Access;
  readonly owner: { readonly deviceId: string };
  daemon: Daemon | null;
  port: number;
  origin: string;
};
type Contents = {
  readonly mainFrame: { readonly url: string };
  readonly isDestroyed: () => boolean;
  readonly send: (channel: string, message: DesktopIpcPush) => void;
};

const page = "kraka://app/";
const replay = replayScriptExecutor({ paceMs: 0 });
let scratch = "";
let desk = "";
let devices = "";
const hosts: Host[] = [];
const pushes: DesktopIpcPush[] = [];
const contents: Contents = {
  mainFrame: { url: page },
  isDestroyed: () => false,
  send: (_channel, message) => {
    pushes.push(message);
  },
};
let storage: ReturnType<typeof openLocalInputs> | null = null;
let machines: ReturnType<typeof openMachines> | null = null;
let gate: ReturnType<typeof workGate<Contents["mainFrame"], Contents>> | null = null;

const localService = {
  handle: async (): Promise<DesktopWorkReply> => ({ kind: "done", value: null }),
  forget: () => undefined,
  foreground: () => undefined,
  start: () => undefined,
  suspend: () => undefined,
  close: async () => undefined,
  environment: () => null,
};

async function startHost(name: string): Promise<Host> {
  const stateDir = join(scratch, name);
  await configureLocalOwner(stateDir, ["thread.view", "thread.send", "settings.change"]);
  const access = await openAccessHost(stateDir, {
    present: async () => true,
    approve: async () => true,
  });
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const owner = {
    deviceId: v.parse(DeviceIdSchema, `${name}-owner`),
    keyId: v.parse(DeviceKeyIdSchema, `${name}-owner-key`),
    publicKey: v.parse(
      P256PublicKeySchema,
      Buffer.from(await crypto.subtle.exportKey("raw", keys.publicKey)).toString("base64url"),
    ),
  };
  if (
    (await access.trusted.confirm({
      kind: "bootstrap",
      environment: access.identity,
      ...owner,
    })) === "denied"
  )
    throw Error(`The owner of ${name} was refused`);
  const host: Host = { name, stateDir, access, owner, daemon: null, port: 0, origin: "" };
  await listen(host);
  hosts.push(host);
  return host;
}

async function listen(host: Host) {
  const started = await listenBrowserDaemon(
    host.stateDir,
    { host: "127.0.0.1", port: host.port },
    { access: host.access, families: [replay.family] },
  );
  host.daemon = started;
  host.origin = started.ready.origin;
  host.port = Number(new URL(started.ready.origin).port);
}

async function stopHost(host: Host) {
  const was = host.daemon;
  host.daemon = null;
  await was?.shutdown();
}

async function invite(host: Host, issuedAt = Date.now()) {
  const created = createPairingInvite(
    host.access.identity.id,
    v.parse(PairingInviteIdSchema, crypto.randomUUID()),
    { kind: "environment", environmentId: host.access.identity.id },
    issuedAt,
  );
  if ((await host.access.store.create(created)) !== "created") throw Error("Cannot invite");
  const { identity } = host.access;
  return {
    inviteId: created.inviteId,
    link: `${host.origin}/#environmentId=${encodeURIComponent(identity.id)}&publicKey=${identity.publicKey}&keyVersion=${String(identity.keyVersion)}&inviteId=${created.inviteId}`,
  };
}

function waiting(host: Host, inviteId: string) {
  const state = host.access.store.invitation(v.parse(PairingInviteIdSchema, inviteId));
  return state && "applications" in state ? state.applications : [];
}

function decide(host: Host, inviteId: string, code: string, approve: boolean) {
  const pending = waiting(host, inviteId).find((each) => each.confirmationCode === code);
  if (!pending) throw Error(`No application with code ${code} is waiting on ${host.name}`);
  const actor = host.access.store.device(v.parse(DeviceIdSchema, host.owner.deviceId));
  if (!actor) throw Error("The owner is unavailable");
  const receipt = host.access.store.command(actor, {
    method: approve ? "device.pairing.approve" : "device.pairing.reject",
    commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
    payload: approve
      ? {
          requestId: pending.requestId,
          confirmationCode: pending.confirmationCode,
          permissions: pending.permissions,
        }
      : { requestId: pending.requestId },
  } as Parameters<Access["store"]["command"]>[1]);
  if (receipt.kind !== "accepted") throw Error(`The decision was refused: ${receipt.kind}`);
}

function openAll() {
  if (!storage) throw Error("No storage");
  const catalog = storage.state;
  machines = openMachines({
    local: () => localService,
    remote: (environmentId, hooks) =>
      openRemoteMachine({ desk, devices, catalog, environmentId, hooks, renewal: null }),
    state: catalog,
    pair: desktopPairing(devices),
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

async function ask(message: unknown): Promise<DesktopWorkReply> {
  if (!gate) throw Error("No gate");
  return gate({ sender: contents, senderFrame: contents.mainFrame }, message);
}

async function answer(message: unknown): Promise<unknown> {
  const reply = await ask(message);
  if (reply.kind !== "done") throw Error(`Refused ${JSON.stringify(message)}: ${reply.failure}`);
  return reply.value;
}

async function until<T>(read: () => T | undefined | null | false, what: string, ms = 30_000) {
  const end = performance.now() + ms;
  for (;;) {
    const found = read();
    if (found) return found;
    if (performance.now() > end) throw Error(`Timed out waiting for ${what}`);
    await Bun.sleep(20);
  }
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

function stepsOf(addition: string): DesktopAddStep[] {
  return pushes.flatMap((push) =>
    "machines" in push && push.machines.kind === "addition" && push.machines.addition === addition
      ? [push.machines.step]
      : [],
  );
}

function listed(): string[] | null {
  const found = [...pushes]
    .reverse()
    .find((push) => "machines" in push && push.machines.kind === "list");
  return found && "machines" in found && found.machines.kind === "list"
    ? found.machines.machines.map((machine) => machine.id)
    : null;
}

async function begin(link: string): Promise<string> {
  const value = v.parse(
    v.object({ addition: v.string() }),
    await answer({ machines: { kind: "add", link } }),
  );
  return value.addition;
}

async function settled(addition: string) {
  return until(() => {
    const last = stepsOf(addition).at(-1);
    return last && (last.kind === "added" || last.kind === "failed") ? last : null;
  }, `addition ${addition} to settle`);
}

async function addHost(host: Host) {
  const { inviteId, link } = await invite(host);
  const addition = await begin(link);
  const shown = await until(() => {
    const step = stepsOf(addition).find((each) => each.kind === "confirming");
    return step?.kind === "confirming" ? step.code : null;
  }, `the code for ${host.name}`);
  expect(waiting(host, inviteId).map((each) => each.confirmationCode)).toEqual([shown]);
  decide(host, inviteId, shown, true);
  expect(await settled(addition)).toEqual({
    kind: "added",
    machine: host.access.identity.id,
    label: null,
  });
  return host.access.identity.id;
}

async function project(machine: EnvironmentId) {
  return answer({ machine, work: { kind: "rpc", method: "project.list", payload: {} } });
}

beforeAll(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "kraka-desktop-machines-")));
  desk = join(scratch, "desk");
  devices = join(scratch, "device");
  await startHost("studio");
  await startHost("garden");
  storage = openLocalInputs(join(scratch, "work.sqlite"));
  openAll();
  await answer({ machines: { kind: "watch" } });
}, 120_000);

afterAll(async () => {
  await machines?.close();
  storage?.close();
  for (const host of hosts) {
    await stopHost(host);
    host.access.close();
  }
  if (scratch) await rm(scratch, { recursive: true, force: true });
}, 60_000);

test("two machines are added by invite after the codes match, and both serve requests at once", async () => {
  const [studio, garden] = hosts;
  if (!studio || !garden) throw Error("No hosts");
  const first = await addHost(studio);
  const second = await addHost(garden);
  expect(listed()).toEqual(["local", first, second]);
  expect(registeredEnvironments(devices).sort()).toEqual([first, second].sort());
  for (const machine of [first, second]) {
    await answer({ machine, work: { kind: "attach" } });
    await until(() => phase(machine) === "sendable", `${machine} to be sendable`, 60_000);
    expect(await project(machine)).toMatchObject({
      kind: "accepted",
      result: { kind: "projectList" },
    });
  }
  const state = workOf(first)
    .reverse()
    .find((push) => push.kind === "state");
  expect(state).toMatchObject({ environment: { id: first }, local: false });
}, 120_000);

test("one machine going offline leaves the other working, and it reconnects on its own", async () => {
  const [studio, garden] = hosts;
  if (!studio || !garden) throw Error("No hosts");
  const down = studio.access.identity.id;
  const up = garden.access.identity.id;
  await stopHost(studio);
  await until(() => phase(down) !== "sendable", "the stopped machine to go offline");
  expect(phase(up)).toBe("sendable");
  expect(await project(up)).toMatchObject({ kind: "accepted" });
  expect(
    await ask({ machine: down, work: { kind: "rpc", method: "project.list", payload: {} } }),
  ).toEqual({ kind: "failed", failure: "offline" });
  const mark = pushes.length;
  await listen(studio);
  await until(() => phase(down, mark) === "sendable", "the restarted machine to reconnect", 90_000);
  expect(await project(down)).toMatchObject({ kind: "accepted" });
}, 150_000);

test("adding says plainly when an invite expired, the address answers for another machine, nothing answers, or the owner declines", async () => {
  const [studio, garden] = hosts;
  if (!studio || !garden) throw Error("No hosts");
  const fresh = await invite(studio);
  const known = await begin(fresh.link);
  expect(await settled(known)).toEqual({ kind: "failed", problem: "known", detail: null });
  const third = await startHost("orchard");
  const old = await invite(third, Date.now() - 11 * 60_000);
  expect(await settled(await begin(old.link))).toEqual({
    kind: "failed",
    problem: "expired",
    detail: null,
  });
  const elsewhere = (await invite(third)).link.replace(third.origin, garden.origin);
  expect(await settled(await begin(elsewhere))).toEqual({
    kind: "failed",
    problem: "mismatch",
    detail: null,
  });
  const nowhere = await invite(third);
  await stopHost(third);
  expect(await settled(await begin(nowhere.link))).toEqual({
    kind: "failed",
    problem: "unreachable",
    detail: null,
  });
  await listen(third);
  const refused = await invite(third);
  const declined = await begin(refused.link);
  const code = await until(() => {
    const step = stepsOf(declined).find((each) => each.kind === "confirming");
    return step?.kind === "confirming" ? step.code : null;
  }, "the code to decline");
  decide(third, refused.inviteId, code, false);
  expect(await settled(declined)).toEqual({ kind: "failed", problem: "declined", detail: null });
  expect(listed()).not.toContain(third.access.identity.id);
}, 120_000);

test("a name survives a restart, and removing a machine forgets its key, caches and requests", async () => {
  const [studio, garden] = hosts;
  if (!studio || !garden) throw Error("No hosts");
  const kept = garden.access.identity.id;
  const gone = studio.access.identity.id;
  await answer({ machines: { kind: "rename", machine: kept, name: "Garden" } });
  await machines?.close();
  pushes.length = 0;
  openAll();
  const list = v.parse(
    v.array(v.object({ id: v.string(), localName: v.nullable(v.string()) })),
    await answer({ machines: { kind: "watch" } }),
  );
  expect(list.find((machine) => machine.id === kept)?.localName).toBe("Garden");
  await answer({ machine: kept, work: { kind: "attach" } });
  await until(() => phase(kept) === "sendable", "the renamed machine to reconnect", 60_000);
  expect(existsSync(machineDirectory(desk, gone))).toBe(true);
  await answer({ machines: { kind: "remove", machine: gone } });
  expect(listed()).toEqual(["local", kept]);
  expect(existsSync(machineDirectory(desk, gone))).toBe(false);
  expect(registeredEnvironments(devices)).not.toContain(gone);
  expect(
    await readDeviceKey(devices, gone).then(
      () => "found",
      () => "missing",
    ),
  ).toBe("missing");
  expect(await ask({ machine: gone, work: { kind: "attach" } })).toEqual({
    kind: "failed",
    failure: "refused",
  });
  expect(await project(kept)).toMatchObject({ kind: "accepted" });
}, 120_000);

test("closing the app is not held up by a machine that went offline", async () => {
  const garden = hosts[1];
  if (!garden) throw Error("No hosts");
  const machine = garden.access.identity.id;
  await stopHost(garden);
  await until(() => phase(machine) !== "sendable", "the machine to go offline");
  await Bun.sleep(1_500);
  const started = performance.now();
  await machines?.close();
  expect(performance.now() - started).toBeLessThan(5_000);
}, 60_000);

import { afterEach, beforeAll, expect, test } from "bun:test";
import { linkedInviteOf } from "../src/linked-pairing";
import { openBrowserMachines, type AddProgress, type BrowserMachines } from "../src/machines";
import {
  createBrowserCredentials,
  readBrowserCatalog,
  readMachineBook,
  state as browserState,
} from "../src/storage";
import type { ProbeAnswer } from "../src/linked-pairing";
import { FakeEnvironment, installBrowser, until } from "./browser-double";

const page = "https://a.kraka.test";
const originB = "https://b.kraka.test:8443";
const originC = "https://c.kraka.test:8443";
const opened: BrowserMachines[] = [];
let serving: FakeEnvironment;
const fakes = new Map<string, FakeEnvironment>();

beforeAll(async () => {
  installBrowser(page);
  serving = await FakeEnvironment.create("harbor");
});

afterEach(() => {
  for (const machines of opened.splice(0)) machines.close();
});

interface Probes {
  cors: ProbeAnswer;
  noCors: ProbeAnswer;
  blocked: boolean;
}

async function remote(id: string) {
  const known = fakes.get(id);
  if (known) return known;
  const made = await FakeEnvironment.create(id);
  made.machineLabel = id === "lantern" ? "Lantern" : "Cellar";
  fakes.set(id, made);
  return made;
}

async function open(
  pairing: FakeEnvironment | null = null,
  probes: Probes = { cors: "failed", noCors: "failed", blocked: false },
) {
  const asked: string[] = [];
  const machines = await openBrowserMachines({
    serving: { control: serving.control(), socket: serving.thread(), invite: null },
    remote: (id) => {
      const fake = fakes.get(id);
      if (!fake) throw Error(`No fake ${id}`);
      return { control: fake.control(), socket: fake.thread() };
    },
    pairing: {
      ...(pairing ? { control: pairing.control() } : {}),
      probe: async (url, mode) => {
        asked.push(`${mode} ${url}`);
        return mode === "cors" ? probes.cors : probes.noCors;
      },
      blocked: () => () => probes.blocked,
    },
    labelWaitMs: 1000,
    forgetWaitMs: 500,
  });
  opened.push(machines);
  return { machines, asked };
}

function adding(machines: BrowserMachines, text: string) {
  const steps: AddProgress[] = [];
  const cancel = machines.add(text, (step) => steps.push(step));
  return { steps, cancel, last: () => steps.at(-1) };
}

async function added(machines: BrowserMachines, fake: FakeEnvironment, origin: string) {
  const flow = adding(machines, fake.linkedInvite(origin));
  await until(() => flow.last()?.kind === "confirming", "the code");
  fake.approve();
  await until(() => flow.last()?.kind === "added", "the machine");
  return flow;
}

async function leftovers(environmentId: string) {
  const catalog = await readBrowserCatalog();
  const row =
    catalog.kind === "ready"
      ? catalog.catalog.environments.find((e) => e.environmentId === environmentId)
      : undefined;
  const found = await createBrowserCredentials({ origin: page, environmentId } as never).discover(
    environmentId as never,
  );
  return { row: row !== undefined, credentials: found.kind };
}

const sendable = (machines: BrowserMachines, id: string) =>
  machines.state
    .get()
    .remotes.find((m) => m.environmentId === id)
    ?.link.state.get().session.phase === "sendable";

test("adding a machine pairs through its invite, shows the code, and keeps a live session for it", async () => {
  const lantern = await remote("lantern");
  const { machines } = await open(lantern);
  const flow = await added(machines, lantern, originB);
  expect(flow.steps.map((step) => step.kind)).toEqual(["connecting", "confirming", "added"]);
  expect(flow.steps[1]).toEqual({ kind: "confirming", code: "424242" });
  expect(flow.last()).toEqual({ kind: "added", environmentId: "lantern", label: "Lantern" });
  expect(lantern.dialed[0]).toMatch(
    /^wss:\/\/b\.kraka\.test:8443\/ws\?nonce=[A-Za-z0-9_-]{43}&invite=0b7e6f1d-2a40-4c3a-9c55-0d5c2b7e9a11$/,
  );
  expect(lantern.pairingRequest).toMatchObject({
    inviteId: "0b7e6f1d-2a40-4c3a-9c55-0d5c2b7e9a11",
    target: { kind: "environment", environmentId: "lantern" },
  });
  const [machine] = machines.state.get().remotes;
  expect(machine?.origin).toBe(originB);
  await until(() => sendable(machines, "lantern"), "the session");
  expect(await leftovers("lantern")).toEqual({ row: true, credentials: "available" });
  await until(async () => (await readMachineBook()).labels.lantern === "Lantern", "the label");

  const again = adding(machines, lantern.linkedInvite(originB));
  await until(() => again.last()?.kind === "failed", "a refusal");
  expect(again.last()).toEqual({ kind: "failed", problem: "known" });
});

test("one machine going offline leaves the others working, and it comes back on its own", async () => {
  const lantern = await remote("lantern");
  const cellar = await remote("cellar");
  const { machines } = await open(cellar);
  await added(machines, cellar, originC);
  await until(() => sendable(machines, "lantern") && sendable(machines, "cellar"), "both");
  lantern.down = true;
  lantern.drop();
  await until(() => !sendable(machines, "lantern"), "lantern offline");
  const lanternLink = machines.state.get().remotes.find((m) => m.environmentId === "lantern")?.link;
  const cellarLink = machines.state.get().remotes.find((m) => m.environmentId === "cellar")?.link;
  expect(lanternLink?.state.get().reconnecting).toBe(true);
  expect(sendable(machines, "cellar")).toBe(true);
  expect((await cellarLink?.rpc("project.list", {}))?.kind).toBe("accepted");
  await expect(lanternLink?.rpc("project.list", {}) ?? Promise.resolve()).rejects.toThrow(
    "offline",
  );
  lantern.down = false;
  await until(() => sendable(machines, "lantern"), "lantern back");
  expect(sendable(machines, "cellar")).toBe(true);
}, 10_000);

test("names stay across page loads, and the last label is kept while a machine is away", async () => {
  const lantern = await remote("lantern");
  const first = await open();
  await until(() => sendable(first.machines, "lantern"), "lantern");
  await first.machines.rename("lantern", "  Big   box ");
  await first.machines.rename("local", "Desk");
  expect(first.machines.state.get().book.names).toEqual({ lantern: "Big box", local: "Desk" });
  first.machines.close();
  lantern.down = true;
  const second = await open();
  expect(second.machines.state.get().book.names).toEqual({ lantern: "Big box", local: "Desk" });
  expect(second.machines.state.get().book.labels.lantern).toBe("Lantern");
  await second.machines.rename("local", null);
  expect(second.machines.state.get().book.names).toEqual({ lantern: "Big box" });
  lantern.down = false;
});

test("removing a machine forgets the device there and drops its key, registration, route and caches", async () => {
  const lantern = await remote("lantern");
  const { machines } = await open();
  await until(() => sendable(machines, "lantern"), "lantern");
  await browserState.commit([
    { key: 'drafts/["person-browser","lantern","t"]', value: new Uint8Array([1]) },
    { key: 'drafts/["person-browser","cellar","t"]', value: new Uint8Array([1]) },
  ]);
  const forgotten = lantern.of("device.forget").length;
  expect(await machines.remove("lantern")).toBe(true);
  expect(lantern.of("device.forget").length).toBe(forgotten + 1);
  expect(machines.state.get().remotes.map((m) => m.environmentId)).toEqual(["cellar"]);
  expect(await leftovers("lantern")).toEqual({ row: false, credentials: "notRegistered" });
  expect(await browserState.read('drafts/["person-browser","lantern","t"]')).toBeNull();
  expect(await browserState.read('drafts/["person-browser","cellar","t"]')).not.toBeNull();
  const book = await readMachineBook();
  expect(book.names.lantern).toBeUndefined();
  expect(book.labels.lantern).toBeUndefined();
  expect(await machines.remove("lantern")).toBe(false);
  expect(await machines.remove("harbor")).toBe(false);
  const reopened = await open();
  expect(reopened.machines.state.get().remotes.map((m) => m.environmentId)).toEqual(["cellar"]);
});

test("an add that fails says why and leaves nothing behind", async () => {
  const willow = await remote("willow");
  const cases = [
    ["not a link", "malformed"],
    [willow.linkedInvite("http://b.kraka.test:8443"), "otherNetwork"],
    [willow.linkedInvite("https://127.0.0.1:8443"), "otherNetwork"],
    [willow.linkedInvite(page), "known"],
    [willow.linkedInvite(originB, "Not-A-Uuid"), "malformed"],
  ] as const;
  for (const [text, problem] of cases) {
    const { machines } = await open(willow);
    const flow = adding(machines, text);
    await until(() => flow.last()?.kind === "failed", problem);
    expect([text, flow.last()]).toEqual([text, { kind: "failed", problem }]);
  }
  willow.inviteDead = true;
  for (const [probes, problem] of [
    [{ cors: 410, noCors: "opaque", blocked: false }, "expired"],
    [{ cors: "failed", noCors: "opaque", blocked: false }, "outdated"],
    [{ cors: "failed", noCors: "failed", blocked: false }, "unreachable"],
    [{ cors: "failed", noCors: "failed", blocked: true }, "otherNetwork"],
    [{ cors: 204, noCors: "opaque", blocked: false }, "unreachable"],
  ] as const) {
    const { machines, asked } = await open(willow, probes);
    const flow = adding(machines, willow.linkedInvite(originB));
    await until(() => flow.last()?.kind === "failed", problem);
    expect([probes, flow.last()]).toEqual([probes, { kind: "failed", problem }]);
    expect(asked[0]).toMatch(
      /^cors https:\/\/b\.kraka\.test:8443\/ws\?nonce=[A-Za-z0-9_-]{43}&invite=0b7e6f1d-2a40-4c3a-9c55-0d5c2b7e9a11$/,
    );
    expect(await leftovers("willow")).toEqual({ row: false, credentials: "notRegistered" });
  }
  willow.inviteDead = false;

  const impostor = await FakeEnvironment.create("willow");
  const { machines } = await open(willow);
  const mismatch = adding(machines, impostor.linkedInvite(originB));
  await until(() => mismatch.last()?.kind === "failed", "mismatch");
  expect(mismatch.last()).toEqual({ kind: "failed", problem: "mismatch" });
  expect(await leftovers("willow")).toEqual({ row: false, credentials: "notRegistered" });

  for (const [reason, problem] of [
    ["notSelected", "declined"],
    ["expired", "expired"],
  ] as const) {
    const flow = adding(machines, willow.linkedInvite(originB));
    await until(() => flow.last()?.kind === "confirming", "the code");
    expect(await leftovers("willow")).toEqual({ row: true, credentials: "available" });
    willow.reject(reason);
    await until(() => flow.last()?.kind === "failed", problem);
    expect(flow.last()).toEqual({ kind: "failed", problem });
    await until(
      async () => (await leftovers("willow")).credentials === "notRegistered",
      "the rollback",
    );
    expect(await leftovers("willow")).toEqual({ row: false, credentials: "notRegistered" });
  }

  const refused = adding(machines, willow.linkedInvite(originB));
  await until(() => refused.last()?.kind === "confirming", "the code");
  willow.endControl(4001);
  await until(() => refused.last()?.kind === "failed", "declined");
  expect(refused.last()).toEqual({ kind: "failed", problem: "declined" });

  const closed = willow.closedControls;
  const cancelled = adding(machines, willow.linkedInvite(originB));
  await until(() => cancelled.last()?.kind === "confirming", "the code");
  cancelled.cancel();
  await until(() => willow.closedControls === closed + 1, "the socket closed");
  await until(
    async () => (await leftovers("willow")).credentials === "notRegistered",
    "the rollback",
  );
  expect(await leftovers("willow")).toEqual({ row: false, credentials: "notRegistered" });
  expect(cancelled.steps.map((step) => step.kind)).toEqual(["connecting", "confirming"]);
  expect(machines.state.get().remotes.some((m) => m.environmentId === "willow")).toBe(false);
}, 20_000);

test("only an https page with a stable name can add machines", async () => {
  const link = (await remote("willow")).linkedInvite(originB);
  expect(typeof linkedInviteOf(link)).toBe("object");
  for (const at of ["http://127.0.0.1:4100", "https://localhost:4100", "https://127.0.0.1:4100"]) {
    Object.assign(globalThis.location, { origin: at });
    expect([at, linkedInviteOf(link)]).toEqual([at, "pageNotLinkable"]);
  }
  Object.assign(globalThis.location, { origin: page });
});

test("a machine added, renamed or removed in one tab shows the same in another tab without a reload", async () => {
  const orchard = await remote("orchard");
  const one = await open(orchard);
  const two = await open();
  const has = (machines: BrowserMachines) =>
    machines.state.get().remotes.some((machine) => machine.environmentId === "orchard");
  const flow = adding(one.machines, orchard.linkedInvite(originB));
  await until(() => flow.last()?.kind === "confirming", "the code");
  await Bun.sleep(20);
  expect(has(two.machines)).toBe(false);
  orchard.approve();
  await until(() => flow.last()?.kind === "added", "the machine");
  await until(() => has(two.machines), "the other tab to see the machine");
  await until(() => sendable(two.machines, "orchard"), "the other tab's session");
  await one.machines.rename("orchard", "Orchard box");
  await until(
    () => two.machines.state.get().book.names.orchard === "Orchard box",
    "the other tab to see the name",
  );
  expect(await one.machines.remove("orchard")).toBe(true);
  await until(() => !has(two.machines), "the other tab to drop the machine");
  expect(two.machines.state.get().book.names.orchard).toBeUndefined();
  expect(has(one.machines)).toBe(false);
}, 10_000);

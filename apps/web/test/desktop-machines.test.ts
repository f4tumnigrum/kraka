import { expect, test } from "bun:test";
import type { WorkBridge } from "@kraka/interface-core";
import { type DesktopMachine, DesktopMachineSchema } from "@kraka/protocol";
import * as v from "valibot";
import { sampleWork } from "../src/dev/sample-world";
import { desktopHub } from "../src/platform/live/desktop-hub";
import { desktopMachines } from "../src/platform/machines/desktop-machines";
import { allPermissions, LinkDouble } from "./link-double";
import { machineClock } from "./machine-clock";

const now = Date.UTC(2026, 10, 20, 12);
const origin = "https://studio.example-tail.ts.net";
const studio: DesktopMachine = v.parse(DesktopMachineSchema, {
  id: "env-studio",
  environmentId: "env-studio",
  hostLabel: "studio-mac",
  localName: null,
  origin,
  ssh: null,
});

function bridge(answer: (message: Record<string, unknown>) => unknown) {
  const requests: unknown[] = [];
  let listener: ((message: unknown) => void) | null = null;
  const work: WorkBridge = {
    request: async (message) => {
      requests.push(message);
      return answer(message as Record<string, unknown>);
    },
    onPush: (next) => {
      listener = next;
      return () => {
        listener = null;
      };
    },
  };
  return {
    work,
    requests,
    push: (message: unknown) => {
      listener?.(message);
    },
  };
}

function machinesOver(fake: ReturnType<typeof bridge>) {
  const clock = machineClock();
  const links = new Map<string, LinkDouble>();
  const machines = desktopMachines(
    desktopHub(fake.work),
    (machine) => {
      const link = new LinkDouble();
      links.set(machine, link);
      return { link, scope: sampleWork({ language: "en", now, timers: clock.timers }) };
    },
    "0.24.0",
  );
  return { machines, links };
}

const settle = () => Bun.sleep(0);

test("each machine's channel sends its own requests and hears only its own pushes", async () => {
  const fake = bridge(() => ({ kind: "done", value: null }));
  const hub = desktopHub(fake.work);
  const heard: [string, unknown][] = [];
  hub.channel("local").onPush((message) => heard.push(["local", message]));
  hub.channel("env-studio").onPush((message) => heard.push(["env-studio", message]));
  await hub.channel("env-studio").request({ kind: "attach" });
  expect(fake.requests).toEqual([{ machine: "env-studio", work: { kind: "attach" } }]);
  fake.push({ machine: "env-studio", work: { kind: "cache.reset", revision: 0, cache: {} } });
  fake.push({ machine: "env-garden", work: { kind: "cache.reset", revision: 0, cache: {} } });
  fake.push({ kind: "cache.reset", revision: 0, cache: {} });
  expect(heard).toEqual([["env-studio", { kind: "cache.reset", revision: 0, cache: {} }]]);
});

test("the list keeps this computer first, names remotes by their label, and closes removed ones", async () => {
  const fake = bridge((message) =>
    "machines" in message ? { kind: "done", value: [studio] } : { kind: "done", value: null },
  );
  const { machines, links } = machinesOver(fake);
  await settle();
  const listed = machines.list.get();
  expect(listed.map((machine) => [machine.id, machine.label, machine.local])).toEqual([
    ["local", null, true],
    ["env-studio", "studio-mac", false],
  ]);
  expect(listed[1]?.reach).toEqual({ kind: "address", origin });
  expect(machines.source).toEqual({ kind: "desktop" });
  fake.push({
    machines: {
      kind: "list",
      machines: [
        {
          id: "local",
          environmentId: null,
          hostLabel: null,
          localName: "Desk",
          origin: null,
          ssh: null,
        },
        { ...studio, localName: "Studio" },
      ],
    },
  });
  expect(machines.list.get().map((machine) => machine.label)).toEqual(["Desk", "Studio"]);
  fake.push({
    machines: {
      kind: "list",
      machines: [
        {
          id: "local",
          environmentId: null,
          hostLabel: null,
          localName: null,
          origin: null,
          ssh: null,
        },
      ],
    },
  });
  expect(machines.list.get().map((machine) => machine.id)).toEqual(["local"]);
  expect(links.get("env-studio")?.closed).toBe(true);
  await expect(machines.remove("local")).rejects.toThrow();
  await machines.rename("local", "Desk");
  expect(fake.requests.at(-1)).toEqual({
    machines: { kind: "rename", machine: "local", name: "Desk" },
  });
});

test("an outdated machine that allows upgrades offers an update through its own link", async () => {
  const fake = bridge((message) =>
    "machines" in message ? { kind: "done", value: [studio] } : { kind: "done", value: null },
  );
  const { machines, links } = machinesOver(fake);
  await settle();
  expect(machines.list.get()[1]?.update).toBeNull();
  links.get("env-studio")?.connect({ minor: 10, local: false });
  expect(machines.list.get()[1]?.update).toBeNull();
  links
    .get("env-studio")
    ?.connect({ minor: 10, local: false, permissions: [...allPermissions, "environment.upgrade"] });
  const update = machines.list.get()[1]?.update;
  expect(update).not.toBeNull();
  links.get("env-studio")?.fault("environment.upgrade");
  expect(
    await update?.().then(
      () => "updated",
      () => "refused",
    ),
  ).toBe("refused");
  expect(links.get("env-studio")?.calls.map((call) => [call.method, call.payload])).toEqual([
    ["environment.upgrade", { targetVersion: "0.24.0" }],
  ]);
  expect(links.get("local")?.calls).toEqual([]);
  links
    .get("local")
    ?.connect({ minor: 10, permissions: [...allPermissions, "environment.upgrade"] });
  expect(machines.list.get()[0]?.update).toBeNull();
});

test("adding follows the steps main reports, even ones that arrive before the reply", async () => {
  const fake = bridge((message) => {
    const request = message["machines"] as { readonly kind: string } | undefined;
    if (request?.kind === "add") {
      fake.push({ machines: { kind: "addition", addition: "a1", step: { kind: "connecting" } } });
      fake.push({
        machines: {
          kind: "addition",
          addition: "a1",
          step: { kind: "confirming", code: "482913", label: null },
        },
      });
      return { kind: "done", value: { addition: "a1" } };
    }
    return { kind: "done", value: request?.kind === "watch" ? [] : null };
  });
  const { machines } = machinesOver(fake);
  const flow = machines.add();
  flow.submit("https://garden.example-tail.ts.net/#environmentId=env-garden");
  expect(flow.step.get()).toEqual({ kind: "connecting" });
  await settle();
  expect(flow.step.get()).toEqual({ kind: "confirming", code: "482913", label: null });
  fake.push({
    machines: {
      kind: "addition",
      addition: "a2",
      step: { kind: "failed", problem: "expired", detail: null },
    },
  });
  expect(flow.step.get()).toEqual({ kind: "confirming", code: "482913", label: null });
  flow.cancel();
  await settle();
  expect(flow.step.get()).toEqual({ kind: "idle" });
  expect(fake.requests.at(-1)).toEqual({ machines: { kind: "cancel", addition: "a1" } });
  fake.push({
    machines: {
      kind: "addition",
      addition: "a1",
      step: { kind: "added", machine: "env-garden", label: null },
    },
  });
  expect(flow.step.get()).toEqual({ kind: "idle" });
});

test("adding over SSH lists the hosts, follows the stages, and approves only through main", async () => {
  const fake = bridge((message) => {
    const request = message["machines"] as { readonly kind: string } | undefined;
    if (request?.kind === "sshHosts") return { kind: "done", value: ["studio", "garden:2222"] };
    if (request?.kind === "addSsh") {
      fake.push({
        machines: {
          kind: "addition",
          addition: "a1",
          step: { kind: "preparing", stage: "installing" },
        },
      });
      return { kind: "done", value: { addition: "a1" } };
    }
    if (request?.kind === "approve") return { kind: "done", value: true };
    return { kind: "done", value: request?.kind === "watch" ? [] : null };
  });
  const { machines } = machinesOver(fake);
  expect(await machines.sshHosts?.()).toEqual(["studio", "garden:2222"]);
  const flow = machines.add();
  flow.submitSsh("pi@garden.lan:2222");
  expect(flow.step.get()).toEqual({ kind: "preparing", stage: "checking" });
  await settle();
  expect(flow.step.get()).toEqual({ kind: "preparing", stage: "installing" });
  expect(fake.requests).toContainEqual({
    machines: { kind: "addSsh", destination: "pi@garden.lan:2222" },
  });
  fake.push({
    machines: {
      kind: "addition",
      addition: "a1",
      step: {
        kind: "confirming",
        code: "482913",
        label: null,
        remote: { code: "482913", approving: false },
      },
    },
  });
  expect(flow.step.get()).toMatchObject({ remote: { code: "482913" } });
  flow.approve();
  await settle();
  expect(fake.requests.at(-1)).toEqual({ machines: { kind: "approve", addition: "a1" } });
  fake.push({
    machines: {
      kind: "list",
      machines: [
        {
          id: "local",
          environmentId: null,
          hostLabel: null,
          localName: null,
          origin: null,
          ssh: null,
        },
        {
          ...studio,
          id: "env-garden",
          environmentId: "env-garden",
          origin: null,
          ssh: "pi@garden.lan:2222",
        },
      ],
    },
  });
  expect(machines.list.get()[1]?.reach).toEqual({ kind: "ssh", host: "pi@garden.lan:2222" });
});

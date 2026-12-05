import { expect, test } from "bun:test";
import { localMachine } from "@kraka/interface-core";
import { Store } from "../src/lib/store";
import type { WorkSource, WorkState } from "../src/platform/live/browser-link";
import {
  type AddProgress,
  type BrowserMachines,
  type LinkedMachine,
  browserMachines,
} from "../src/platform/machines/browser-machines";

type WorkLink = WorkSource;
type WorkLinkState = WorkState;
type BrowserMachinesState = ReturnType<BrowserMachines["state"]["get"]>;

const page = "https://desk.example-tail.ts.net";
const garden = "6f1d2a40-0b7e-4c3a-9c55-0d5c2b7e9a11";
const key =
  "BJvPsr1lx3dPj7sD7Ylx0b1vM2GcIzP3iRk5Wl1vJ0u9T3m3o1tXo6h0Qm2i8Q4WmUe0C1r7b3sY5n2xKpLcR0A";
const invite = (origin: string, environmentId = garden) =>
  `${origin}/#environmentId=${environmentId}&publicKey=${key}&keyVersion=1&inviteId=0b7e6f1d-2a40-4c3a-9c55-0d5c2b7e9a11`;

function session(
  phase: "sendable" | "opening",
  facts: { label?: string; minor?: number; version?: string } = {},
): WorkLinkState["session"] {
  return (
    phase === "opening"
      ? { generation: 1, phase }
      : {
          generation: 1,
          phase,
          routeId: "route",
          connectionId: "connection",
          identity: { id: "env", publicKey: key, keyVersion: 1 },
          authorization: {
            protocolVersion: { major: 1, minor: facts.minor ?? 23 },
            features: [],
          },
          configuration: {
            ...(facts.label === undefined ? {} : { machineLabel: facts.label }),
            ...(facts.version === undefined ? {} : { daemonVersion: facts.version }),
          },
        }
  ) as never;
}

function fakeLink(id: string, initial: WorkLinkState["session"], permissions: string[] = []) {
  const state = new Store<WorkLinkState>({
    session: initial,
    identity: { id, publicKey: key, keyVersion: 1 } as never,
    local: false,
    permissions: permissions as never,
    project: null,
    reconnecting: false,
    pairing: null,
    device: null,
  });
  const calls: [string, unknown][] = [];
  const idle = () => () => undefined;
  const empty = { get: () => null, subscribe: idle };
  const link = {
    state,
    rpc: async (method: string, payload: unknown) => {
      calls.push([method, payload]);
      return { kind: "accepted", commandId: "c", result: { kind: "actionAccepted" } };
    },
    openList: () => ({
      reading: empty,
      scope: { get: () => ({ phase: "stale", permissions: [], problem: null }), subscribe: idle },
      earlier: { get: () => [], subscribe: idle },
      readEarlier: async () => false,
      close: () => undefined,
    }),
    openThread: () => {
      throw Error("No threads");
    },
    readActivity: async () => {
      throw Error("offline");
    },
    sendInput: async () => undefined,
    recoverInput: async () => {
      throw Error("offline");
    },
    editQueued: async () => {
      throw Error("offline");
    },
    submitSecret: async () => {
      throw Error("offline");
    },
    uploadAttachment: async () => {
      throw Error("offline");
    },
    watchGit: idle,
    notices: idle,
    live: idle,
    pairing: {
      offer: () => false,
      proceed: async () => undefined,
      cancel: () => undefined,
      restart: async () => undefined,
    },
    forget: async () => true,
    held: () => ({ feeds: 0, notices: 0, frames: 0, watches: 0 }),
    retry: () => undefined,
    close: () => undefined,
  } as unknown as WorkLink;
  return { link, state, calls };
}

function fakeStore(serving: WorkLink, remotes: readonly LinkedMachine[]) {
  const state = new Store<BrowserMachinesState>({ remotes, book: { names: {}, labels: {} } });
  const removed: string[] = [];
  const renamed: [string, string | null][] = [];
  let report: ((step: AddProgress) => void) | null = null;
  const added: string[] = [];
  const store: BrowserMachines = {
    serving,
    state,
    add: (text, next) => {
      added.push(text);
      report = next;
      return () => {
        report = null;
      };
    },
    remove: async (id) => {
      removed.push(id);
      const left = state.get().remotes.filter((m) => m.environmentId !== id);
      const found = left.length !== state.get().remotes.length;
      state.set({ ...state.get(), remotes: left });
      return found;
    },
    rename: async (id, name) => {
      renamed.push([id, name]);
      const names = { ...state.get().book.names };
      if (name === null) delete names[id];
      else names[id] = name;
      state.set({ ...state.get(), book: { ...state.get().book, names } });
    },
  };
  return { store, state, removed, renamed, added, step: (step: AddProgress) => report?.(step) };
}

function world() {
  const serving = fakeLink("env_desk", session("sendable", { label: "Desk", version: "0.9.0" }));
  const remote = fakeLink(garden, session("opening"), ["environment.upgrade"]);
  const fake = fakeStore(serving.link, [
    {
      environmentId: garden as never,
      origin: "https://garden.example-tail.ts.net",
      link: remote.link,
    },
  ]);
  const machines = browserMachines(fake.store, { kind: "browser", page });
  return { machines, serving, remote, fake };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the page lists the machine that served it first, then each added machine with its own label", async () => {
  const { machines, remote, fake } = world();
  const [local, other] = machines.list.get();
  expect(machines.list.get()).toHaveLength(2);
  expect(local).toMatchObject({
    id: localMachine,
    local: true,
    reach: { kind: "page" },
    hostLabel: "Desk",
    label: "Desk",
    update: null,
  });
  expect(other).toMatchObject({
    id: garden,
    environmentId: garden,
    local: false,
    reach: { kind: "address", origin: "https://garden.example-tail.ts.net" },
    hostLabel: null,
    label: null,
  });
  expect(local?.work).not.toBe(other?.work);
  fake.state.set({ ...fake.state.get(), book: { names: {}, labels: { [garden]: "Garden" } } });
  await flush();
  expect(machines.list.get()[1]?.label).toBe("Garden");
  remote.state.set({
    ...remote.state.get(),
    session: session("sendable", { label: "Greenhouse" }),
  });
  await flush();
  expect(machines.list.get()[1]).toMatchObject({ hostLabel: "Greenhouse", label: "Greenhouse" });
  fake.state.set({
    ...fake.state.get(),
    book: { names: { [garden]: "Shed" }, labels: { [garden]: "Garden" } },
  });
  await flush();
  expect(machines.list.get()[1]).toMatchObject({ localName: "Shed", label: "Shed" });
  const before = machines.list.get();
  remote.state.set({ ...remote.state.get(), reconnecting: true });
  await flush();
  expect(machines.list.get()).toBe(before);
});

test("an older added machine offers the serving machine's version as its update", async () => {
  const { machines, remote } = world();
  expect(machines.list.get()[1]?.update).toBeNull();
  remote.state.set({ ...remote.state.get(), session: session("sendable", { minor: 21 }) });
  await flush();
  const update = machines.list.get()[1]?.update;
  if (!update) throw Error("Expected an update");
  await update();
  expect(remote.calls.filter(([method]) => method === "environment.upgrade")).toEqual([
    ["environment.upgrade", { targetVersion: "0.9.0" }],
  ]);
  remote.state.set({ ...remote.state.get(), permissions: [] });
  await flush();
  expect(machines.list.get()[1]?.update).toBeNull();
});

test("removing and renaming go to the page's store, and the serving machine stays", async () => {
  const { machines, fake } = world();
  await expect(machines.remove(localMachine)).rejects.toThrow();
  await expect(machines.remove("unknown-machine")).rejects.toThrow();
  await machines.remove(garden);
  await flush();
  expect(fake.removed).toEqual(["unknown-machine", garden]);
  expect(machines.list.get().map((machine) => machine.id)).toEqual([localMachine]);
  await expect(machines.rename(garden, "Shed")).rejects.toThrow();
  await machines.rename(localMachine, "Desk at home");
  await flush();
  expect(machines.list.get()[0]?.label).toBe("Desk at home");
});

test("adding checks the link here, then follows the page's pairing step by step", () => {
  const { machines, fake } = world();
  const flow = machines.add();
  flow.submit("not a link");
  expect(flow.step.get()).toEqual({ kind: "failed", problem: "malformed", detail: null });
  flow.submit(invite("https://garden.other-tail.ts.net", "a3c9e2d1-55b4-4f0e-8d7a-1b2c3d4e5f60"));
  expect(flow.step.get()).toEqual({ kind: "failed", problem: "otherNetwork", detail: null });
  flow.submit(invite("https://garden.example-tail.ts.net"));
  expect(flow.step.get()).toEqual({ kind: "failed", problem: "known", detail: null });
  const fresh = invite(
    "https://cellar.example-tail.ts.net",
    "a3c9e2d1-55b4-4f0e-8d7a-1b2c3d4e5f60",
  );
  flow.submit(fresh);
  expect(fake.added).toEqual([fresh]);
  expect(flow.step.get()).toEqual({ kind: "connecting" });
  fake.step({ kind: "confirming", code: "482913" });
  expect(flow.step.get()).toEqual({ kind: "confirming", code: "482913", label: null });
  fake.step({ kind: "failed", problem: "mismatch" });
  expect(flow.step.get()).toEqual({ kind: "failed", problem: "mismatch", detail: null });
  flow.submit(fresh);
  fake.step({
    kind: "added",
    environmentId: "a3c9e2d1-55b4-4f0e-8d7a-1b2c3d4e5f60" as never,
    label: "Cellar",
  });
  expect(flow.step.get()).toEqual({
    kind: "added",
    machine: "a3c9e2d1-55b4-4f0e-8d7a-1b2c3d4e5f60",
    label: "Cellar",
  });
  flow.cancel();
  expect(flow.step.get()).toEqual({ kind: "idle" });
});

test("an added machine that cannot be reached since the page opened reads offline while it retries", async () => {
  const { machines, remote } = world();
  const link = () => machines.list.get()[1]?.work.connection.get().link;
  expect(link()).toBe("connecting");
  remote.state.set({
    ...remote.state.get(),
    session: { generation: 2, phase: "failed", failure: { stage: "route", reason: "noResponse" } },
    reconnecting: true,
  } as never);
  await flush();
  expect(link()).toBe("offline");
  remote.state.set({ ...remote.state.get(), session: session("opening") });
  await flush();
  expect(link()).toBe("offline");
  remote.state.set({ ...remote.state.get(), session: session("sendable"), reconnecting: false });
  await flush();
  expect(link()).toBe("connected");
  remote.state.set({ ...remote.state.get(), session: session("opening") });
  await flush();
  expect(link()).toBe("reconnecting");
});

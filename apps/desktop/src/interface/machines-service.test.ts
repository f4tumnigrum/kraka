import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  base64url,
  EnvironmentIdSchema,
  parseDesktopIpcRequest,
  type DesktopIpcPush,
  type DesktopWorkReply,
  type EnvironmentId,
  type EnvironmentIdentity,
} from "@kraka/protocol";
import { openLocalInputs } from "@kraka/client-runtime/sqlite";
import type { Pairing, PairingEvent } from "./machine-pairing";
import { addRemote, readMachineBook, remoteRoute } from "./machine-store";
import {
  openMachines,
  type IpcClient,
  type MachineHooks,
  type MachineService,
} from "./machines-service";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const run of cleanup.splice(0).reverse()) await run();
});

const environment = (id: string) => v.parse(EnvironmentIdSchema, id);

async function identityOf(id: string): Promise<EnvironmentIdentity> {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  return {
    id: environment(id),
    publicKey: base64url(new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey))),
    keyVersion: 1,
  };
}

function inviteLink(identity: EnvironmentIdentity, origin = "http://127.0.0.1:47002") {
  return `${origin}/#environmentId=${identity.id}&publicKey=${identity.publicKey}&keyVersion=1&inviteId=4c1f0a7e-9d3b-4f6a-8e2d-5b7c9a1d3e4f`;
}

type Fake = MachineService & {
  readonly name: string;
  readonly asked: unknown[];
  readonly forgotten: unknown[];
  started: number;
  closed: boolean;
  hang: boolean;
};

function fake(name: string, environmentId: string | null = null): Fake {
  const made: Fake = {
    name,
    asked: [],
    forgotten: [],
    started: 0,
    closed: false,
    hang: false,
    async handle(client, request) {
      made.asked.push(request);
      if (made.hang) await new Promise(() => undefined);
      client.push({ kind: "cache.reset", revision: 0, cache: { from: name } });
      return { kind: "done", value: name };
    },
    forget(client) {
      made.forgotten.push(client);
    },
    foreground: () => undefined,
    start() {
      made.started += 1;
    },
    suspend: () => undefined,
    async close() {
      made.closed = true;
    },
    environment: () => (environmentId === null ? null : environment(environmentId)),
  };
  return made;
}

async function harness(
  options: {
    readonly dir?: string;
    readonly pair?: Pairing;
    readonly seed?: readonly EnvironmentIdentity[];
  } = {},
) {
  const dir = options.dir ?? (await mkdtemp(join(tmpdir(), "kraka-machines-")));
  const storage = openLocalInputs(join(dir, "work.sqlite"));
  for (const identity of options.seed ?? []) {
    const route = remoteRoute(identity, "http://127.0.0.1:47003");
    if (route === null) throw Error("No route");
    await addRemote(storage.state, identity, route);
  }
  const local = fake("local", "env-local");
  const remotes = new Map<string, Fake>();
  const hooks = new Map<string, MachineHooks>();
  const dropped: string[] = [];
  const removed: string[] = [];
  const machines = openMachines({
    local: (made) => {
      hooks.set("local", made);
      return local;
    },
    remote: (environmentId: EnvironmentId, made) => {
      const service = fake(environmentId, environmentId);
      remotes.set(environmentId, service);
      hooks.set(environmentId, made);
      return {
        service,
        close: () => service.close(),
        async drop() {
          dropped.push(environmentId);
        },
      };
    },
    state: storage.state,
    pair: options.pair ?? (() => () => undefined),
    removed: (id) => {
      removed.push(id);
    },
  });
  let open = true;
  const close = async () => {
    if (!open) return;
    open = false;
    await machines.close();
    storage.close();
  };
  cleanup.push(async () => {
    await close();
    if (options.dir === undefined) await rm(dir, { recursive: true, force: true });
  });
  await machines.loaded();
  machines.start();
  return { dir, storage, local, remotes, hooks, dropped, removed, machines, close };
}

function client() {
  const pushes: DesktopIpcPush[] = [];
  const made: IpcClient & { readonly pushes: DesktopIpcPush[] } = {
    pushes,
    push: (message) => {
      pushes.push(message);
    },
  };
  return made;
}

function asker(machines: ReturnType<typeof openMachines>, who: IpcClient) {
  return (message: unknown): Promise<DesktopWorkReply> => {
    const request = parseDesktopIpcRequest(message);
    if (request === null) throw Error(`Invalid request ${JSON.stringify(message)}`);
    return machines.handle(who, request, null);
  };
}

const refused: DesktopWorkReply = { kind: "failed", failure: "refused" };

function lastList(pushes: readonly DesktopIpcPush[]) {
  const found = [...pushes]
    .reverse()
    .find((push) => "machines" in push && push.machines.kind === "list");
  return found && "machines" in found && found.machines.kind === "list"
    ? found.machines.machines
    : null;
}

function steps(pushes: readonly DesktopIpcPush[]) {
  return pushes.flatMap((push) =>
    "machines" in push && push.machines.kind === "addition" ? [push.machines.step] : [],
  );
}

async function until(done: () => boolean, ms = 2_000) {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw Error("Timed out");
    await Bun.sleep(5);
  }
}

test("each work request reaches only the machine it names, and unknown machines are refused", async () => {
  const studio = await identityOf("env-studio");
  const { machines, local, remotes } = await harness({ seed: [studio] });
  const window = client();
  const ask = asker(machines, window);
  expect(await ask({ machine: "local", work: { kind: "attach" } })).toEqual({
    kind: "done",
    value: "local",
  });
  expect(await ask({ machine: "env-studio", work: { kind: "attach" } })).toEqual({
    kind: "done",
    value: "env-studio",
  });
  expect(await ask({ machine: "env-elsewhere", work: { kind: "attach" } })).toEqual(refused);
  expect(local.asked).toEqual([{ kind: "attach" }]);
  expect(remotes.get("env-studio")?.asked).toEqual([{ kind: "attach" }]);
  expect(remotes.get("env-studio")?.started).toBe(1);
  expect(window.pushes).toEqual([
    { machine: "local", work: { kind: "cache.reset", revision: 0, cache: { from: "local" } } },
    {
      machine: "env-studio",
      work: { kind: "cache.reset", revision: 0, cache: { from: "env-studio" } },
    },
  ]);
}, 10_000);

test("a machine that stops answering does not hold up the others", async () => {
  const studio = await identityOf("env-studio");
  const { machines, remotes } = await harness({ seed: [studio] });
  const ask = asker(machines, client());
  const stuck = remotes.get("env-studio");
  if (!stuck) throw Error("No remote");
  stuck.hang = true;
  void ask({ machine: "env-studio", work: { kind: "rpc", method: "project.list", payload: {} } });
  expect(await ask({ machine: "local", work: { kind: "attach" } })).toEqual({
    kind: "done",
    value: "local",
  });
}, 10_000);

test("names are kept per machine across a restart, and the local machine cannot be removed", async () => {
  const studio = await identityOf("env-studio");
  const first = await harness({ seed: [studio] });
  const window = client();
  const ask = asker(first.machines, window);
  await ask({ machines: { kind: "watch" } });
  expect(
    await ask({ machines: { kind: "rename", machine: "env-studio", name: "  Studio  " } }),
  ).toEqual({ kind: "done", value: null });
  expect(await ask({ machines: { kind: "rename", machine: "local", name: "Desk" } })).toEqual({
    kind: "done",
    value: null,
  });
  expect(await ask({ machines: { kind: "rename", machine: "env-gone", name: "x" } })).toEqual(
    refused,
  );
  expect(await ask({ machines: { kind: "remove", machine: "local" } })).toEqual(refused);
  expect(lastList(window.pushes)?.map((machine) => [machine.id, machine.localName])).toEqual([
    ["local", "Desk"],
    ["env-studio", "Studio"],
  ]);
  await first.close();
  const second = await harness({ dir: first.dir });
  const reply = await asker(second.machines, client())({ machines: { kind: "watch" } });
  expect(reply).toEqual({
    kind: "done",
    value: [
      { id: "local", environmentId: null, hostLabel: null, localName: "Desk", origin: null },
      {
        id: "env-studio",
        environmentId: "env-studio",
        hostLabel: null,
        localName: "Studio",
        origin: "http://127.0.0.1:47003",
      },
    ],
  });
}, 10_000);

test("a sendable session's machine label is shown and remembered for when the machine is offline", async () => {
  const studio = await identityOf("env-studio");
  const first = await harness({ seed: [studio] });
  const window = client();
  await asker(first.machines, window)({ machines: { kind: "watch" } });
  first.hooks.get("env-studio")?.state({
    session: { generation: 1, phase: "sendable", configuration: { machineLabel: "studio-mac" } },
    environment: { id: studio.id },
    local: false,
    permissions: [],
    project: null,
    reconnecting: false,
    start: null,
  });
  expect(lastList(window.pushes)?.[1]?.hostLabel).toBe("studio-mac");
  await Bun.sleep(20);
  await first.close();
  const book = await (async () => {
    const storage = openLocalInputs(join(first.dir, "work.sqlite"));
    try {
      return await readMachineBook(storage.state);
    } finally {
      storage.close();
    }
  })();
  expect(book.remotes[0]?.hostLabel).toBe("studio-mac");
}, 10_000);

test("removing a machine closes it, drops its data, and refuses its requests from then on", async () => {
  const studio = await identityOf("env-studio");
  const { machines, remotes, dropped, removed, storage } = await harness({ seed: [studio] });
  const window = client();
  const ask = asker(machines, window);
  await ask({ machines: { kind: "watch" } });
  await ask({ machine: "env-studio", work: { kind: "attach" } });
  expect(await ask({ machines: { kind: "remove", machine: "env-studio" } })).toEqual({
    kind: "done",
    value: null,
  });
  expect(remotes.get("env-studio")?.closed).toBe(true);
  expect(dropped).toEqual(["env-studio"]);
  expect(removed).toEqual(["env-studio"]);
  expect(lastList(window.pushes)?.map((machine) => machine.id)).toEqual(["local"]);
  expect(await ask({ machine: "env-studio", work: { kind: "attach" } })).toEqual(refused);
  expect(await ask({ machines: { kind: "remove", machine: "env-studio" } })).toEqual(refused);
  expect((await readMachineBook(storage.state)).remotes).toEqual([]);
}, 10_000);

test("adding refuses malformed, plain-network and known links, and adopts a paired machine", async () => {
  const garden = await identityOf("env-garden");
  const local = await identityOf("env-local");
  const reports: ((event: PairingEvent) => void)[] = [];
  const cancelled: number[] = [];
  const { machines, remotes } = await harness({
    pair: (_invite, report) => {
      reports.push(report);
      return () => {
        cancelled.push(reports.length);
      };
    },
  });
  const window = client();
  const ask = asker(machines, window);
  await ask({ machines: { kind: "watch" } });
  const add = async (link: string) => {
    const reply = await ask({ machines: { kind: "add", link } });
    if (reply.kind !== "done") throw Error("Refused");
    return (reply.value as { readonly addition: string }).addition;
  };
  await add("not a link");
  await add(inviteLink(garden, "http://192.168.1.4:7000"));
  await add(inviteLink(local));
  await until(() => steps(window.pushes).length === 3);
  expect(
    steps(window.pushes).map((step) => (step.kind === "failed" ? step.problem : step.kind)),
  ).toEqual(["malformed", "notSecure", "known"]);
  const handle = await add(inviteLink(garden));
  await until(() => reports.length === 1);
  reports[0]?.({ kind: "confirming", code: "482913" });
  reports[0]?.({ kind: "added", identity: garden, origin: "http://127.0.0.1:47002" });
  await until(() => steps(window.pushes).some((step) => step.kind === "added"));
  expect(steps(window.pushes).slice(3)).toEqual([
    { kind: "connecting" },
    { kind: "confirming", code: "482913", label: null },
    { kind: "added", machine: "env-garden", label: null },
  ]);
  expect(
    window.pushes.filter(
      (push) =>
        "machines" in push &&
        push.machines.kind === "addition" &&
        push.machines.addition === handle,
    ),
  ).toHaveLength(3);
  expect(lastList(window.pushes)?.map((machine) => [machine.id, machine.origin])).toEqual([
    ["local", null],
    ["env-garden", "http://127.0.0.1:47002"],
  ]);
  expect(remotes.get("env-garden")?.started).toBe(1);
  await add(inviteLink(garden));
  await until(() => steps(window.pushes).length === 7);
  expect(steps(window.pushes).at(-1)).toEqual({ kind: "failed", problem: "known", detail: null });
  expect(cancelled).toEqual([]);
}, 10_000);

test("a window that goes away cancels its additions and is forgotten by every machine", async () => {
  const studio = await identityOf("env-studio");
  const garden = await identityOf("env-garden");
  let cancels = 0;
  let pairs = 0;
  const { machines, local, remotes } = await harness({
    seed: [studio],
    pair: () => {
      pairs += 1;
      return () => {
        cancels += 1;
      };
    },
  });
  const window = client();
  const ask = asker(machines, window);
  await ask({ machine: "local", work: { kind: "attach" } });
  await ask({ machine: "env-studio", work: { kind: "attach" } });
  const reply = await ask({ machines: { kind: "add", link: inviteLink(garden) } });
  expect(reply.kind).toBe("done");
  await until(() => pairs === 1);
  const other = client();
  const handle = (reply as { readonly value: { readonly addition: string } }).value.addition;
  expect(await asker(machines, other)({ machines: { kind: "cancel", addition: handle } })).toEqual(
    refused,
  );
  machines.forget(window);
  expect(cancels).toBe(1);
  expect(local.forgotten).toHaveLength(1);
  expect(remotes.get("env-studio")?.forgotten).toHaveLength(1);
}, 10_000);

import type {
  DesktopAddStep,
  DesktopIpcPush,
  DesktopIpcRequest,
  DesktopMachine,
  DesktopMachinesRequest,
  DesktopWorkReply,
  EnvironmentId,
  EnvironmentIdentity,
  SshProfile,
} from "@kraka/protocol";
import {
  readInviteLink,
  sessionMachineLabel,
  type InviteLink,
  type SessionSnapshot,
  type TransactionalState,
} from "@kraka/client-runtime";
import {
  cleanMachineName,
  isMachineId,
  localMachine,
  readMachineInvite,
  readSshDestination,
  type SshDestination,
} from "@kraka/interface-core";
import type { Pairing, PairingEvent } from "./machine-pairing";
import {
  addRemote,
  noteHostLabel,
  readMachineBook,
  remoteRoute,
  removeRemote,
  renameMachine,
  sshRoute,
  sshText,
  type MachineBook,
  type RemoteRecord,
} from "./machine-store";
import type { SshAddition } from "./ssh-addition";
import type { openWorkService, StatePush, WorkClient } from "./work-service";

export interface IpcClient {
  readonly push: (message: DesktopIpcPush) => void;
}

export type MachineService = Pick<
  ReturnType<typeof openWorkService>,
  "handle" | "forget" | "foreground" | "start" | "suspend" | "close" | "environment"
>;

export interface MachineHooks {
  readonly state: (state: Omit<StatePush, "kind">) => void;
}

export interface RemoteMachine {
  readonly service: MachineService;
  readonly close: () => Promise<void>;
  readonly forget: () => Promise<void>;
  readonly drop: () => Promise<void>;
}

export interface SshAdding {
  readonly hosts: () => Promise<readonly string[]>;
  readonly start: (input: {
    readonly destination: SshDestination;
    readonly known: (environmentId: EnvironmentId) => boolean;
    readonly adopt: (identity: EnvironmentIdentity, profile: SshProfile) => Promise<string>;
    readonly report: (step: DesktopAddStep) => void;
  }) => SshAddition;
}

type Entry = {
  readonly id: string;
  environmentId: EnvironmentId | null;
  readonly service: MachineService;
  readonly remote: RemoteMachine | null;
  hostLabel: string | null;
  localName: string | null;
  readonly origin: string | null;
  readonly ssh: string | null;
};

type Addition = {
  readonly client: IpcClient;
  cancel: () => void;
  approve: () => Promise<boolean>;
};

const refused: DesktopWorkReply = { kind: "failed", failure: "refused" };
const done = (value: unknown): DesktopWorkReply => ({ kind: "done", value });
const emptyBook: MachineBook = { localName: null, remotes: [] };

export function openMachines<L extends MachineService>(options: {
  readonly local: (hooks: MachineHooks) => L;
  readonly remote: (environmentId: EnvironmentId, hooks: MachineHooks) => RemoteMachine;
  readonly state: TransactionalState;
  readonly pair: Pairing;
  readonly ssh?: SshAdding;
  readonly removed?: (id: string) => void;
}) {
  const entries = new Map<string, Entry>();
  const clients = new Map<IpcClient, Map<string, WorkClient>>();
  const watchers = new Set<IpcClient>();
  const additions = new Map<string, Addition>();
  let handles = 0;
  let closed = false;
  let started = false;
  let suspended = false;

  function hooksFor(id: string): MachineHooks {
    return { state: (state) => observe(id, state) };
  }

  const localService = options.local(hooksFor(localMachine));
  const local: Entry = {
    id: localMachine,
    environmentId: null,
    service: localService,
    remote: null,
    hostLabel: null,
    localName: null,
    origin: null,
    ssh: null,
  };
  entries.set(localMachine, local);

  function record(entry: Entry): DesktopMachine {
    return {
      id: entry.id,
      environmentId: entry.environmentId,
      hostLabel: entry.hostLabel,
      localName: entry.localName,
      origin: entry.origin,
      ssh: entry.ssh,
    };
  }

  function list(): DesktopMachine[] {
    return [...entries.values()].map(record);
  }

  function pushList() {
    if (closed) return;
    const machines = list();
    for (const watcher of watchers) watcher.push({ machines: { kind: "list", machines } });
  }

  function observe(id: string, state: Omit<StatePush, "kind">) {
    const entry = entries.get(id);
    if (!entry || closed) return;
    let changed = false;
    if (
      entry === local &&
      state.environment !== null &&
      state.environment.id !== entry.environmentId
    ) {
      entry.environmentId = state.environment.id;
      changed = true;
    }
    const label = sessionMachineLabel(state.session as SessionSnapshot);
    if (label !== null && label !== entry.hostLabel) {
      entry.hostLabel = label;
      changed = true;
      if (entry.environmentId !== null && entry.remote !== null)
        void noteHostLabel(options.state, entry.environmentId, label).catch(() => false);
    }
    if (changed) pushList();
  }

  function openRemote(remote: RemoteRecord): Entry {
    const machine = options.remote(remote.environmentId, hooksFor(remote.environmentId));
    const entry: Entry = {
      id: remote.environmentId,
      environmentId: remote.environmentId,
      service: machine.service,
      remote: machine,
      hostLabel: remote.hostLabel,
      localName: remote.localName,
      origin: remote.origin,
      ssh: remote.ssh,
    };
    entries.set(entry.id, entry);
    if (started && !suspended) machine.service.start();
    return entry;
  }

  const loaded = (async () => {
    const book = await readMachineBook(options.state).catch(() => emptyBook);
    if (closed) return;
    local.localName = book.localName;
    for (const remote of book.remotes)
      if (isMachineId(remote.environmentId) && !entries.has(remote.environmentId))
        openRemote(remote);
    pushList();
  })();

  function clientFor(client: IpcClient, id: string): WorkClient {
    let held = clients.get(client);
    if (!held) {
      held = new Map();
      clients.set(client, held);
    }
    let wrapper = held.get(id);
    if (!wrapper) {
      wrapper = { push: (work) => client.push({ machine: id, work }) };
      held.set(id, wrapper);
    }
    return wrapper;
  }

  function known(environmentId: EnvironmentId): boolean {
    return (
      entries.has(environmentId) ||
      local.environmentId === environmentId ||
      local.service.environment() === environmentId
    );
  }

  function begin(client: IpcClient) {
    handles += 1;
    const handle = `a${String(handles)}`;
    const report = (step: DesktopAddStep) => {
      if (closed || !additions.has(handle)) return;
      if (step.kind === "added" || step.kind === "failed") additions.delete(handle);
      client.push({ machines: { kind: "addition", addition: handle, step } });
    };
    const addition: Addition = {
      client,
      cancel: () => undefined,
      approve: async () => false,
    };
    additions.set(handle, addition);
    return { handle, report, addition };
  }

  function addSsh(client: IpcClient, typed: string): string {
    const { handle, report, addition } = begin(client);
    queueMicrotask(() => {
      const destination = readSshDestination(typed);
      if (destination === null)
        return report({ kind: "failed", problem: "malformed", detail: null });
      if (options.ssh === undefined)
        return report({ kind: "failed", problem: "unavailable", detail: null });
      const started = options.ssh.start({
        destination,
        known,
        adopt: async (identity, profile) => (await adopt(identity, null, profile)).id,
        report,
      });
      addition.cancel = started.cancel;
      addition.approve = started.approve;
    });
    return handle;
  }

  function add(client: IpcClient, link: string): string {
    const { handle, report, addition } = begin(client);
    queueMicrotask(() => {
      const read = readMachineInvite(link, { kind: "desktop" });
      if (read.kind === "problem")
        return report({
          kind: "failed",
          problem: read.problem === "notSecure" ? "notSecure" : "malformed",
          detail: null,
        });
      const invite = readInviteLink(link.trim(), URL);
      if (invite === null) return report({ kind: "failed", problem: "malformed", detail: null });
      if (known(invite.identity.id))
        return report({ kind: "failed", problem: "known", detail: null });
      report({ kind: "connecting" });
      addition.cancel = options.pair(invite, (event) => {
        if (!additions.has(handle)) return;
        if (event.kind === "confirming")
          return report({ kind: "confirming", code: event.code, label: null });
        if (event.kind === "failed")
          return report({ kind: "failed", problem: event.problem, detail: event.detail });
        void adopt(event.identity, event.origin, null).then(
          (entry) => report({ kind: "added", machine: entry.id, label: entry.hostLabel }),
          () => report({ kind: "failed", problem: "unavailable", detail: null }),
        );
      });
    });
    return handle;
  }

  async function adopt(
    identity: Extract<PairingEvent, { kind: "added" }>["identity"],
    origin: string | null,
    profile: SshProfile | null,
  ): Promise<Entry> {
    const present = entries.get(identity.id);
    if (present) return present;
    const route =
      profile !== null ? sshRoute(profile) : origin === null ? null : remoteRoute(identity, origin);
    if (route === null) throw Error("The machine has no usable address");
    await addRemote(options.state, identity, route, profile);
    if (closed) throw Error("The app is closing");
    const entry =
      entries.get(identity.id) ??
      openRemote({
        environmentId: identity.id,
        localName: null,
        hostLabel: null,
        origin: profile === null ? route.endpoint : null,
        ssh: profile === null ? null : sshText(profile),
      });
    pushList();
    return entry;
  }

  async function remove(entry: Entry) {
    const environmentId = entry.environmentId;
    if (entry.remote === null || environmentId === null) return;
    await entry.remote.forget().catch(() => undefined);
    if (entries.get(entry.id) !== entry) return;
    entries.delete(entry.id);
    for (const held of clients.values()) held.delete(entry.id);
    pushList();
    options.removed?.(entry.id);
    await entry.remote.close().catch(() => undefined);
    await removeRemote(options.state, environmentId).catch(() => undefined);
    await entry.remote.drop().catch(() => undefined);
  }

  async function manage(client: IpcClient, request: DesktopMachinesRequest) {
    await loaded;
    if (closed) return { kind: "failed", failure: "offline" } as const;
    switch (request.kind) {
      case "watch":
        watchers.add(client);
        return done(list());
      case "add":
        return done({ addition: add(client, request.link) });
      case "sshHosts":
        return options.ssh === undefined
          ? done([])
          : done(await options.ssh.hosts().catch((): readonly string[] => []));
      case "addSsh":
        return done({ addition: addSsh(client, request.destination) });
      case "approve": {
        const addition = additions.get(request.addition);
        if (addition?.client !== client) return refused;
        return done(await addition.approve());
      }
      case "cancel": {
        const addition = additions.get(request.addition);
        if (addition?.client !== client) return refused;
        additions.delete(request.addition);
        addition.cancel();
        return done(null);
      }
      case "remove": {
        const entry = entries.get(request.machine);
        if (!entry || entry === local) return refused;
        await remove(entry);
        return done(null);
      }
      case "rename": {
        const entry = entries.get(request.machine);
        if (!entry) return refused;
        const name = request.name === null ? null : cleanMachineName(request.name);
        const saved = await renameMachine(
          options.state,
          entry === local ? null : entry.environmentId,
          name,
        ).catch(() => false);
        if (!saved || entries.get(entry.id) !== entry) return refused;
        entry.localName = name;
        pushList();
        return done(null);
      }
    }
  }

  return {
    async handle(
      client: IpcClient,
      request: DesktopIpcRequest,
      bytes: Uint8Array | null,
    ): Promise<DesktopWorkReply> {
      if (closed) return { kind: "failed", failure: "offline" };
      if ("machines" in request) return manage(client, request.machines);
      await loaded;
      const entry = entries.get(request.machine);
      if (!entry) return refused;
      return entry.service.handle(clientFor(client, entry.id), request.work, bytes);
    },
    forget(client: IpcClient) {
      watchers.delete(client);
      const held = clients.get(client);
      clients.delete(client);
      for (const [id, wrapper] of held ?? []) entries.get(id)?.service.forget(wrapper);
      for (const [handle, addition] of additions)
        if (addition.client === client) {
          additions.delete(handle);
          addition.cancel();
        }
    },
    start() {
      started = true;
      suspended = false;
      for (const entry of entries.values()) entry.service.start();
    },
    suspend() {
      suspended = true;
      for (const entry of entries.values()) entry.service.suspend();
    },
    foreground() {
      for (const entry of entries.values()) entry.service.foreground();
    },
    local: localService,
    loaded: () => loaded,
    machineOf(environmentId: string): string | null {
      if (local.environmentId === environmentId || local.service.environment() === environmentId)
        return localMachine;
      return entries.has(environmentId) && environmentId !== localMachine ? environmentId : null;
    },
    remote(environmentId: EnvironmentId): boolean {
      const entry = entries.get(environmentId);
      return entry !== undefined && entry !== local;
    },
    list,
    async close() {
      if (closed) return;
      closed = true;
      for (const addition of additions.values()) addition.cancel();
      additions.clear();
      watchers.clear();
      await Promise.all(
        [...entries.values()].map((entry) =>
          entry.remote === null ? entry.service.close() : entry.remote.close(),
        ),
      );
    },
  };
}

export type Machines = ReturnType<typeof openMachines<ReturnType<typeof openWorkService>>>;

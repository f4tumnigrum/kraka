import {
  type AddSource,
  type AddStep,
  type Connection,
  type Language,
  type WorkProject,
  Refusal,
  admitMachines,
  localMachine,
  readMachineInvite,
} from "@kraka/interface-core";
import { Store } from "../lib/store";
import type { Machine, MachineAddition, Machines, MachineScope } from "../platform/contract";
import { type MachineNames, machineNames } from "../platform/machines/machine-names";
import { type SampleFlags, type SampleRemote, defaultFlags } from "./sample-flags";
import type { SampleAccess } from "./sample-projects";
import { type Timers, realTimers, sampleId } from "./sample-thread";
import { type Draft, type SampleShape, samplePicks, sampleWork } from "./sample-world";

export const sampleRemote = "6f1d2a40-0b7e-4c3a-9c55-0d5c2b7e9a11";
export const samplePage = "https://desk.example-tail.ts.net";
export const sampleArrival = "a3c9e2d1-55b4-4f0e-8d7a-1b2c3d4e5f60";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

const studioProject = {
  render: sampleId("prj", 1),
  dotfiles: sampleId("prj", 2),
  scratch: sampleId("prj", 9),
} as const;

const studioProjects: readonly WorkProject[] = [
  {
    id: studioProject.render,
    name: "render-farm",
    root: "/home/sample/render-farm",
    repository: true,
    scratch: false,
  },
  {
    id: studioProject.dotfiles,
    name: "dotfiles",
    root: "/home/sample/dotfiles",
    repository: false,
    scratch: false,
  },
  { id: studioProject.scratch, name: "scratch", root: null, repository: false, scratch: true },
];

const studioRecent: readonly Draft[] = [
  {
    title: ["压缩夜间渲染队列", "Shorten the nightly render queue"],
    project: studioProject.render,
    ago: 9 * minute,
    scene: "running",
    executor: samplePicks.codex,
    mode: "edits",
  },
  {
    title: ["GPU 节点为什么掉线", "Why do the GPU nodes drop out"],
    project: studioProject.render,
    ago: 34 * minute,
    scene: "question",
    executor: samplePicks.sonnet,
    mode: "edits",
  },
  {
    title: ["整理 shell 别名", "Tidy the shell aliases"],
    project: studioProject.dotfiles,
    ago: 3 * hour,
    scene: "idle",
    executor: samplePicks.opus,
    mode: "ask",
    pinned: true,
  },
  {
    title: ["给缓存目录加上清理任务", "Add a cleanup job for the cache folder"],
    project: studioProject.render,
    ago: 26 * hour,
    scene: "idle",
    executor: samplePicks.codex,
    mode: "edits",
  },
];

const studioEarlier: readonly Draft[] = [
  {
    title: ["迁移到新的存储卷", "Move to the new storage volume"],
    project: studioProject.render,
    ago: 12 * day,
    scene: "idle",
    executor: samplePicks.opus,
    mode: "edits",
  },
];

const studioShape: SampleShape = {
  environmentId: sampleRemote,
  projects: studioProjects,
  scratch: studioProject.scratch,
  recent: studioRecent,
  earlier: studioEarlier,
  local: false,
};

const arrivalShape: SampleShape = {
  environmentId: sampleArrival,
  projects: [
    {
      id: sampleId("prj", 1),
      name: "garden",
      root: "/srv/garden",
      repository: false,
      scratch: false,
    },
    { id: sampleId("prj", 9), name: "scratch", root: null, repository: false, scratch: true },
  ],
  scratch: sampleId("prj", 9),
  recent: [],
  earlier: [],
  local: false,
};

export interface SampleMachineOptions {
  readonly language: Language;
  readonly access?: SampleAccess;
  readonly flags?: SampleFlags;
  readonly timers?: Timers;
  readonly now?: number;
  readonly names?: MachineNames;
}

function remoteConnection(base: Connection, remote: SampleRemote): Connection {
  switch (remote) {
    case "online":
      return base;
    case "offline":
      return { ...base, link: "offline", permissions: [], problem: "local.client.connection_lost" };
    case "outdated":
      return { ...base, link: "offline", permissions: [], problem: "local.client.daemon_too_old" };
  }
}

interface Remote {
  readonly scope: MachineScope;
  readonly state: Store<SampleRemote>;
  readonly hostLabel: string;
  readonly origin: string;
  readonly ssh?: string;
}

function remoteOf(
  scope: MachineScope,
  remote: SampleRemote,
  hostLabel: string,
  origin: string,
): Remote {
  const state = new Store<SampleRemote>(remote);
  const read = (): Connection => remoteConnection(scope.work.connection.get(), state.get());
  const connection = new Store<Connection>(read());
  const follow = (): void => {
    connection.set(read());
  };
  scope.work.connection.subscribe(follow);
  state.subscribe(follow);
  return { scope: { ...scope, work: { ...scope.work, connection } }, state, hostLabel, origin };
}

export function sampleMachines(options: SampleMachineOptions): Machines {
  const flags = options.flags ?? defaultFlags;
  const timers = options.timers ?? realTimers;
  const names = options.names ?? machineNames(null);
  const source: AddSource =
    flags.source === "desktop" ? { kind: "desktop" } : { kind: "browser", page: samplePage };
  const common = {
    language: options.language,
    flags,
    timers,
    ...(options.access === undefined ? {} : { access: options.access }),
    ...(options.now === undefined ? {} : { now: options.now }),
  };
  const local = sampleWork(common);
  const remotes = new Map<string, Remote>();
  if (flags.machines === "two")
    remotes.set(
      sampleRemote,
      remoteOf(
        sampleWork({ ...common, shape: studioShape }),
        flags.remote,
        "studio",
        "https://studio.example-tail.ts.net",
      ),
    );
  const machineOf = (id: string, remote: Remote): Machine => {
    const localName = names.names.get()[id] ?? null;
    return {
      ...remote.scope,
      id,
      environmentId: id,
      label: localName ?? remote.hostLabel,
      hostLabel: remote.hostLabel,
      localName,
      local: false,
      reach:
        remote.ssh === undefined
          ? { kind: "address", origin: remote.origin }
          : { kind: "ssh", host: remote.ssh },
      update:
        remote.state.get() === "outdated"
          ? async () => {
              await new Promise((resolve) => {
                timers.set(() => {
                  resolve(null);
                }, 900);
              });
              remote.state.set("online");
            }
          : null,
    };
  };
  const build = (): readonly Machine[] => {
    const localName = names.names.get()[localMachine] ?? null;
    return admitMachines([
      {
        ...local,
        id: localMachine,
        environmentId: "env_sample",
        label: localName,
        hostLabel: null,
        localName,
        local: true,
        reach: { kind: "this" },
        update: null,
      },
      ...[...remotes].map(([id, remote]) => machineOf(id, remote)),
    ]);
  };
  const list = new Store(build());
  const refresh = (): void => {
    list.set(build());
  };
  names.names.subscribe(refresh);
  for (const remote of remotes.values()) remote.state.subscribe(refresh);

  const add = (): MachineAddition => {
    const step = new Store<AddStep>({ kind: "idle" });
    let turn = 0;
    let approving: (() => void) | null = null;
    const later = (mine: number, ms: number, run: () => void): void => {
      timers.set(() => {
        if (turn === mine) run();
      }, ms);
    };
    return {
      step,
      submit: (link) => {
        turn += 1;
        const mine = turn;
        const read = readMachineInvite(link, source);
        step.set({ kind: "connecting" });
        later(mine, 700, () => {
          if (read.kind === "problem") {
            step.set({ kind: "failed", problem: read.problem, detail: null });
            return;
          }
          if (read.invite.inviteId === "expired") {
            step.set({ kind: "failed", problem: "expired", detail: null });
            return;
          }
          step.set({ kind: "confirming", code: "482913", label: "garden" });
          later(mine, 3200, () => {
            const id = read.invite.environmentId;
            if (!remotes.has(id))
              remotes.set(
                id,
                remoteOf(
                  sampleWork({ ...common, shape: { ...arrivalShape, environmentId: id } }),
                  "online",
                  "garden",
                  read.invite.origin,
                ),
              );
            refresh();
            step.set({ kind: "added", machine: id, label: "garden" });
          });
        });
      },
      submitSsh: (destination) => {
        turn += 1;
        const mine = turn;
        const host = destination.trim();
        const stages = ["checking", "installing", "starting", "inviting", "forwarding"] as const;
        stages.forEach((stage, index) => {
          later(mine, index * 600, () => {
            step.set({ kind: "preparing", stage });
          });
        });
        const waited = stages.length * 600;
        later(mine, waited, () => {
          step.set({ kind: "connecting" });
        });
        later(mine, waited + 500, () => {
          step.set({
            kind: "confirming",
            code: "482913",
            label: null,
            remote: { code: null, approving: false },
          });
        });
        later(mine, waited + 1400, () => {
          step.set({
            kind: "confirming",
            code: "482913",
            label: null,
            remote: { code: host.includes("other") ? "771204" : "482913", approving: false },
          });
        });
        approving = () => {
          later(mine, 900, () => {
            const id = sampleArrival;
            if (!remotes.has(id))
              remotes.set(id, {
                ...remoteOf(
                  sampleWork({ ...common, shape: { ...arrivalShape, environmentId: id } }),
                  "online",
                  "garden",
                  "",
                ),
                ssh: host,
              });
            refresh();
            step.set({ kind: "added", machine: id, label: "garden" });
          });
        };
      },
      approve: () => {
        const run = approving;
        approving = null;
        run?.();
      },
      cancel: () => {
        turn += 1;
        approving = null;
        step.set({ kind: "idle" });
      },
    };
  };

  return {
    source,
    list,
    add,
    sshHosts:
      source.kind === "desktop"
        ? async () => ["studio", "render-box", "pi@garden.local:2222"]
        : null,
    remove: async (id) => {
      if (id === localMachine || !remotes.delete(id)) throw new Refusal("local.threads.invalid");
      refresh();
    },
    rename: async (id, name) => {
      if (!list.get().some((machine) => machine.id === id))
        throw new Refusal("local.threads.invalid");
      names.set(id, name);
    },
  };
}

import { sessionMachineLabel } from "@kraka/client-runtime";
import {
  type AddSource,
  type AddStep,
  type Connection,
  Refusal,
  admitMachines,
  localMachine,
  readMachineInvite,
} from "@kraka/interface-core";
import { Store } from "../../lib/store";
import type { Machine, MachineAddition, Machines, MachineScope, Readable } from "../contract";
import { type WorkSource, browserLink } from "../live/browser-link";
import { liveWork } from "../live/live-platform";

type WorkLink = WorkSource;

export interface LinkedMachine {
  readonly environmentId: string;
  readonly origin: string;
  readonly link: WorkLink;
}

export interface MachineBook {
  readonly names: Readonly<Record<string, string>>;
  readonly labels: Readonly<Record<string, string>>;
}

export type AddProgress =
  | { readonly kind: "connecting" }
  | { readonly kind: "confirming"; readonly code: string }
  | { readonly kind: "added"; readonly environmentId: string; readonly label: string | null }
  | { readonly kind: "failed"; readonly problem: Extract<AddStep, { kind: "failed" }>["problem"] };

export interface BrowserMachines {
  readonly serving: WorkLink;
  readonly state: Readable<{
    readonly remotes: readonly LinkedMachine[];
    readonly book: MachineBook;
  }>;
  readonly add: (text: string, report: (step: AddProgress) => void) => () => void;
  readonly remove: (environmentId: string) => Promise<boolean>;
  readonly rename: (id: string, name: string | null) => Promise<void>;
}

type Upgrade = Machine["update"];

const invalid = (): Refusal => new Refusal("local.threads.invalid");

function stepOf(progress: AddProgress): AddStep {
  switch (progress.kind) {
    case "connecting":
      return { kind: "connecting" };
    case "confirming":
      return { kind: "confirming", code: progress.code, label: null };
    case "added":
      return { kind: "added", machine: progress.environmentId, label: progress.label };
    case "failed":
      return { kind: "failed", problem: progress.problem, detail: null };
  }
}

function negotiatedMinor(link: WorkLink): number | null {
  const session = link.state.get().session;
  return session.phase === "sendable" ? session.authorization.protocolVersion.minor : null;
}

function daemonVersion(link: WorkLink): string | null {
  const session = link.state.get().session;
  return session.phase === "sendable" ? (session.configuration.daemonVersion ?? null) : null;
}

function sameMachine(a: Machine, b: Machine): boolean {
  return (
    a.work === b.work &&
    a.environmentId === b.environmentId &&
    a.label === b.label &&
    a.hostLabel === b.hostLabel &&
    a.localName === b.localName &&
    (a.update === null) === (b.update === null)
  );
}

function awayScope(scope: MachineScope): MachineScope {
  let away = false;
  const read = (): Connection => {
    const current = scope.work.connection.get();
    if (current.link === "connected") away = false;
    else if (current.link === "connecting" && current.problem !== null) away = true;
    return away && current.link === "connecting" ? { ...current, link: "offline" } : current;
  };
  const connection = new Store<Connection>(read());
  scope.work.connection.subscribe(() => {
    connection.set(read());
  });
  return { ...scope, work: { ...scope.work, connection } };
}

export function browserMachines(store: BrowserMachines, source: AddSource): Machines {
  const serving = liveWork(browserLink(store.serving));
  const scopes = new Map<WorkLink, { scope: MachineScope; stop: () => void }>();
  const held = new Map<string, Machine>();
  const upgrades = new Map<string, Upgrade>();

  const upgradeFor = (machine: LinkedMachine): Upgrade => {
    const remote = negotiatedMinor(machine.link);
    const local = negotiatedMinor(store.serving);
    const target = daemonVersion(store.serving);
    const allowed = machine.link.state.get().permissions.includes("environment.upgrade");
    if (remote === null || local === null || target === null || remote >= local || !allowed) {
      upgrades.delete(machine.environmentId);
      return null;
    }
    const known = upgrades.get(machine.environmentId);
    if (known) return known;
    const run = async (): Promise<void> => {
      const receipt = await machine.link.rpc("environment.upgrade", { targetVersion: target });
      if (receipt.kind !== "accepted") throw new Refusal("err.generic.final");
    };
    upgrades.set(machine.environmentId, run);
    return run;
  };

  const stable = (next: Machine): Machine => {
    const before = held.get(next.id);
    if (before !== undefined && sameMachine(before, next)) return before;
    held.set(next.id, next);
    return next;
  };

  const build = (): readonly Machine[] => {
    const { remotes, book } = store.state.get();
    const servingId = store.serving.state.get().identity?.id ?? null;
    const localName = book.names[localMachine] ?? null;
    const servingLabel =
      sessionMachineLabel(store.serving.state.get().session) ??
      (servingId === null ? null : (book.labels[servingId] ?? null));
    const machines: Machine[] = [
      stable({
        ...serving,
        id: localMachine,
        environmentId: serving.work.connection.get().environmentId,
        label: localName ?? servingLabel,
        hostLabel: servingLabel,
        localName,
        local: true,
        reach: { kind: "page" },
        update: null,
      }),
    ];
    for (const machine of remotes) {
      const scope = scopes.get(machine.link)?.scope;
      if (scope === undefined) continue;
      const name = book.names[machine.environmentId] ?? null;
      const hostLabel =
        sessionMachineLabel(machine.link.state.get().session) ??
        book.labels[machine.environmentId] ??
        null;
      machines.push(
        stable({
          ...scope,
          id: machine.environmentId,
          environmentId: machine.environmentId,
          label: name ?? hostLabel,
          hostLabel,
          localName: name,
          local: false,
          reach: { kind: "address", origin: machine.origin },
          update: upgradeFor(machine),
        }),
      );
    }
    for (const id of [...held.keys()])
      if (!machines.some((machine) => machine.id === id)) held.delete(id);
    return admitMachines(machines);
  };

  const list = new Store<readonly Machine[]>([]);
  const refresh = (): void => {
    const next = build();
    const before = list.get();
    if (next.length !== before.length || next.some((machine, index) => machine !== before[index]))
      list.set(next);
  };

  const follow = (): void => {
    const { remotes } = store.state.get();
    for (const [link, entry] of scopes)
      if (!remotes.some((machine) => machine.link === link)) {
        entry.stop();
        scopes.delete(link);
      }
    for (const machine of remotes)
      if (!scopes.has(machine.link))
        scopes.set(machine.link, {
          scope: awayScope(liveWork(browserLink(machine.link))),
          stop: machine.link.state.subscribe(refresh),
        });
    refresh();
  };

  store.state.subscribe(follow);
  store.serving.state.subscribe(refresh);
  serving.work.connection.subscribe(refresh);
  follow();

  return {
    source,
    list,
    sshHosts: null,
    add: (): MachineAddition => {
      const step = new Store<AddStep>({ kind: "idle" });
      let cancel: (() => void) | null = null;
      let turn = 0;
      return {
        step,
        submit: (link) => {
          cancel?.();
          turn += 1;
          const mine = turn;
          const read = readMachineInvite(link, source);
          if (read.kind === "problem") {
            step.set({ kind: "failed", problem: read.problem, detail: null });
            return;
          }
          if (list.get().some((machine) => machine.environmentId === read.invite.environmentId)) {
            step.set({ kind: "failed", problem: "known", detail: null });
            return;
          }
          step.set({ kind: "connecting" });
          cancel = store.add(link, (progress) => {
            if (mine === turn) step.set(stepOf(progress));
          });
        },
        submitSsh: () => {
          step.set({ kind: "failed", problem: "unavailable", detail: null });
        },
        approve: () => undefined,
        cancel: () => {
          turn += 1;
          cancel?.();
          cancel = null;
          step.set({ kind: "idle" });
        },
      };
    },
    remove: async (id) => {
      if (id === localMachine || !(await store.remove(id))) throw invalid();
    },
    rename: async (id, name) => {
      if (!list.get().some((machine) => machine.id === id)) throw invalid();
      await store.rename(id, name);
    },
  };
}

import { clientVersion, sessionMachineLabel } from "@kraka/client-runtime";
import { type AddStep, Refusal, admitMachines, localMachine } from "@kraka/interface-core";
import {
  type DesktopMachine,
  DesktopMachineSchema,
  type DesktopMachinesRequest,
} from "@kraka/protocol";
import * as v from "valibot";
import { Store } from "../../lib/store";
import type { Machine, MachineAddition, Machines, MachineScope } from "../contract";
import type { DesktopHub } from "../live/desktop-hub";
import type { EnvironmentLink, LinkState } from "../live/link";

interface Held {
  readonly link: EnvironmentLink;
  readonly scope: MachineScope;
  readonly stop: () => void;
  shown: { readonly key: string; readonly machine: Machine } | null;
}

const AdditionSchema = v.strictObject({ addition: v.string() });
const HostsSchema = v.array(v.pipe(v.string(), v.maxLength(256)));
const localRecord: DesktopMachine = {
  id: localMachine,
  environmentId: null,
  hostLabel: null,
  localName: null,
  origin: null,
  ssh: null,
};

function outdated(state: LinkState): boolean {
  const { session } = state;
  return (
    session.phase === "sendable" &&
    session.authorization.protocolVersion.minor < clientVersion.minor &&
    state.permissions.includes("environment.upgrade")
  );
}

export function desktopMachines(
  hub: DesktopHub,
  open: (machine: string) => { readonly link: EnvironmentLink; readonly scope: MachineScope },
  version: string,
): Machines {
  const held = new Map<string, Held>();
  let records: readonly DesktopMachine[] = [localRecord];
  const list = new Store<readonly Machine[]>([]);

  const upgrade = (link: EnvironmentLink) => async (): Promise<void> => {
    const receipt = await link.rpc("environment.upgrade", { targetVersion: version });
    if (receipt.kind !== "accepted") throw new Refusal("say.mach.problem.outdated");
  };

  function holding(machine: string): Held {
    const known = held.get(machine);
    if (known) return known;
    const opened = open(machine);
    const entry: Held = {
      ...opened,
      stop: opened.link.state.subscribe(refresh),
      shown: null,
    };
    held.set(machine, entry);
    return entry;
  }

  function machineOf(record: DesktopMachine): Machine {
    const entry = holding(record.id);
    const state = entry.link.state.get();
    const local = record.id === localMachine;
    const hostLabel = sessionMachineLabel(state.session) ?? record.hostLabel;
    const environmentId = record.environmentId ?? state.environment?.id ?? null;
    const updatable = !local && outdated(state);
    const label = record.localName ?? (local ? null : hostLabel);
    const key = JSON.stringify([
      environmentId,
      label,
      hostLabel,
      record.localName,
      record.origin,
      record.ssh,
      updatable,
    ]);
    if (entry.shown?.key === key) return entry.shown.machine;
    const machine: Machine = {
      ...entry.scope,
      id: record.id,
      environmentId,
      label,
      hostLabel,
      localName: record.localName,
      local,
      reach: local
        ? { kind: "this" }
        : record.ssh !== null
          ? { kind: "ssh", host: record.ssh }
          : { kind: "address", origin: record.origin ?? "" },
      update: updatable ? upgrade(entry.link) : null,
    };
    entry.shown = { key, machine };
    return machine;
  }

  function refresh(): void {
    const next = admitMachines(records.map(machineOf));
    const current = list.get();
    if (next.length !== current.length || next.some((machine, index) => machine !== current[index]))
      list.set(next);
  }

  function adopt(machines: readonly DesktopMachine[]): void {
    const local = machines.find((machine) => machine.id === localMachine) ?? localRecord;
    records = [local, ...machines.filter((machine) => machine.id !== localMachine)];
    const wanted = new Set(records.map((machine) => machine.id));
    for (const [id, entry] of held)
      if (!wanted.has(id)) {
        held.delete(id);
        entry.stop();
        entry.link.close();
      }
    refresh();
  }

  refresh();
  hub.onList(adopt);
  void hub.manage({ kind: "watch" }).then((reply) => {
    if (reply.kind !== "done") return;
    const parsed = v.safeParse(v.array(DesktopMachineSchema), reply.value);
    if (parsed.success) adopt(parsed.output);
  });

  const refused = (): Refusal => new Refusal("local.threads.invalid");

  const add = (): MachineAddition => {
    const step = new Store<AddStep>({ kind: "idle" });
    let turn = 0;
    let addition: string | null = null;
    let stop: (() => void) | null = null;
    const forget = (): void => {
      stop?.();
      stop = null;
      addition = null;
    };
    const start = (request: DesktopMachinesRequest, first: AddStep): void => {
      turn += 1;
      const mine = turn;
      forget();
      step.set(first);
      void hub.manage(request).then((reply) => {
        const parsed = reply.kind === "done" ? v.safeParse(AdditionSchema, reply.value) : null;
        if (!parsed?.success) {
          if (mine === turn) step.set({ kind: "failed", problem: "other", detail: null });
          return;
        }
        const issued = parsed.output.addition;
        if (mine !== turn) {
          void hub.manage({ kind: "cancel", addition: issued });
          return;
        }
        addition = issued;
        stop = hub.onAddition(issued, (next) => {
          if (mine !== turn) return;
          step.set(next);
          if (next.kind === "added" || next.kind === "failed") forget();
        });
      });
    };
    return {
      step,
      submit: (link) => {
        start({ kind: "add", link }, { kind: "connecting" });
      },
      submitSsh: (destination) => {
        start({ kind: "addSsh", destination }, { kind: "preparing", stage: "checking" });
      },
      approve: () => {
        const issued = addition;
        if (issued !== null) void hub.manage({ kind: "approve", addition: issued });
      },
      cancel: () => {
        turn += 1;
        const issued = addition;
        forget();
        if (issued !== null) void hub.manage({ kind: "cancel", addition: issued });
        step.set({ kind: "idle" });
      },
    };
  };

  return {
    source: { kind: "desktop" },
    list,
    add,
    sshHosts: async () => {
      const reply = await hub.manage({ kind: "sshHosts" });
      const parsed = reply.kind === "done" ? v.safeParse(HostsSchema, reply.value) : null;
      return parsed?.success ? parsed.output : [];
    },
    remove: async (id) => {
      if (id === localMachine) throw refused();
      const reply = await hub.manage({ kind: "remove", machine: id });
      if (reply.kind !== "done") throw refused();
    },
    rename: async (id, name) => {
      const reply = await hub.manage({ kind: "rename", machine: id, name });
      if (reply.kind !== "done") throw refused();
    },
  };
}

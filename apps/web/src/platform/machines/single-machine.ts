import { type AddSource, type AddStep, Refusal, localMachine } from "@kraka/interface-core";
import { Store } from "../../lib/store";
import type { Machine, MachineReach, Machines, MachineScope } from "../contract";
import { type MachineNames, machineNames } from "./machine-names";

const unavailable = (): Promise<never> =>
  Promise.reject(new Refusal("say.mach.problem.unavailable"));

export function singleMachine(
  scope: MachineScope,
  reach: MachineReach,
  source: AddSource,
  names: MachineNames = machineNames(),
): Machines {
  const read = (): Machine => {
    const localName = names.names.get()[localMachine] ?? null;
    return {
      ...scope,
      id: localMachine,
      environmentId: scope.work.connection.get().environmentId,
      label: localName,
      hostLabel: null,
      localName,
      local: true,
      reach,
      update: null,
    };
  };
  const list = new Store<readonly Machine[]>([read()]);
  const refresh = (): void => {
    const [current] = list.get();
    const next = read();
    if (current?.environmentId !== next.environmentId || current.localName !== next.localName)
      list.set([next]);
  };
  scope.work.connection.subscribe(refresh);
  names.names.subscribe(refresh);
  return {
    source,
    list,
    sshHosts: null,
    add: () => {
      const step = new Store<AddStep>({ kind: "idle" });
      return {
        step,
        submit: () => {
          step.set({ kind: "failed", problem: "unavailable", detail: null });
        },
        submitSsh: () => {
          step.set({ kind: "failed", problem: "unavailable", detail: null });
        },
        approve: () => undefined,
        cancel: () => {
          step.set({ kind: "idle" });
        },
      };
    },
    remove: unavailable,
    rename: async (id, name) => {
      if (id !== localMachine) return unavailable();
      names.set(id, name);
    },
  };
}

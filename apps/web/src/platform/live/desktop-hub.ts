import type { WorkBridge } from "@kraka/interface-core";
import {
  type DesktopAddStep,
  DesktopIpcPushSchema,
  type DesktopMachine,
  type DesktopMachinesRequest,
  DesktopWorkReplySchema,
  type DesktopWorkReply,
} from "@kraka/protocol";
import * as v from "valibot";

type Listener = (message: unknown) => void;

const orphanLimit = 16;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface DesktopHub {
  readonly channel: (machine: string) => WorkBridge;
  readonly manage: (request: DesktopMachinesRequest) => Promise<DesktopWorkReply>;
  readonly onList: (listener: (machines: readonly DesktopMachine[]) => void) => () => void;
  readonly onAddition: (addition: string, listener: (step: DesktopAddStep) => void) => () => void;
}

export function desktopHub(work: WorkBridge): DesktopHub {
  const machines = new Map<string, Set<Listener>>();
  const lists = new Set<(machines: readonly DesktopMachine[]) => void>();
  const additions = new Map<string, (step: DesktopAddStep) => void>();
  const orphans = new Map<string, DesktopAddStep[]>();

  work.onPush((raw) => {
    if (!record(raw)) return;
    if (typeof raw["machine"] === "string" && "work" in raw) {
      for (const listener of [...(machines.get(raw["machine"]) ?? [])]) listener(raw["work"]);
      return;
    }
    const parsed = v.safeParse(DesktopIpcPushSchema, raw);
    if (!parsed.success || !("machines" in parsed.output)) return;
    const push = parsed.output.machines;
    if (push.kind === "list") {
      for (const listener of [...lists]) listener(push.machines);
      return;
    }
    const listener = additions.get(push.addition);
    if (listener) {
      listener(push.step);
      return;
    }
    orphans.set(push.addition, [...(orphans.get(push.addition) ?? []), push.step]);
    for (const key of orphans.keys()) {
      if (orphans.size <= orphanLimit) break;
      orphans.delete(key);
    }
  });

  return {
    channel: (machine) => ({
      request: (message, bytes) =>
        bytes === undefined
          ? work.request({ machine, work: message })
          : work.request({ machine, work: message }, bytes),
      onPush: (listener) => {
        const held = machines.get(machine) ?? new Set<Listener>();
        machines.set(machine, held);
        held.add(listener);
        return () => {
          held.delete(listener);
          if (held.size === 0) machines.delete(machine);
        };
      },
    }),
    manage: async (request) => {
      const reply = v.safeParse(DesktopWorkReplySchema, await work.request({ machines: request }));
      return reply.success ? reply.output : { kind: "failed", failure: "interrupted" };
    },
    onList: (listener) => {
      lists.add(listener);
      return () => {
        lists.delete(listener);
      };
    },
    onAddition: (addition, listener) => {
      additions.set(addition, listener);
      const early = orphans.get(addition) ?? [];
      orphans.delete(addition);
      for (const step of early) listener(step);
      return () => {
        if (additions.get(addition) === listener) additions.delete(addition);
      };
    },
  };
}

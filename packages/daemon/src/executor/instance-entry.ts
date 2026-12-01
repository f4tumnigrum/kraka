import type { ExecutorFamily, ExecutorRegistration, FamilyProbe } from "@kraka/environment";
import type { ExecutorInstanceSnapshot } from "@kraka/protocol";

export type InstanceEntry = {
  reg: ExecutorRegistration;
  cwd: string;
  probe: FamilyProbe;
  snapshot: ExecutorInstanceSnapshot;
  traits: ExecutorFamily["traits"];
};

import type { ExecutorFamily, ExecutorRegistration, FamilyProbe } from "@kraka/environment";
import type { ExecutorInstanceSnapshot } from "@kraka/protocol";

/** What one probe of an instance in one working directory found. */
export type InstanceEntry = {
  reg: ExecutorRegistration;
  cwd: string;
  probe: FamilyProbe;
  snapshot: ExecutorInstanceSnapshot;
  /** How the instance's family has its sessions treated. Read these, never the family's name. */
  traits: ExecutorFamily["traits"];
};

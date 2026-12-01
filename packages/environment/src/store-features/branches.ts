import { BranchOperations } from "../git/branch-operations";
import type { WithServices } from "./types";
export const branches = {
  services: { order: 40, create: (store) => ({ branches: new BranchOperations(store) }) },
} satisfies WithServices<{ branches: BranchOperations }>;

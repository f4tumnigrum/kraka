import { BranchOperations } from "../git/branch-operations";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    branches: BranchOperations;
  }
}
export const branches = {
  services: { order: 40, create: (store) => ({ branches: new BranchOperations(store) }) },
} satisfies WithServices<"branches">;

import { WorkspaceMoves, workspaceMoveSchema } from "../worktree/worktree-move";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    workspaceMoves: WorkspaceMoves;
  }
}
// The schema hook runs before the worktree tables are created, so an older claim table is
// rebuilt first and the next hook restores its index.
export const workspaceMoves = {
  schema: { order: 9, run: workspaceMoveSchema },
  services: {
    order: 46,
    create: (store) => ({ workspaceMoves: new WorkspaceMoves(store) }),
  },
} satisfies WithServices<"workspaceMoves">;

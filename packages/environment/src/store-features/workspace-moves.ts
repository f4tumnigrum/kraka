import { WorkspaceMoves, workspaceMoveSchema } from "../worktree/worktree-move";
import type { WithServices } from "../store/store";

declare module "../store/store" {
  interface StoreServices {
    workspaceMoves: WorkspaceMoves;
  }
}
export const workspaceMoves = {
  schema: { order: 9, run: workspaceMoveSchema },
  services: {
    order: 46,
    create: (store) => ({ workspaceMoves: new WorkspaceMoves(store) }),
  },
} satisfies WithServices<"workspaceMoves">;

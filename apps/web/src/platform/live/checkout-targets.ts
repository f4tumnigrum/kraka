import type { WorkspaceTarget } from "@kraka/protocol";
import type { EnvironmentLink } from "./link";

export type ThreadTarget = Extract<WorkspaceTarget, { kind: "thread" }>;

const held = new WeakMap<EnvironmentLink, Map<string, ThreadTarget>>();

export function holdCheckout(
  link: EnvironmentLink,
  worktreeId: string,
  target: ThreadTarget,
): () => void {
  const known = held.get(link) ?? new Map<string, ThreadTarget>();
  held.set(link, known);
  known.set(worktreeId, target);
  return () => {
    if (known.get(worktreeId) === target) {
      known.delete(worktreeId);
    }
  };
}

export function heldCheckout(link: EnvironmentLink, worktreeId: string): ThreadTarget | null {
  return held.get(link)?.get(worktreeId) ?? null;
}

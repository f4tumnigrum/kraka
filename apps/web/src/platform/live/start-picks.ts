import type { ExecutorPick } from "@kraka/interface-core";

const picks = new Map<string, ExecutorPick>();

export function rememberStartPick(threadId: string, pick: ExecutorPick): void {
  picks.set(threadId, pick);
}

export function startPickOf(threadId: string): ExecutorPick | undefined {
  return picks.get(threadId);
}

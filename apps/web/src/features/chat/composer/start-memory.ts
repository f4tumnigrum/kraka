import type { ExecutorPick } from "@kraka/interface-core";

interface Remembered {
  readonly projectId: string | null;
  readonly executor: ExecutorPick | null;
}

let remembered: Remembered = { projectId: null, executor: null };

export function recentStart(): Remembered {
  return remembered;
}

export function rememberStart(next: Remembered): void {
  remembered = next;
}

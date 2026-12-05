import { type ExecutorPick, localMachine } from "@kraka/interface-core";

interface Remembered {
  readonly machine: string;
  readonly projectId: string | null;
  readonly executor: ExecutorPick | null;
}

let remembered: Remembered = { machine: localMachine, projectId: null, executor: null };

export function recentStart(): Remembered {
  return remembered;
}

export function rememberStart(next: Remembered): void {
  remembered = next;
}

import type { EnvironmentStore, Managed } from "@kraka/environment";
import type { CommandId, Round, ThreadId } from "@kraka/protocol";
export interface RecoveryContext {
  store: EnvironmentStore;
  replay: boolean;
  inspections: Map<ThreadId, Round[]>;
  resume(claim: Managed, retry?: boolean): unknown;
  schedule(thread: ThreadId, command: CommandId): void;
  access: Awaited<ReturnType<typeof import("../connection/access").openAccessHost>>;
  executors: import("../executor/executor-instances").ExecutorInstances;
  /** The model of a replay writer. It serves threads that name no executor instance. */
  replayModel: string | null;
}
export interface WriterFeature {
  open?(store: EnvironmentStore): { services: object; close?: () => Promise<void> };
  register?(context: RecoveryContext): void | (() => void);
  draining?(store: EnvironmentStore): Iterable<Promise<unknown>>;
}

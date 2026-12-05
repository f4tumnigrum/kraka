import type { Machine, Platform } from "../../platform/contract";

export type Bound<P> = P & Pick<Machine, "work" | "threads">;

export function bind<P extends object>(platform: P, machine: Machine): Bound<P> {
  return { ...platform, work: machine.work, threads: machine.threads };
}

export type BoundPlatform = Bound<Omit<Platform, "machines">> & Pick<Platform, "machines">;

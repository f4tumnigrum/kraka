export const hostStates = ["ready", "recovering", "failed"] as const;

export type HostState = (typeof hostStates)[number];

export function isHostState(value: unknown): value is HostState {
  return hostStates.some((state) => state === value);
}

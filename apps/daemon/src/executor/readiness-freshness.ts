import { statSync } from "node:fs";

export const FRESHNESS = {
  tickMs: 60_000,
  readyMs: 6 * 60 * 60_000,
  changedGapMs: 60_000,
  readyChangedMs: 15 * 60_000,
  askedGapMs: 10_000,
  backoffMs: [30_000, 60_000, 2 * 60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000],
} as const;

export function fingerprint(paths: readonly string[]) {
  return JSON.stringify(
    paths.map((path) => {
      try {
        const s = statSync(path);
        return [path, s.mtimeMs, s.size, s.ino];
      } catch {
        return [path, null];
      }
    }),
  );
}

export type Freshness = {
  version: string;
  fingerprint: string;
  probedAt: number;
  ready: boolean;
  failures: number;
};

export type ProbeReason = "firstSight" | "changed" | "asked" | "stale" | "retry";

export function probeReason(
  state: Freshness | undefined,
  now: { version: string; fingerprint: string; at: number; asked: boolean },
): ProbeReason | null {
  if (!state || state.version !== now.version) return "firstSight";
  const since = now.at - state.probedAt;
  const gap = state.ready ? FRESHNESS.readyChangedMs : FRESHNESS.changedGapMs;
  if (state.fingerprint !== now.fingerprint && (since >= gap || (now.asked && !state.ready)))
    return "changed";
  if (now.asked && !state.ready && since >= FRESHNESS.askedGapMs) return "asked";
  if (state.ready) return since >= FRESHNESS.readyMs ? "stale" : null;
  const steps = FRESHNESS.backoffMs;
  const wait = steps[Math.min(Math.max(state.failures, 1), steps.length) - 1] ?? steps[0];
  return since >= wait ? "retry" : null;
}

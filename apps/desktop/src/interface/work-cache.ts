import { DESKTOP_WORK_LIMITS, type DesktopWorkPush } from "@kraka/protocol";

export type CacheChange = Extract<DesktopWorkPush, { kind: "cache.delta" }>["changes"][number];

const unsafe = new Set(["__proto__", "constructor", "prototype"]);

function record(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function walk(
  before: unknown,
  after: unknown,
  path: readonly string[],
  changes: CacheChange[],
): void {
  if (Object.is(before, after)) return;
  const deeper =
    path.length < DESKTOP_WORK_LIMITS.pathDepth &&
    record(before) &&
    record(after) &&
    ![...Object.keys(before), ...Object.keys(after)].some((key) => unsafe.has(key));
  if (!deeper) {
    changes.push(
      after === undefined
        ? { op: "unset", path: [...path] }
        : { op: "set", path: [...path], value: after },
    );
    return;
  }
  for (const key of Object.keys(after))
    if (Object.hasOwn(before, key)) walk(before[key], after[key], [...path, key], changes);
    else changes.push({ op: "set", path: [...path, key], value: after[key] });
  for (const key of Object.keys(before))
    if (!Object.hasOwn(after, key)) changes.push({ op: "unset", path: [...path, key] });
}

export function cacheChanges(before: object, after: object): CacheChange[] {
  const changes: CacheChange[] = [];
  if (!record(before) || !record(after)) return changes;
  for (const key of Object.keys(after)) {
    if (unsafe.has(key)) continue;
    if (Object.hasOwn(before, key)) walk(before[key], after[key], [key], changes);
    else changes.push({ op: "set", path: [key], value: after[key] });
  }
  for (const key of Object.keys(before))
    if (!unsafe.has(key) && !Object.hasOwn(after, key)) changes.push({ op: "unset", path: [key] });
  return changes;
}

export function persistDelay(now: number, since: number, quietMs: number, maxMs: number): number {
  return Math.max(0, Math.min(quietMs, since + maxMs - now));
}

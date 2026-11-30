import { SCHEDULE_LIMITS, type ScheduleRule, type ScheduleRuleInput } from "@kraka/protocol";

export type StoredRule = Exclude<ScheduleRule, { kind: "unavailable" }>;
type Calendar = Extract<StoredRule, { kind: "calendar" }>;
const dayMs = 86_400_000;
const formats = new Map<string, Intl.DateTimeFormat>();

/** Local wall time minus UTC at this instant, or null when the zone name does not resolve. */
export function zoneOffsetMs(zone: string, utcMs: number): number | null {
  let format = formats.get(zone);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
      });
    } catch {
      return null;
    }
    formats.set(zone, format);
  }
  const part: Record<string, number> = {};
  for (const { type, value } of format.formatToParts(utcMs)) part[type] = Number(value);
  const { year, month, day, hour, minute, second } = part;
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined ||
    second === undefined
  )
    return null;
  const local = Date.UTC(year, month - 1, day, hour, minute, second);
  return local - Math.floor(utcMs / 1000) * 1000;
}

/**
 * The UTC instants at which the zone shows this local date and time, earliest first.
 * A skipped hour has none and a repeated hour has two.
 */
export function localInstants(zone: string, localMs: number): number[] {
  const found = new Set<number>();
  for (const probe of [localMs - dayMs, localMs, localMs + dayMs]) {
    const offset = zoneOffsetMs(zone, probe);
    if (offset === null) return [];
    const instant = localMs - offset;
    if (zoneOffsetMs(zone, instant) === offset) found.add(instant);
  }
  return [...found].sort((a, b) => a - b);
}

/** The first local slot strictly after the base instant. Null when the zone no longer resolves. */
export function nextCalendarSlot(rule: Calendar, afterUtcMs: number): number | null {
  const offset = zoneOffsetMs(rule.zone, afterUtcMs);
  if (offset === null) return null;
  const local = new Date(afterUtcMs + offset);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  // One week covers every weekday choice. Two more days cover a slot lost to a skipped hour.
  for (let day = -1; day <= 9; day++) {
    const date = midnight + day * dayMs;
    if (rule.weekdays && !rule.weekdays.includes(new Date(date).getUTCDay())) continue;
    const [earliest] = localInstants(
      rule.zone,
      date + rule.hour * 3_600_000 + rule.minute * 60_000,
    );
    if (earliest !== undefined && earliest > afterUtcMs) return earliest;
  }
  return null;
}

export type RuleRefusal = "intervalTooShort" | "instantNotFuture" | "zoneUnresolved";
/** Freezes the host zone into a local rule and converts a one-time instant to UTC. */
export function resolveRule(
  input: ScheduleRuleInput,
  wallNow: number,
  hostZone: string,
): { kind: "ok"; rule: StoredRule } | { kind: "refused"; reason: RuleRefusal } {
  switch (input.kind) {
    case "interval":
      return input.everyMs < SCHEDULE_LIMITS.minimumIntervalMs
        ? { kind: "refused", reason: "intervalTooShort" }
        : { kind: "ok", rule: input };
    case "calendar":
      return zoneOffsetMs(hostZone, wallNow) === null
        ? { kind: "refused", reason: "zoneUnresolved" }
        : {
            kind: "ok",
            rule: {
              kind: "calendar",
              zone: hostZone,
              hour: input.hour,
              minute: input.minute,
              ...(input.weekdays
                ? { weekdays: [...new Set(input.weekdays)].sort((a, b) => a - b) }
                : {}),
            },
          };
    case "once": {
      const at = Date.parse(input.at);
      return Number.isSafeInteger(at) && at > wallNow
        ? { kind: "ok", rule: { kind: "once", at } }
        : { kind: "refused", reason: "instantNotFuture" };
    }
  }
}

/** The first slot of a rule enabled at this instant. A one-time instant already passed has none. */
export function firstDue(rule: StoredRule, enabledAt: number): number | null {
  switch (rule.kind) {
    case "interval":
      return enabledAt + rule.everyMs;
    case "calendar":
      return nextCalendarSlot(rule, enabledAt);
    case "once":
      return rule.at > enabledAt ? rule.at : null;
  }
}

/** The slot after one was dispatched, merged or missed at this instant. A one-time rule books nothing more. */
export function dueAfter(rule: StoredRule, settledAt: number): number | null {
  return rule.kind === "once" ? null : firstDue(rule, settledAt);
}

/** Only a fixed local time has a grace period. An interval or a one-time slot runs however late it is. */
export function lateness(rule: StoredRule, dueAt: number, wallNow: number) {
  const lateByMs = wallNow - dueAt;
  return rule.kind === "calendar" && lateByMs > SCHEDULE_LIMITS.lateGraceMs
    ? ({ kind: "missed", lateByMs } as const)
    : ({ kind: "dispatch" } as const);
}

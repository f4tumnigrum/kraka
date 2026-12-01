export const notifyModes = ["off", "banner", "sound", "both"] as const;
export const clocks = ["auto", "h12", "h24"] as const;

export type NotifyMode = (typeof notifyModes)[number];
export type Clock = (typeof clocks)[number];

export interface Behavior {
  readonly notify: NotifyMode;
  readonly keepAwake: boolean;
  readonly clock: Clock;
}

export const defaultBehavior: Behavior = { notify: "off", keepAwake: true, clock: "auto" };

function choice<T extends string>(options: readonly T[], value: unknown, fallback: T): T {
  return options.find((option) => option === value) ?? fallback;
}

export function parseBehavior(value: unknown): Behavior {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return defaultBehavior;
  }
  const raw = value as Record<string, unknown>;
  return {
    notify: choice(notifyModes, raw["notify"], defaultBehavior.notify),
    keepAwake: typeof raw["keepAwake"] === "boolean" ? raw["keepAwake"] : defaultBehavior.keepAwake,
    clock: choice(clocks, raw["clock"], defaultBehavior.clock),
  };
}

export function sameBehavior(left: Behavior, right: Behavior): boolean {
  return (
    left.notify === right.notify && left.keepAwake === right.keepAwake && left.clock === right.clock
  );
}

export function shows(mode: NotifyMode): boolean {
  return mode === "banner" || mode === "both";
}

export function sounds(mode: NotifyMode): boolean {
  return mode === "sound" || mode === "both";
}

export function hourCycle(clock: Clock): Pick<Intl.DateTimeFormatOptions, "hour12"> {
  switch (clock) {
    case "auto":
      return {};
    case "h12":
      return { hour12: true };
    case "h24":
      return { hour12: false };
  }
}

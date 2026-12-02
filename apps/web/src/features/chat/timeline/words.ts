import { type Language, type Text, languageTags } from "@kraka/interface-core";

export function durationLabel(text: Text, ms: number): string {
  if (ms < 1000) {
    return text.timeline.milliseconds(Math.max(0, Math.round(ms)));
  }
  const seconds = Math.round(ms / 1000);
  return seconds < 60
    ? text.timeline.seconds(ms < 10_000 ? Math.round(ms / 100) / 10 : seconds)
    : text.timeline.minutesSeconds(Math.floor(seconds / 60), seconds % 60);
}

export function spanLabel(text: Text, ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 60
    ? text.timeline.seconds(seconds)
    : text.timeline.minutesSeconds(Math.floor(seconds / 60), seconds % 60);
}

export function bytesLabel(language: Language, bytes: number): string {
  const units = ["B", "KiB", "MiB", "GiB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const shown = new Intl.NumberFormat(languageTags[language], {
    maximumFractionDigits: unit === 0 || value >= 100 ? 0 : 1,
  }).format(value);
  return `${shown} ${units[unit] ?? "B"}`;
}

export function countLabel(language: Language, value: number): string {
  return new Intl.NumberFormat(languageTags[language], {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

export function clockLabel(language: Language, at: number, now: number = Date.now()): string {
  const day = 86_400_000;
  const same = new Date(at).toDateString() === new Date(now).toDateString();
  return new Intl.DateTimeFormat(
    languageTags[language],
    same
      ? { hour: "numeric", minute: "2-digit" }
      : now - at < 300 * day
        ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }
        : { year: "numeric", month: "short", day: "numeric" },
  ).format(at);
}

export function fullTime(language: Language, at: number): string {
  return new Intl.DateTimeFormat(languageTags[language], {
    dateStyle: "full",
    timeStyle: "medium",
  }).format(at);
}

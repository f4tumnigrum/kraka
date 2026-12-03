import { type Language, languageTags } from "@kraka/interface-core";

const day = 86_400_000;

export function resetLabel(language: Language, at: number, now: number): string {
  const tag = languageTags[language];
  const clock = new Intl.DateTimeFormat(tag, { hour: "numeric", minute: "2-digit" }).format(at);
  if (new Date(at).toDateString() === new Date(now).toDateString()) {
    return clock;
  }
  return at - now < 6 * day
    ? `${new Intl.DateTimeFormat(tag, { weekday: "short" }).format(at)} ${clock}`
    : new Intl.DateTimeFormat(tag, { month: "short", day: "numeric" }).format(at);
}

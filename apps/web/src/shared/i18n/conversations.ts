import {
  type Barrier,
  type Language,
  type ListThread,
  Refusal,
  type Text,
  elapsed,
  format,
  languageTags,
  sayIn,
  sentence,
} from "@kraka/interface-core";

export function timeLabel(text: Text, language: Language, now: number, then: number): string {
  const passed = elapsed(now, then);
  switch (passed.unit) {
    case "now":
      return text.time.now;
    case "minutes":
      return text.time.minutes(passed.value);
    case "hours":
      return text.time.hours(passed.value);
    case "days":
      return text.time.days(passed.value);
    case "date":
      return new Intl.DateTimeFormat(
        languageTags[language],
        new Date(now).getFullYear() === new Date(then).getFullYear()
          ? { month: "short", day: "numeric" }
          : { year: "numeric", month: "short", day: "numeric" },
      ).format(then);
  }
}

export function sentences(language: Language, parts: readonly string[]): string {
  return parts.join(language === "zh" ? "" : " ");
}

export function phrases(language: Language, parts: readonly string[]): string {
  const say = sayIn(language);
  const [first = "", ...rest] = parts;
  return rest.reduce((joined, next) => say("say.list.phrase_pair", { first: joined, next }), first);
}

export function titleOf(text: Text, thread: Pick<ListThread, "title">): string {
  return thread.title === "" ? text.list.untitled : thread.title;
}

export function explain(text: Text, language: Language, error: unknown): string {
  if (error instanceof Refusal) {
    const known = sentence(language, error.key);
    return known === null ? text.list.unexplained(error.key) : format(known, error.args, language);
  }
  return text.list.unexplained(error instanceof Error ? error.name : "Error");
}

export function barrierText(text: Text, barrier: Barrier | null): string | null {
  return barrier === null
    ? null
    : barrier === "offline"
      ? text.list.reasons.offline
      : text.threads.reasons.permission;
}

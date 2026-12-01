import type { Clock } from "../behavior";
import { languages, type Language } from "../language";
import { textOf, type Say, type Text } from "./catalog";
import { format, type Value } from "./format";
import { table, type MessageArgs, type MessageKey } from "./table";

export type { Say, Text } from "./catalog";
export type { MessageKey } from "./table";
export { format } from "./format";

export function sayIn(language: Language, clock: Clock = "auto"): Say {
  return (key, ...[args]) => format(table[language][key], args ?? {}, language, clock);
}

export function sentence(language: Language, key: string): string | null {
  const found = (table[language] as Readonly<Record<string, string>>)[key];
  return found ?? null;
}

function build(): Readonly<Record<Language, Text>> {
  const built = {} as Record<Language, Text>;
  for (const language of languages) {
    built[language] = textOf(sayIn(language));
  }
  return built;
}

export const texts: Readonly<Record<Language, Text>> = build();

const timed = new Map<string, Text>();

export function textsFor(language: Language, clock: Clock): Text {
  if (clock === "auto") {
    return texts[language];
  }
  const key = `${language}:${clock}`;
  const found = timed.get(key) ?? textOf(sayIn(language, clock));
  timed.set(key, found);
  return found;
}

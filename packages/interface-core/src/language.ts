import { table } from "./text/table";

export const languages = ["en", "zh"] as const;
export const languageChoices = ["system", ...languages] as const;

export type Language = (typeof languages)[number];
export type LanguageChoice = (typeof languageChoices)[number];

export const languageNames: Readonly<Record<Language, string>> = {
  en: table.en["say.lang.name"],
  zh: table.zh["say.lang.name"],
};
export const languageTags: Readonly<Record<Language, string>> = { en: "en", zh: "zh-Hans" };

export interface LanguageState {
  readonly choice: LanguageChoice;
  readonly system: Language;
  readonly language: Language;
}

export function systemLanguage(preferred: readonly string[]): Language {
  const [first = ""] = preferred;
  return first.trim().toLowerCase().startsWith("zh") ? "zh" : "en";
}

export function languageState(choice: LanguageChoice, preferred: readonly string[]): LanguageState {
  const system = systemLanguage(preferred);
  return { choice, system, language: choice === "system" ? system : choice };
}

export function sameLanguage(first: LanguageState, second: LanguageState): boolean {
  return (
    first.choice === second.choice &&
    first.system === second.system &&
    first.language === second.language
  );
}

export function isLanguageChoice(value: unknown): value is LanguageChoice {
  return languageChoices.some((choice) => choice === value);
}

export function parseLanguageChoice(value: unknown): LanguageChoice {
  return isLanguageChoice(value) ? value : "system";
}

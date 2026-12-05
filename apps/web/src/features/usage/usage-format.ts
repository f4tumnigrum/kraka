import { type Language, languageTags } from "@kraka/interface-core";

export function tokensLabel(language: Language, value: number): string {
  return new Intl.NumberFormat(languageTags[language], {
    notation: "compact",
    maximumSignificantDigits: 3,
  }).format(value);
}

export function moneyLabel(language: Language, value: number): string {
  return new Intl.NumberFormat(languageTags[language], {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function shareLabel(language: Language, share: number): string {
  if (share > 0 && share < 0.001) {
    return "<0.1%";
  }
  return new Intl.NumberFormat(languageTags[language], {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(share);
}

export function momentLabel(language: Language, start: number, grain: "hour" | "day"): string {
  const tag = languageTags[language];
  const weekday = new Intl.DateTimeFormat(tag, { weekday: "short" }).format(start);
  const rest = new Intl.DateTimeFormat(
    tag,
    grain === "hour" ? { hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" },
  ).format(start);
  return grain === "hour" ? `${weekday} ${rest}` : `${rest} ${weekday}`;
}

export function axisLabel(language: Language, start: number, grain: "hour" | "day"): string {
  return new Intl.DateTimeFormat(
    languageTags[language],
    grain === "hour"
      ? { hour: "2-digit", minute: "2-digit" }
      : { month: "numeric", day: "numeric" },
  ).format(start);
}

export interface FigurePart {
  readonly text: string;
  readonly minor: boolean;
}

export function figureParts(
  language: Language,
  kind: "money" | "tokens",
  value: number,
): readonly FigurePart[] {
  const parts =
    kind === "money"
      ? new Intl.NumberFormat(languageTags[language], {
          style: "currency",
          currency: "USD",
          currencyDisplay: "narrowSymbol",
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).formatToParts(value)
      : new Intl.NumberFormat(languageTags[language], {
          notation: "compact",
          maximumSignificantDigits: 3,
        }).formatToParts(value);
  const minor = kind === "money" ? ["currency", "decimal", "fraction"] : ["compact", "literal"];
  return parts.map((part) => ({ text: part.value, minor: minor.includes(part.type) }));
}

export function axisValue(
  language: Language,
  kind: "money" | "tokens",
  value: number,
  decimals: number,
): string {
  return kind === "tokens"
    ? tokensLabel(language, value)
    : new Intl.NumberFormat(languageTags[language], {
        style: "currency",
        currency: "USD",
        currencyDisplay: "narrowSymbol",
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(value);
}

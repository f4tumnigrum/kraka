import { hourCycle, type Clock } from "../behavior";
import { languageTags, type Language } from "../language";

export type Value = string | number;

const timeStyles: Readonly<Record<Language, Intl.DateTimeFormatOptions>> = {
  en: { dateStyle: "medium", timeStyle: "short" },
  zh: { dateStyle: "short", timeStyle: "short" },
};

function closing(text: string, from: number): number {
  let depth = 0;
  for (let at = from; at < text.length; at += 1) {
    if (text[at] === "{") {
      depth += 1;
    } else if (text[at] === "}") {
      depth -= 1;
      if (depth === 0) {
        return at;
      }
    }
  }
  return -1;
}

function branches(text: string): Map<string, string> {
  const found = new Map<string, string>();
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf("{", at);
    const end = open === -1 ? -1 : closing(text, open);
    if (end === -1) {
      break;
    }
    found.set(text.slice(at, open).trim(), text.slice(open + 1, end));
    at = end + 1;
  }
  return found;
}

function amountOf(value: Value | undefined): number | null {
  const amount =
    typeof value === "number"
      ? value
      : value === undefined || value.trim() === ""
        ? Number.NaN
        : Number(value);
  return Number.isFinite(amount) ? amount : null;
}

function plural(body: string, value: Value | undefined, language: Language): string {
  const options = branches(body);
  const amount = amountOf(value);
  const tag = languageTags[language];
  const category = amount === null ? "other" : new Intl.PluralRules(tag).select(amount);
  const branch = options.get(category) ?? options.get("other") ?? "";
  return branch.replaceAll("#", amount === null ? "" : new Intl.NumberFormat(tag).format(amount));
}

function insert(
  inner: string,
  args: Readonly<Record<string, Value>>,
  language: Language,
  clock: Clock,
): string {
  const [name = "", kind = "", ...rest] = inner.split(",");
  const value = args[name.trim()];
  switch (kind.trim()) {
    case "plural":
      return plural(rest.join(","), value, language);
    case "number": {
      const amount = amountOf(value);
      return amount === null ? "" : new Intl.NumberFormat(languageTags[language]).format(amount);
    }
    case "time": {
      const amount = amountOf(value);
      return amount === null
        ? ""
        : new Intl.DateTimeFormat(languageTags[language], {
            ...timeStyles[language],
            ...hourCycle(clock),
          }).format(amount);
    }
    default:
      return value === undefined ? "" : String(value);
  }
}

export function format(
  template: string,
  args: Readonly<Record<string, Value>>,
  language: Language,
  clock: Clock = "auto",
): string {
  let out = "";
  let at = 0;
  while (at < template.length) {
    const next = template.slice(at).search(/[{}]/);
    if (next === -1) {
      break;
    }
    out += template.slice(at, at + next);
    at += next;
    if (template.startsWith("{{", at) || template.startsWith("}}", at)) {
      out += template.charAt(at);
      at += 2;
    } else if (template[at] === "}") {
      out += "}";
      at += 1;
    } else {
      const end = closing(template, at);
      if (end === -1) {
        break;
      }
      out += insert(template.slice(at + 1, end), args, language, clock);
      at = end + 1;
    }
  }
  return out + template.slice(at);
}

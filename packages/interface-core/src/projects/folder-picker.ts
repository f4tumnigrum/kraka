import type { FolderAction } from "./folder-verdict";
import {
  type Separator,
  absolutePath,
  lastSegmentOf,
  parentOf,
  typedPath,
  withSeparator,
} from "./host-path";
import type { PickerSplit } from "./palette-input";
import type { FolderPurpose } from "./palette-stack";
import type { FolderEntry, FolderListing, HostPlace, HostPlaces } from "./project-types";

export type PickerTyping = "filter" | "path";

export interface PickerQuery {
  readonly typing: PickerTyping;
  readonly directory: string;
  readonly partial: string;
}

export interface PickerAim {
  readonly pick: FolderEntry | null;
  readonly partial: string;
}

export type PickerTarget = "row" | "typed" | "here";

export type PickerBackspace =
  | { readonly kind: "up" }
  | { readonly kind: "retype"; readonly input: string }
  | null;

export type PrimaryLabel =
  | { readonly kind: "add" | "open" | "use" | "clone"; readonly name: string }
  | { readonly kind: "createAdd" | "createClone" };

const placeOrder = { home: 0, projectParent: 1, project: 2, root: 3 } as const;

export function pickerPlaces(places: HostPlaces): readonly HostPlace[] {
  const seen = new Set<string>();
  return places.places
    .filter((place) => place.kind !== "project")
    .sort((first, second) => placeOrder[first.kind] - placeOrder[second.kind])
    .filter((place) => {
      if (seen.has(place.path)) return false;
      seen.add(place.path);
      return true;
    });
}

function rooted(text: string): boolean {
  return text.startsWith("~") || absolutePath(text) || /^[A-Za-z]:/.test(text);
}

export function pickerTyping(text: string): PickerTyping {
  if (text === "") return "filter";
  return rooted(text) || /[\\/]/.test(text) ? "path" : "filter";
}

export function locationShown(input: string): boolean {
  return !rooted(input);
}

export function pickerBackspace(input: string, canGoUp: boolean): PickerBackspace {
  if (!canGoUp) return null;
  if (input === "") return { kind: "up" };
  if (pickerTyping(input) === "filter" || !/[\\/]$/.test(input)) return null;
  const kept = input.replace(/[\\/]+$/, "");
  const cut = Math.max(kept.lastIndexOf("/"), kept.lastIndexOf("\\"));
  if (cut < 0) return null;
  return { kind: "retype", input: kept.slice(0, cut + 1) };
}

export function rememberedAfter(
  location: string | null,
  target: string,
  separator: Separator,
): readonly string[] {
  const parent = parentOf(target, separator);
  const browsed = location === null || location === target || location === parent ? [] : [location];
  return parent === null ? browsed : [...browsed, parent];
}

export function pastedJump(previous: string, next: string): string | null {
  if (next.length < 2 || !rooted(next) || previous.startsWith(next)) return null;
  const appended = next.startsWith(previous) && next.length - previous.length < 2;
  return appended || !/[\\/]/.test(next) ? null : next;
}

export function resolveLocation(
  location: string | undefined,
  recent: readonly string[],
  home: string,
  separator: Separator,
): string {
  const fallback = typedPath(withSeparator(recent[0] ?? home, separator), home, separator);
  const start = fallback?.directory ?? home;
  if (location === undefined) return start;
  return typedPath(withSeparator(location, separator), home, separator)?.directory ?? start;
}

export function pickerQuery(
  location: string,
  input: string,
  home: string,
  separator: Separator,
): PickerQuery | null {
  const typing = pickerTyping(input);
  if (typing === "filter") return { typing, directory: location, partial: input };
  const full = rooted(input) ? input : withSeparator(location, separator) + input;
  const typed = typedPath(full, home, separator);
  return typed === null ? null : { typing, ...typed };
}

export function rebaseMissing(
  listing: FolderListing,
  input: string,
  separator: Separator,
): PickerSplit | null {
  if (listing.kind !== "missing" || listing.nearest === null) return null;
  const rest = [...listing.remainder, ...(input === "" ? [] : [input])].join(separator);
  if (rest === "") return { location: listing.nearest, input: "" };
  return {
    location: listing.nearest,
    input: pickerTyping(rest) === "path" ? rest : `.${separator}${rest}`,
  };
}

export function pickerAim(
  purpose: FolderPurpose,
  query: PickerQuery,
  highlighted: FolderEntry | null,
  cloneName: string | null,
): PickerAim {
  if (highlighted !== null) return { pick: highlighted, partial: "" };
  if (query.typing === "path") return { pick: null, partial: query.partial };
  return { pick: null, partial: purpose === "destination" ? (cloneName ?? "") : "" };
}

export function pickerTarget(query: PickerQuery, highlighted: FolderEntry | null): PickerTarget {
  if (highlighted !== null) return "row";
  return query.typing === "path" ? "typed" : "here";
}

export function primaryLabel(
  purpose: FolderPurpose,
  action: FolderAction | null,
  fallback: string,
  separator: Separator,
): PrimaryLabel {
  if (action === null) {
    const name = lastSegmentOf(fallback, separator);
    return purpose === "add"
      ? { kind: "add", name }
      : purpose === "destination"
        ? { kind: "clone", name }
        : { kind: "use", name };
  }
  switch (action.kind) {
    case "createAdd":
    case "createClone":
      return { kind: action.kind };
    case "add":
    case "open":
    case "use":
    case "clone":
      return { kind: action.kind, name: lastSegmentOf(action.path, separator) };
  }
}

export interface Matchable {
  readonly name: string;
  readonly hidden: boolean;
}

export type Completion =
  | { readonly kind: "none" }
  | { readonly kind: "enter"; readonly name: string }
  | { readonly kind: "extend"; readonly text: string };

function folded(text: string): string {
  return text.normalize("NFC").toLocaleLowerCase();
}

function boundaries(name: string): number[] {
  const starts = [0];
  for (let at = 1; at < name.length; at++) {
    const before = name[at - 1] ?? "";
    const here = name[at] ?? "";
    if (/[\s._-]/.test(before) && !/[\s._-]/.test(here)) starts.push(at);
    else if (/\p{Ll}/u.test(before) && /\p{Lu}/u.test(here)) starts.push(at);
  }
  return starts;
}

export function matchTier(name: string, partial: string): number | null {
  if (partial === "") return 3;
  const plain = name.normalize("NFC");
  const wanted = partial.normalize("NFC");
  const lower = folded(plain);
  const needle = folded(wanted);
  if (plain === wanted) return 0;
  if (lower === needle) return 0;
  if (lower.startsWith(needle)) return 1;
  if (boundaries(plain).some((at) => lower.startsWith(needle, at))) return 2;
  if (lower.includes(needle)) return 3;
  return null;
}

export function visibleFolders<T extends Matchable>(entries: readonly T[], partial: string) {
  const showHidden = partial.startsWith(".");
  return entries.filter((entry) => showHidden || !entry.hidden);
}

export function rankFolders<T extends Matchable>(entries: readonly T[], partial: string): T[] {
  const scored = visibleFolders(entries, partial).flatMap((entry) => {
    const tier = matchTier(entry.name, partial);
    return tier === null ? [] : [{ entry, tier }];
  });
  return scored
    .sort((first, second) => {
      if (first.tier !== second.tier) return first.tier - second.tier;
      const a = folded(first.entry.name);
      const b = folded(second.entry.name);
      if (a !== b) return a < b ? -1 : 1;
      return first.entry.name < second.entry.name
        ? -1
        : first.entry.name > second.entry.name
          ? 1
          : 0;
    })
    .map((held) => held.entry);
}

function commonStart(names: readonly string[]): string {
  const [first = "", ...rest] = names;
  let length = first.length;
  for (const name of rest) {
    let at = 0;
    while (at < length && at < name.length && folded(name[at] ?? "") === folded(first[at] ?? ""))
      at++;
    length = at;
  }
  return first.slice(0, length);
}

export function completeFolder<T extends Matchable>(
  entries: readonly T[],
  partial: string,
): Completion {
  const wanted = folded(partial);
  const candidates = visibleFolders(entries, partial)
    .map((entry) => entry.name.normalize("NFC"))
    .filter((name) => folded(name).startsWith(wanted));
  const [only] = candidates;
  if (only === undefined) return { kind: "none" };
  if (candidates.length === 1) return { kind: "enter", name: only };
  const shared = commonStart(candidates);
  return shared.length > partial.length ? { kind: "extend", text: shared } : { kind: "none" };
}

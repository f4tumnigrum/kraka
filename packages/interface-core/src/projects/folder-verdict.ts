import { type Separator, childOf } from "./host-path";
import type { FolderPurpose } from "./palette-stack";
import { nameProblem } from "./project-name";
import type { FolderEntry, FolderListing, FolderProblem } from "./project-types";

export type FolderAction =
  | { readonly kind: "add"; readonly path: string }
  | { readonly kind: "createAdd"; readonly path: string }
  | { readonly kind: "open"; readonly path: string; readonly projectId: string }
  | { readonly kind: "clone"; readonly path: string }
  | { readonly kind: "createClone"; readonly path: string }
  | { readonly kind: "use"; readonly path: string };

export type FolderBlock = FolderProblem | "missing" | "taken";

export interface FolderTarget {
  readonly path: string;
  readonly exists: boolean;
  readonly projectId: string | null;
  readonly base: string | null;
  readonly creates: readonly string[];
  readonly creatable: boolean;
}

export interface FolderVerdict {
  readonly target: FolderTarget | null;
  readonly action: FolderAction | null;
  readonly problem: FolderBlock | null;
}

function same(first: string, second: string, separator: Separator): boolean {
  const a = first.normalize("NFC");
  const b = second.normalize("NFC");
  return separator === "\\" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

export function exactEntry(
  entries: readonly FolderEntry[],
  partial: string,
  separator: Separator,
): FolderEntry | null {
  if (partial === "") return null;
  return entries.find((entry) => same(entry.name, partial, separator)) ?? null;
}

export function folderTarget(
  listing: FolderListing,
  partial: string,
  pick: FolderEntry | null,
  separator: Separator,
): FolderTarget | null {
  if (listing.kind === "refused") return null;
  if (listing.kind === "listed") {
    const entry = pick ?? exactEntry(listing.entries, partial, separator);
    if (entry !== null)
      return {
        path: childOf(listing.path, entry.name, separator),
        exists: true,
        projectId: entry.projectId,
        base: null,
        creates: [],
        creatable: false,
      };
    if (partial === "")
      return {
        path: listing.path,
        exists: true,
        projectId: listing.projectId,
        base: null,
        creates: [],
        creatable: false,
      };
    return {
      path: childOf(listing.path, partial, separator),
      exists: false,
      projectId: null,
      base: listing.path,
      creates: [partial],
      creatable: nameProblem(partial) === null,
    };
  }
  const creates = partial === "" ? listing.remainder : [...listing.remainder, partial];
  return {
    path: partial === "" ? listing.path : childOf(listing.path, partial, separator),
    exists: false,
    projectId: null,
    base: listing.nearest,
    creates,
    creatable: listing.creatable && creates.every((name) => nameProblem(name) === null),
  };
}

export function folderVerdict(
  purpose: FolderPurpose,
  listing: FolderListing | null,
  partial: string,
  pick: FolderEntry | null,
  separator: Separator,
): FolderVerdict {
  if (listing === null) return { target: null, action: null, problem: null };
  if (listing.kind === "refused") return { target: null, action: null, problem: listing.problem };
  const target = folderTarget(listing, partial, pick, separator);
  if (target === null) return { target: null, action: null, problem: "invalid" };
  const { path } = target;
  if (!target.exists) {
    if (!target.creatable || purpose === "location")
      return {
        target,
        action: null,
        problem: target.creates.some((name) => nameProblem(name) !== null) ? "invalid" : "missing",
      };
    return {
      target,
      action: purpose === "add" ? { kind: "createAdd", path } : { kind: "createClone", path },
      problem: null,
    };
  }
  switch (purpose) {
    case "add":
      return {
        target,
        action:
          target.projectId === null
            ? { kind: "add", path }
            : { kind: "open", path, projectId: target.projectId },
        problem: null,
      };
    case "destination":
      return target.projectId === null
        ? { target, action: { kind: "clone", path }, problem: null }
        : { target, action: null, problem: "taken" };
    case "location":
      return { target, action: { kind: "use", path }, problem: null };
  }
}

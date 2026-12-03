import { type Separator, childOf, normalPath } from "./host-path";
import type { HostPlaces } from "./project-types";

export type NameProblem = "empty" | "reserved" | "edges" | "characters" | "long";

export const maxFolderName = 255;

export const maxDisplayName = 120;

export function nameProblem(name: string): NameProblem | null {
  if (name === "") return "empty";
  if (name === "." || name === "..") return "reserved";
  if (name !== name.trim() || name.endsWith(".")) return "edges";
  if (!/^[^\\/\p{Cc}:*?"<>|]+$/u.test(name)) return "characters";
  if (new TextEncoder().encode(name).length > maxFolderName) return "long";
  return null;
}

export function displayNameProblem(name: string): "edges" | "characters" | "long" | null {
  if (name === "") return null;
  if (name !== name.trim()) return "edges";
  if (/\p{Cc}/u.test(name)) return "characters";
  if (name.length > maxDisplayName) return "long";
  return null;
}

export function defaultParent(recent: readonly string[], places: HostPlaces | null): string | null {
  const [last] = recent;
  if (last !== undefined) return last;
  if (places === null) return null;
  const parent = places.places.find((place) => place.kind === "projectParent");
  return parent?.path ?? places.home;
}

export function cloneDestination(parent: string, name: string, separator: Separator): string {
  return childOf(normalPath(parent, separator) ?? parent, name, separator);
}

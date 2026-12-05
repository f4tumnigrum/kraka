import type { AdapterFamily, WorkProject } from "../work/work";
import { type Separator, lastSegmentOf, normalPath, parentOf, tildePath } from "./host-path";

export interface RecentFolder {
  readonly path: string;
  readonly usedAt: number;
  readonly families: readonly AdapterFamily[];
  readonly projectId: string | null;
  readonly exists: boolean;
}

export interface RecentFolders {
  readonly home: string;
  readonly separator: Separator;
  readonly folders: readonly RecentFolder[];
}

export const noRecentFolders: RecentFolders = { home: "/", separator: "/", folders: [] };

export interface FolderSuggestion {
  readonly path: string;
  readonly name: string;
  readonly place: string;
  readonly usedAt: number;
}

function keyOf(path: string, separator: Separator): string {
  const normal = normalPath(path, separator) ?? path;
  return separator === "\\" ? normal.toLowerCase() : normal;
}

export function folderSuggestions(
  recent: RecentFolders,
  projects: readonly WorkProject[],
  limit = Number.POSITIVE_INFINITY,
): readonly FolderSuggestion[] {
  const { home, separator } = recent;
  const taken = new Set(
    projects.flatMap((project) =>
      project.root === null || project.scratch ? [] : [keyOf(project.root, separator)],
    ),
  );
  const ids = new Set(projects.map((project) => project.id));
  const seen = new Set<string>();
  const found: FolderSuggestion[] = [];
  const ordered = [...recent.folders].sort((first, second) => second.usedAt - first.usedAt);
  for (const folder of ordered) {
    const key = keyOf(folder.path, separator);
    if (
      !folder.exists ||
      (folder.projectId !== null && ids.has(folder.projectId)) ||
      taken.has(key) ||
      seen.has(key)
    )
      continue;
    seen.add(key);
    const parent = parentOf(folder.path, separator);
    found.push({
      path: normalPath(folder.path, separator) ?? folder.path,
      name: lastSegmentOf(folder.path, separator),
      place: parent === null ? folder.path : tildePath(parent, home, separator),
      usedAt: folder.usedAt,
    });
    if (found.length >= limit) break;
  }
  return found;
}

export function suggestionMatches(suggestion: FolderSuggestion, filter: string): boolean {
  const needle = filter.trim().toLocaleLowerCase();
  return (
    needle === "" ||
    suggestion.name.toLocaleLowerCase().includes(needle) ||
    suggestion.place.toLocaleLowerCase().includes(needle)
  );
}

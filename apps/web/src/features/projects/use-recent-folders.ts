import {
  type FolderSuggestion,
  type RecentFolders,
  type WorkProject,
  folderSuggestions,
} from "@kraka/interface-core";
import { useEffect, useMemo, useState } from "react";
import type { ProjectsClient } from "../../platform/contract";

const freshMs = 30_000;
type Source = Pick<ProjectsClient, "recentFolders">;

const cached = new WeakMap<Source, { readonly at: number; readonly found: RecentFolders }>();

export function useRecentFolders(
  projects: Source,
  listed: readonly WorkProject[],
  wanted: boolean,
): readonly FolderSuggestion[] {
  const [found, setFound] = useState<RecentFolders | null>(cached.get(projects)?.found ?? null);
  useEffect(() => {
    if (!wanted) return;
    const held = cached.get(projects);
    if (held !== undefined && Date.now() - held.at < freshMs) {
      setFound(held.found);
      return;
    }
    let live = true;
    projects.recentFolders().then(
      (next) => {
        cached.set(projects, { at: Date.now(), found: next });
        if (live) setFound(next);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [projects, wanted]);
  return useMemo(() => (found === null ? [] : folderSuggestions(found, listed)), [found, listed]);
}

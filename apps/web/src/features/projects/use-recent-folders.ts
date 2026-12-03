import {
  type FolderSuggestion,
  type RecentFolders,
  type WorkProject,
  folderSuggestions,
} from "@kraka/interface-core";
import { useEffect, useMemo, useState } from "react";
import type { ProjectsClient } from "../../platform/contract";

const freshMs = 30_000;
let held: { readonly at: number; readonly found: RecentFolders } | null = null;

export function useRecentFolders(
  projects: Pick<ProjectsClient, "recentFolders">,
  listed: readonly WorkProject[],
  wanted: boolean,
): readonly FolderSuggestion[] {
  const [found, setFound] = useState<RecentFolders | null>(held?.found ?? null);
  useEffect(() => {
    if (!wanted) return;
    if (held !== null && Date.now() - held.at < freshMs) {
      setFound(held.found);
      return;
    }
    let live = true;
    projects.recentFolders().then(
      (next) => {
        held = { at: Date.now(), found: next };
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

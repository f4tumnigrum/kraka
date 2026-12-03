import type { HostPlaces } from "@kraka/interface-core";
import { useEffect, useState } from "react";
import type { ProjectsClient } from "../../platform/contract";
import { readRecentFolders, saveRecentFolder } from "./recent-folders";

export interface PalettePlaces {
  readonly places: HostPlaces | null;
  readonly failure: unknown;
  readonly recent: readonly string[];
  readonly remember: (path: string) => void;
}

export function usePalettePlaces(
  projects: Pick<ProjectsClient, "places">,
  environment: string,
  online: boolean,
): PalettePlaces {
  const [places, setPlaces] = useState<HostPlaces | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [recent, setRecent] = useState(() => readRecentFolders()[environment] ?? []);
  useEffect(() => {
    if (!online) return;
    let live = true;
    projects.places().then(
      (found) => {
        if (!live) return;
        setPlaces(found);
        setFailure(null);
      },
      (error: unknown) => {
        if (live) setFailure(error);
      },
    );
    return () => {
      live = false;
    };
  }, [projects, online]);
  return {
    places,
    failure,
    recent,
    remember: (path) => {
      setRecent(saveRecentFolder(environment, path)[environment] ?? []);
    },
  };
}

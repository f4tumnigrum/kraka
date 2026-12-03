import type { FolderListing } from "@kraka/interface-core";
import { useEffect, useRef, useState } from "react";
import type { ProjectsClient } from "../../platform/contract";

const settleMs = 110;

export interface FolderRead {
  readonly listing: FolderListing | null;
  readonly current: boolean;
  readonly failure: unknown;
}

export function useFolderListing(
  projects: Pick<ProjectsClient, "browse">,
  directory: string | null,
): FolderRead {
  const [read, setRead] = useState<{
    readonly directory: string;
    readonly listing: FolderListing | null;
    readonly failure: unknown;
  } | null>(null);
  const asked = useRef(0);
  useEffect(() => {
    if (directory === null) return;
    asked.current += 1;
    const mine = asked.current;
    const timer = setTimeout(() => {
      projects.browse(directory).then(
        (listing) => {
          if (asked.current === mine) setRead({ directory, listing, failure: null });
        },
        (failure: unknown) => {
          if (asked.current === mine)
            setRead((held) => ({ directory, listing: held?.listing ?? null, failure }));
        },
      );
    }, settleMs);
    return () => {
      clearTimeout(timer);
    };
  }, [projects, directory]);
  const current = read !== null && read.directory === directory;
  return {
    listing: read?.listing ?? null,
    current: current && read.failure === null,
    failure: current ? read.failure : null,
  };
}

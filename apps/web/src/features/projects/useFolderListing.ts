import type { FolderListing } from "@kraka/interface-core";
import { useEffect, useState } from "react";
import type { ProjectsClient } from "../../platform/contract";
import { folderReader, type HeldRead } from "./folder-reader";

const settleMs = 110;

export interface FolderRead {
  readonly listed: string | null;
  readonly listing: FolderListing | null;
  readonly current: boolean;
  readonly failure: unknown;
}

export function useFolderListing(
  projects: Pick<ProjectsClient, "browse">,
  directory: string | null,
  online: boolean,
): FolderRead {
  const [read, setRead] = useState<HeldRead | null>(null);
  useEffect(() => {
    if (directory === null || !online) return;
    const reader = folderReader(projects, settleMs, setRead);
    reader.read(directory);
    return reader.stop;
  }, [projects, directory, online]);
  const current = read !== null && read.directory === directory;
  return {
    listed: read?.listed ?? null,
    listing: read?.listing ?? null,
    current: current && read.failure === null,
    failure: current ? read.failure : null,
  };
}

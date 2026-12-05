import type { FolderListing } from "@kraka/interface-core";
import type { ProjectsClient } from "../../platform/contract";

export interface HeldRead {
  readonly directory: string;
  readonly listed: string | null;
  readonly listing: FolderListing | null;
  readonly failure: unknown;
}

export interface FolderReader {
  readonly read: (directory: string) => void;
  readonly stop: () => void;
}

export function folderReader(
  projects: Pick<ProjectsClient, "browse">,
  settleMs: number,
  onRead: (update: (held: HeldRead | null) => HeldRead) => void,
): FolderReader {
  let asked = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = (): void => {
    asked += 1;
    clearTimeout(timer);
  };
  return {
    stop,
    read: (directory) => {
      stop();
      const mine = asked;
      timer = setTimeout(() => {
        projects.browse(directory).then(
          (listing) => {
            if (asked === mine)
              onRead(() => ({ directory, listed: directory, listing, failure: null }));
          },
          (failure: unknown) => {
            if (asked === mine)
              onRead((held) => ({
                directory,
                listed: held?.listed ?? null,
                listing: held?.listing ?? null,
                failure,
              }));
          },
        );
      }, settleMs);
    },
  };
}

import { useMemo } from "react";
import { useReadable } from "../../hooks/use-readable";
import type { Platform, WorkAccess } from "../../platform/contract";
import type { ExecutorHelp } from "./executor-help";

export type HelpHost = Pick<Platform, "copyText" | "openLink"> &
  WorkAccess<"executors" | "projects">;

export function useExecutorHelp(platform: HelpHost): ExecutorHelp {
  const access = useReadable(platform.work.projects.access);
  const { executors } = platform.work;
  const { copyText, openLink } = platform;
  return useMemo(
    () => ({ client: executors, owner: access.administer, copy: copyText, open: openLink }),
    [executors, access.administer, copyText, openLink],
  );
}

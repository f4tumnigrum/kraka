import type { WorkClient } from "../contract";
import type { EnvironmentLink } from "./link";
import { notConnected } from "./refusals";

export type FileReads = Pick<WorkClient, "listFiles" | "searchFiles" | "projectBranches">;

export function fileReads(_link: EnvironmentLink): FileReads {
  return {
    listFiles: notConnected,
    searchFiles: notConnected,
    projectBranches: notConnected,
  };
}

import { folderPathOf } from "@kraka/interface-core";
import type { FolderPicker } from "../platform/contract";

export function sampleFolders(search: string): FolderPicker | null {
  if (new URLSearchParams(search).get("desktop") !== "1") return null;
  return {
    choose: async (start) => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return folderPathOf(globalThis.prompt("Choose folder", start ?? "/Users/ada") ?? "");
    },
    dropped: () => null,
  };
}

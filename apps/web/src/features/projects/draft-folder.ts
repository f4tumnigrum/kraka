import { localMachine } from "@kraka/interface-core";
import { Store } from "../../lib/store";
import { navigate } from "../../navigation/route";

export interface DraftFolder {
  readonly machine: string;
  readonly path: string;
  readonly name: string;
}

export const draftFolder = new Store<DraftFolder | null>(null);

export function chooseFolder(folder: DraftFolder): void {
  draftFolder.set(folder);
  navigate({ kind: "draft", machine: localMachine, project: null });
}

export function dropFolder(): void {
  draftFolder.set(null);
}

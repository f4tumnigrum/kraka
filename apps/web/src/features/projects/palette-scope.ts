import type {
  FolderSuggestion,
  Language,
  Os,
  PaletteAction,
  PaletteLevel,
  PaletteState,
  ProjectRelation,
} from "@kraka/interface-core";
import type { RefObject } from "react";
import type { FolderPicker, ProjectsClient } from "../../platform/contract";
import type { DirectAdd } from "./useDirectAdd";
import type { PalettePlaces } from "./usePalettePlaces";

export interface PaletteScope {
  readonly machine: string;
  readonly projects: ProjectsClient;
  readonly places: PalettePlaces;
  readonly state: PaletteState;
  readonly level: PaletteLevel;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly listId: string;
  readonly os: Os;
  readonly language: Language;
  readonly folders: FolderPicker | null;
  readonly suggestions: readonly FolderSuggestion[];
  readonly leave: () => void;
  readonly direct: DirectAdd | null;
  readonly block: string | null;
  readonly online: boolean;
  readonly dropped: boolean;
  readonly dispatch: (action: PaletteAction) => void;
  readonly done: (projectId: string, relations?: readonly ProjectRelation[]) => void;
  readonly pending: (creationId: string) => void;
}

export function primaryChord(os: Os): { readonly label: string; readonly aria: string } {
  return os === "mac"
    ? { label: "⌘↵", aria: "Meta+Enter" }
    : { label: "Ctrl+↵", aria: "Control+Enter" };
}

export function primaryPressed(event: {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
}): boolean {
  return event.key === "Enter" && (event.metaKey || event.ctrlKey);
}

export function optionId(listId: string, key: string): string {
  return `${listId}-${key.replace(/[^A-Za-z0-9-]/g, (char) => `_${char.codePointAt(0) ?? 0}_`)}`;
}

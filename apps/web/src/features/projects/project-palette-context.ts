import type { PaletteView, ProjectRelation } from "@kraka/interface-core";
import { createContext, useContext } from "react";

export interface PaletteOpening {
  readonly view?: PaletteView;
  readonly input?: string;
  readonly dropped?: boolean;
  readonly add?: string;
}

export interface AddedNote {
  readonly machine: string;
  readonly projectId: string;
  readonly relations: readonly ProjectRelation[];
}

export interface ProjectPaletteControl {
  readonly open: (opening?: PaletteOpening) => void;
  readonly block: string | null;
  readonly added: AddedNote | null;
}

export const ProjectPaletteContext = createContext<ProjectPaletteControl>({
  open: () => undefined,
  block: null,
  added: null,
});

export function useProjectPalette(): ProjectPaletteControl {
  return useContext(ProjectPaletteContext);
}

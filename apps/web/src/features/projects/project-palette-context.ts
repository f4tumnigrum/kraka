import type { PaletteView } from "@kraka/interface-core";
import { createContext, useContext } from "react";

export interface PaletteOpening {
  readonly view?: PaletteView;
  readonly input?: string;
  readonly dropped?: boolean;
}

export interface ProjectPaletteControl {
  readonly open: (opening?: PaletteOpening) => void;
  readonly block: string | null;
}

export const ProjectPaletteContext = createContext<ProjectPaletteControl>({
  open: () => undefined,
  block: null,
});

export function useProjectPalette(): ProjectPaletteControl {
  return useContext(ProjectPaletteContext);
}

import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

export const TitlebarLeadSlot = createContext<HTMLElement | null>(null);

export function TitlebarLeading({ children }: { readonly children: ReactNode }) {
  const slot = useContext(TitlebarLeadSlot);
  return slot === null ? null : createPortal(children, slot);
}

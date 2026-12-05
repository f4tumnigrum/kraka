import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

export const TitlebarSlot = createContext<HTMLElement | null>(null);

export function TitlebarActions({ children }: { readonly children: ReactNode }) {
  const slot = useContext(TitlebarSlot);
  return slot === null ? null : createPortal(children, slot);
}

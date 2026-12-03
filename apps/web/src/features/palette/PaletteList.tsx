import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

export function PaletteList({
  id,
  label,
  stale,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly stale: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div
      id={id}
      role="listbox"
      aria-label={label}
      aria-busy={stale || undefined}
      className={cn(
        "scrollbar-none flex max-h-[min(20rem,48dvh)] min-h-[7.5rem] flex-col gap-px overflow-y-auto overscroll-contain pb-1 transition-opacity duration-150",
        stale && "opacity-55",
      )}
    >
      {children}
    </div>
  );
}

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
        "scrollbar-none flex h-[min(16.5rem,44dvh)] flex-col gap-px overflow-y-auto overscroll-contain pb-1 transition-opacity duration-150",
        stale && "opacity-55",
      )}
    >
      {children}
    </div>
  );
}

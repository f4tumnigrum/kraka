import type { ReactNode } from "react";
import { cn } from "../../../lib/utils";

export function Cap({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] bg-(--control) px-1 font-mono text-kbd text-foreground/80 shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--foreground)_7%,transparent),0_1px_0_color-mix(in_oklab,var(--foreground)_6%,transparent)] forced-colors:border forced-colors:border-[CanvasText]",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

export function Caps({
  caps,
  className,
}: {
  readonly caps: readonly string[];
  readonly className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-[3px]", className)} aria-hidden>
      {caps.map((cap, index) => (
        <Cap key={`${String(index)}-${cap}`}>{cap}</Cap>
      ))}
    </span>
  );
}

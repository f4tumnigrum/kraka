import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

const glide = "transition-[flex-grow] duration-500 ease-out motion-reduce:transition-none";

export function InkLine({
  share,
  ink = "var(--foreground)",
  className,
  children,
}: {
  readonly share: number;
  readonly ink?: string;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  const part = Math.min(1, Math.max(0, share)) * 100;
  return (
    <span aria-hidden data-slot="ink-line" className={cn("flex min-w-0 items-center", className)}>
      <span
        className={cn("h-[1.5px] min-w-0 basis-0 rounded-full", glide)}
        style={{
          flexGrow: part,
          background: `linear-gradient(to right, color-mix(in oklab, ${ink} 10%, transparent), color-mix(in oklab, ${ink} 78%, transparent))`,
        }}
      />
      {children === undefined ? null : <span className="shrink-0 px-1.5">{children}</span>}
      <span
        className={cn("h-px min-w-0 basis-0 bg-foreground/8", glide)}
        style={{ flexGrow: 100 - part }}
      />
    </span>
  );
}

import type { ReactNode } from "react";
import { cn } from "../../../lib/utils";

export function Divider({
  children,
  tone = "plain",
  onClick,
  expanded,
}: {
  readonly children: ReactNode;
  readonly tone?: "plain" | "failed";
  readonly onClick?: () => void;
  readonly expanded?: boolean;
}) {
  const edge = "h-px flex-1 from-transparent to-foreground/14";
  const before = <span aria-hidden className={cn(edge, "bg-linear-to-r")} />;
  const after = <span aria-hidden className={cn(edge, "bg-linear-to-l")} />;
  const shape = cn(
    "flex h-7 w-full min-w-0 items-center gap-3 text-ui-caption",
    tone === "failed" ? "text-destructive" : "text-muted-foreground",
  );
  const label = <span className="flex shrink-0 items-center gap-1.5">{children}</span>;
  return onClick === undefined ? (
    <div data-slot="divider" className={shape}>
      {before}
      {label}
      {after}
    </div>
  ) : (
    <button
      type="button"
      data-slot="divider"
      aria-expanded={expanded}
      className={cn(
        shape,
        "rounded-md outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60",
      )}
      onClick={onClick}
    >
      {before}
      {label}
      {after}
    </button>
  );
}

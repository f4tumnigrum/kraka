import type { ComponentProps } from "react";
import { cn } from "../lib/utils";

const variants = {
  secondary: "border-border/35 bg-muted/15 text-foreground/52",
  outline: "border-border/35 bg-transparent text-foreground/62",
  success: "border-success/40 bg-success/[0.06] text-success",
  caution: "border-caution/40 bg-caution/[0.06] text-caution",
} as const;

export function Badge({
  variant = "secondary",
  className,
  ...props
}: ComponentProps<"span"> & { readonly variant?: keyof typeof variants }) {
  return (
    <span
      data-slot="badge"
      className={cn(
        "inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-[calc(var(--radius-sm)+1px)] border px-1.5 text-ui-micro leading-none whitespace-nowrap transition-colors [&>svg]:pointer-events-none [&>svg]:size-3",
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}

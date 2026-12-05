import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { LiquidGlass } from "@/components/ui/liquid-glass";

export function MenuSurface({ children, className, ...props }: ComponentProps<"div">) {
  return (
    <LiquidGlass
      {...props}
      intensity={0}
      interactive={false}
      className={cn(
        className,
        "max-w-[calc(100vw-1rem)] overflow-hidden rounded-[calc(var(--radius)+4px)] bg-transparent p-0 shadow-(--glass-shadow) ring-0 [--glass-surface-bg:color-mix(in_oklab,var(--popover)_96%,transparent)] [--glass-surface-blur:16px] [--glass-surface-saturation:1.05]",
      )}
    >
      <div className="relative z-10 max-h-(--available-height) overflow-y-auto p-[3px]">
        {children}
      </div>
    </LiquidGlass>
  );
}

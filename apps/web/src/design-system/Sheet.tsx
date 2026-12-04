import type { ComponentProps } from "react";
import { cn } from "../lib/utils";
import { sheet } from "./controls";

export function Sheet({ className, children, ...props }: ComponentProps<"section">) {
  return (
    <section
      className={cn(
        "relative min-w-0 rounded-xl bg-(--section) p-[3px] ring-1 ring-(--section-edge) forced-colors:border forced-colors:border-[CanvasText]",
        className,
      )}
      {...props}
    >
      <div className={sheet}>{children}</div>
    </section>
  );
}

import type { ReactNode } from "react";
import { cn } from "../../../lib/utils";

export function ComposerDrawer({
  kind,
  label,
  over = false,
  inset = false,
  children,
}: {
  readonly kind: string;
  readonly label: string;
  readonly over?: boolean;
  readonly inset?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div
      data-slot="drawer-well"
      className={cn(
        "-mb-px",
        inset ? "px-7 @max-[30rem]/row:px-4" : "px-3.5 @max-[30rem]/row:px-2",
        over && "absolute inset-x-0 bottom-full z-30",
      )}
    >
      <section
        data-slot="composer-drawer"
        data-kind={kind}
        data-over={over ? "" : undefined}
        aria-label={label}
        className="@container/drawer relative flex min-w-0 flex-col rounded-t-xl pb-px"
      >
        {children}
      </section>
    </div>
  );
}

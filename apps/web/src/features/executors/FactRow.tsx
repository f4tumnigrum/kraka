import type { ReactNode } from "react";

export function FactRow({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      data-slot="fact-row"
      className="flex min-h-(--control-row) min-w-0 items-center gap-4 rounded-lg px-2.5 py-1.5"
    >
      <span className="shrink-0 text-ui-body text-foreground/88">{label}</span>
      <span className="ml-auto flex min-w-0 items-center justify-end gap-2 text-ui-caption text-muted-foreground">
        {children}
      </span>
    </div>
  );
}

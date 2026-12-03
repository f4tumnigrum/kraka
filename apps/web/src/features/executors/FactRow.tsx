import type { ReactNode } from "react";

export function FactRow({
  label,
  note = null,
  children,
}: {
  readonly label: string;
  readonly note?: string | null;
  readonly children: ReactNode;
}) {
  return (
    <div data-slot="fact-row" className="flex min-w-0 flex-col rounded-lg px-2.5 py-1.5">
      <div className="flex min-h-[calc(var(--control-row)-0.75rem)] min-w-0 items-center gap-4">
        <span className="shrink-0 text-ui-body text-foreground/88">{label}</span>
        <span className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2 text-ui-caption text-muted-foreground">
          {children}
        </span>
      </div>
      {note === null ? null : (
        <p role="alert" className="text-end text-ui-micro text-destructive">
          {note}
        </p>
      )}
    </div>
  );
}

import type { ReactNode } from "react";

export interface LegendKey {
  readonly keys: string;
  readonly label: string;
}

export function PaletteFooter({
  label,
  legend,
  extra,
  action,
}: {
  readonly label: string;
  readonly legend: readonly LegendKey[];
  readonly extra?: ReactNode;
  readonly action: ReactNode;
}) {
  return (
    <>
      <ul
        aria-label={label}
        className="m-0 flex min-w-0 flex-1 list-none flex-wrap items-center gap-x-3 gap-y-0.5 overflow-hidden p-0 text-ui-micro text-muted-foreground max-[640px]:hidden"
      >
        {legend.map((key) => (
          <li key={key.keys} className="flex shrink-0 items-center gap-1 whitespace-nowrap">
            <kbd className="font-mono text-kbd text-foreground/70">{key.keys}</kbd>
            <span>{key.label}</span>
          </li>
        ))}
      </ul>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {extra}
        {action}
      </div>
    </>
  );
}

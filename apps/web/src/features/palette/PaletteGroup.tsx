import type { ReactNode } from "react";

export function PaletteGroup({
  id,
  label,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <fieldset aria-labelledby={id} className="m-0 flex min-w-0 flex-col gap-px border-0 p-0 pb-1.5">
      <div id={id} className="px-2 pt-1 pb-0.5 text-ui-micro font-medium text-muted-foreground">
        {label}
      </div>
      {children}
    </fieldset>
  );
}

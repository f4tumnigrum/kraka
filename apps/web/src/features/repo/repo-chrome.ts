export const menuItem =
  "flex min-h-6 w-full min-w-0 shrink-0 items-center gap-1.5 rounded-[calc(var(--radius)-2px)] px-2 py-0.5 text-start text-ui-caption transition-colors duration-100 outline-none enabled:hover:bg-(--row-hover) focus-visible:bg-(--row-hover) disabled:opacity-60";

export const well = "min-w-0 rounded-lg bg-foreground/[0.045]";

export const raised = "bg-card shadow-xs dark:bg-foreground/[0.14] dark:shadow-none";

export const quietButton =
  "inline-flex h-6 shrink-0 items-center rounded-md px-1.5 text-ui-caption font-medium text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-45";

export const primaryButton =
  "inline-flex h-7 shrink-0 items-center rounded-md bg-foreground px-3 text-ui-caption font-medium text-background outline-none transition-[opacity,scale] duration-150 hover:opacity-85 focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-30";

export const headline =
  "text-[length:calc(var(--type-heading-size)*1.05)] leading-[1.25] font-semibold text-foreground";

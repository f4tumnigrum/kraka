export function SiteTile({ host }: { readonly host: string }) {
  const letter = [...host.replace(/^[^\p{L}\p{N}]+/u, "")][0] ?? "·";
  return (
    <span
      aria-hidden
      className="grid size-5 shrink-0 place-items-center rounded-sm bg-card text-ui-micro font-semibold text-foreground/70 uppercase shadow-xs dark:bg-background/60"
    >
      {letter}
    </span>
  );
}

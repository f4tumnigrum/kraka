import type { AdapterFamily } from "@kraka/interface-core";
import { ChevronDown } from "lucide-react";
import { familyMarks } from "../../components/marks/marks";
import { cn } from "../../lib/utils";

export function ExecutorLead({
  family,
  name,
  quiet = false,
  open,
  region,
  onOpen,
  className,
}: {
  readonly family: AdapterFamily;
  readonly name: string;
  readonly quiet?: boolean;
  readonly open?: boolean;
  readonly region?: string;
  readonly onOpen?: ((open: boolean) => void) | null;
  readonly className?: string;
}) {
  const Mark = familyMarks[family];
  const face = (
    <>
      <Mark className={cn("size-4 shrink-0 transition-opacity", quiet && "opacity-40")} />
      <span
        className={cn(
          "min-w-0 truncate text-ui-body font-medium transition-colors",
          quiet ? "text-muted-foreground" : "text-foreground",
        )}
      >
        {name}
      </span>
    </>
  );
  const frame = cn("flex h-9 min-w-0 items-center gap-2.5", className);
  if (onOpen === undefined || onOpen === null) {
    return <div className={frame}>{face}</div>;
  }
  return (
    <button
      type="button"
      aria-expanded={open === true}
      aria-controls={open === true ? region : undefined}
      className={cn(
        frame,
        "group/lead rounded-sm text-start outline-none focus-visible:ring-1 focus-visible:ring-ring/60",
      )}
      onClick={() => {
        onOpen(open !== true);
      }}
    >
      {face}
      <ChevronDown
        aria-hidden
        className={cn(
          "size-3 shrink-0 stroke-[1.9] text-muted-foreground transition-[opacity,rotate] duration-150 group-hover/row:opacity-70 group-focus-visible/lead:opacity-70 pointer-coarse:opacity-70",
          open === true ? "opacity-70" : "-rotate-90 opacity-0",
        )}
      />
    </button>
  );
}

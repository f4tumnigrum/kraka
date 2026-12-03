import { ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/ui/collapsible";
import { cn } from "../../lib/utils";

export function ExecutorGrid({
  group,
  title,
  count,
  startsOpen,
  children,
}: {
  readonly group: string;
  readonly title: string;
  readonly count: number;
  readonly startsOpen: boolean;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(startsOpen);
  return (
    <Collapsible open={open} onOpenChange={setOpen} data-group={group}>
      <CollapsibleTrigger className="group/trigger relative flex w-full items-center gap-2.5 rounded-md px-0.5 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
        <span
          aria-hidden
          className={cn(
            "ms-1 h-3.5 w-0.5 rounded-full transition-colors duration-200 group-hover/trigger:bg-foreground/60",
            open ? "bg-foreground/70" : "bg-muted-foreground/30",
          )}
        />
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3.5 text-muted-foreground/70 transition-transform group-hover/trigger:text-foreground/80",
            open && "rotate-90 text-foreground",
          )}
        />
        <h2
          className={cn(
            "text-ui-body font-semibold transition-colors duration-200",
            open ? "text-foreground" : "text-foreground/80",
          )}
        >
          {title}
        </h2>
        <span className="text-ui-caption font-medium text-muted-foreground/70 tabular-nums">
          {count}
        </span>
        <span aria-hidden className="relative h-px flex-1 overflow-hidden">
          <span
            className={cn(
              "absolute inset-0 bg-gradient-to-r from-border/50 via-border/20 to-transparent transition-colors duration-200 group-hover/trigger:from-border/60 group-hover/trigger:via-border/30",
              open && "from-border/70 via-border/35",
            )}
          />
          <span className="absolute top-0 left-0 h-full w-1/4 -translate-x-[120%] bg-gradient-to-r from-transparent via-foreground/12 to-transparent transition-transform duration-700 ease-out group-hover/trigger:translate-x-[380%]" />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="overflow-hidden">
        <div className="grid min-w-0 grid-cols-1 gap-4 pt-4 pb-1 @min-[36rem]/roster:grid-cols-2 @min-[56rem]/roster:grid-cols-3 @min-[76rem]/roster:grid-cols-4">
          {children}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

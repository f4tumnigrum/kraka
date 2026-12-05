import { Check, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";

export const actionShape =
  "inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-40";

export function ActionButton({
  icon: Icon,
  label,
  disabled = false,
  confirms = true,
  onAct,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly disabled?: boolean;
  readonly confirms?: boolean;
  readonly onAct: () => void | Promise<void>;
}) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) {
      return;
    }
    const timer = setTimeout(() => {
      setDone(false);
    }, 1400);
    return () => {
      clearTimeout(timer);
    };
  }, [done]);
  const Shown = done ? Check : Icon;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            disabled={disabled}
            className={cn(actionShape, done && "text-foreground")}
            onClick={() => {
              void Promise.resolve(onAct()).then(
                () => {
                  setDone(confirms);
                },
                () => undefined,
              );
            }}
          />
        }
      >
        <Shown aria-hidden className="size-3.5 stroke-[1.8]" />
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

export function Stamp({ label, title }: { readonly label: string; readonly title: string }) {
  return (
    <time className="shrink-0 px-1 text-ui-micro text-muted-foreground tabular-nums" title={title}>
      {label}
    </time>
  );
}

export const actionsBar =
  "flex h-6 items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover/turn:opacity-100 group-focus-within/turn:opacity-100 has-data-popup-open:opacity-100 [@media(hover:none)]:opacity-100";

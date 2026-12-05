import { Check, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { menuItem } from "../repo/repo-chrome";

export function ProjectPickerRow({
  icon: Icon,
  label,
  trailing,
  checked,
  disabled = false,
  quiet = false,
  more,
  onPick,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly trailing?: ReactNode;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly quiet?: boolean;
  readonly more?: ReactNode;
  readonly onPick: () => void;
}) {
  return (
    <div className="group/project flex min-w-0 items-center gap-0.5 rounded-[calc(var(--radius)-2px)] pr-1 hover:bg-(--row-hover) has-[[data-item]:focus-visible]:bg-(--row-hover)">
      <button
        type="button"
        data-item
        disabled={disabled}
        aria-current={checked || undefined}
        className={cn(
          menuItem,
          "min-w-0 flex-1 text-foreground enabled:hover:bg-transparent focus-visible:bg-transparent",
        )}
        onClick={onPick}
      >
        <Icon aria-hidden className="size-3.5 shrink-0 stroke-[1.8] text-muted-foreground" />
        <span className={cn("min-w-0 flex-1 truncate", quiet && "text-muted-foreground")}>
          {label}
        </span>
        {trailing === undefined ? null : (
          <span className="shrink-0 text-ui-micro text-muted-foreground tabular-nums">
            {trailing}
          </span>
        )}
        {checked ? (
          <Check aria-hidden className="size-3 shrink-0 stroke-[2] text-foreground/70" />
        ) : null}
      </button>
      {more}
    </div>
  );
}

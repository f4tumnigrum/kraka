import type { LucideIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { cn } from "../../lib/utils";

export function PaletteRow({
  id,
  icon: Icon,
  label,
  detail,
  trailing,
  active,
  disabled = false,
  mono = false,
  onPick,
  onHover,
}: {
  readonly id: string;
  readonly icon?: LucideIcon;
  readonly label: ReactNode;
  readonly detail?: ReactNode;
  readonly trailing?: ReactNode;
  readonly active: boolean;
  readonly disabled?: boolean;
  readonly mono?: boolean;
  readonly onPick: () => void;
  readonly onHover: () => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) row.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the palette input moves through and picks its options from the keyboard
    <div
      ref={row}
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      aria-disabled={disabled || undefined}
      data-active={active ? "" : undefined}
      className={cn(
        "flex min-h-7 min-w-0 shrink-0 cursor-default items-center gap-2 rounded-[calc(var(--radius)-2px)] px-2 py-1 text-ui-body text-foreground transition-colors duration-75 select-none",
        active && "bg-(--row-hover)",
        disabled && "text-muted-foreground",
      )}
      onPointerMove={onHover}
      onPointerDown={(event) => {
        event.preventDefault();
      }}
      onClick={() => {
        if (!disabled) onPick();
      }}
    >
      {Icon === undefined ? null : (
        <Icon aria-hidden className="size-3.5 shrink-0 stroke-[1.8] text-muted-foreground" />
      )}
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className={cn("min-w-0 truncate", mono && "font-mono text-code")}>{label}</span>
        {detail === undefined ? null : (
          <span className="min-w-0 shrink-[2] truncate text-ui-caption text-muted-foreground">
            {detail}
          </span>
        )}
      </span>
      {trailing === undefined ? null : (
        <span className="ml-auto flex max-w-[45%] shrink-0 items-center gap-1.5 truncate text-ui-caption text-muted-foreground">
          {trailing}
        </span>
      )}
    </div>
  );
}

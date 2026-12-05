import type { ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { Kbd } from "../../components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";

export interface TitleButtonProps {
  readonly label: string;
  readonly shortcut: string | null;
  readonly disabled?: boolean;
  readonly pressed?: boolean;
  readonly controls?: string;
  readonly badge?: boolean;
  readonly variant?: "ghost" | "sidebar";
  readonly onClick?: () => void;
  readonly children: ReactNode;
}

export function TitleButton({
  label,
  shortcut,
  disabled,
  pressed,
  controls,
  badge = false,
  variant = "ghost",
  onClick,
  children,
}: TitleButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={variant}
            size="icon-sm"
            aria-label={label}
            aria-pressed={pressed}
            aria-controls={controls}
            disabled={disabled}
            onClick={onClick}
            className={
              variant === "sidebar"
                ? "relative"
                : "relative text-sidebar-foreground/65 hover:bg-(--sidebar-hover) hover:text-sidebar-foreground aria-expanded:bg-(--sidebar-hover) aria-expanded:text-sidebar-foreground dark:hover:bg-(--sidebar-hover)"
            }
          />
        }
      >
        {children}
        {badge ? (
          <span
            className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-(--highlight) ring-2 ring-(--chrome)"
            data-testid="attention"
            aria-hidden
          />
        ) : null}
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {label}
        {shortcut === null ? null : <Kbd>{shortcut}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

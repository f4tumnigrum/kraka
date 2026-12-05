import { ChevronRight, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../lib/utils";

export function Row({
  icon: Icon,
  label,
  subject,
  aside,
  code = false,
  fact,
  mark,
  meta,
  lasting = false,
  tone,
  busy = false,
  open,
  onToggle,
  children,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly subject?: string | null;
  readonly aside?: string | null;
  readonly code?: boolean;
  readonly fact?: ReactNode;
  readonly mark?: ReactNode;
  readonly meta?: ReactNode;
  readonly lasting?: boolean;
  readonly tone?: "strong" | "alert" | undefined;
  readonly busy?: boolean;
  readonly open?: boolean;
  readonly onToggle?: () => void;
  readonly children?: ReactNode;
}) {
  const head = (
    <>
      <Icon aria-hidden className="size-3.5 shrink-0 stroke-[1.8] opacity-75" />
      <span
        className={cn(
          "shrink-0",
          busy && "ink-busy",
          tone === "strong" && "font-medium text-foreground",
          tone === "alert" && "text-destructive",
        )}
      >
        {label}
      </span>
      {subject === null || subject === undefined || subject === "" ? null : (
        <span
          className={cn("min-w-0 truncate", code ? "font-mono text-code opacity-80" : "opacity-80")}
        >
          {subject}
        </span>
      )}
      {aside === null || aside === undefined || aside === "" ? null : (
        <span
          className={cn(
            "min-w-0 shrink-[100] truncate opacity-55",
            code ? "font-mono text-ui-micro" : "text-ui-caption",
          )}
        >
          {aside}
        </span>
      )}
      {fact}
      {mark}
      {onToggle === undefined ? null : (
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3 shrink-0 stroke-[1.8] transition-[rotate,opacity] duration-150",
            open === true
              ? "rotate-90 opacity-60"
              : "opacity-0 group-hover/row:opacity-60 group-focus-visible/row:opacity-60",
          )}
        />
      )}
      {meta === undefined || meta === null ? null : (
        <span
          className={cn(
            "ml-auto shrink-0 pl-2 text-ui-micro tabular-nums group-hover/row:opacity-70",
            lasting ? "opacity-60" : "opacity-0",
          )}
        >
          {meta}
        </span>
      )}
    </>
  );
  const shape =
    "group/row flex h-7 w-full min-w-0 items-center gap-2 rounded-md text-start text-ui-label text-muted-foreground";
  return (
    <div data-slot="row" data-open={open === true ? "" : undefined} className="min-w-0">
      {onToggle === undefined ? (
        <div className={shape}>{head}</div>
      ) : (
        <button
          type="button"
          aria-expanded={open === true}
          className={cn(
            shape,
            "outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 aria-expanded:text-foreground",
          )}
          onClick={onToggle}
        >
          {head}
        </button>
      )}
      {open === true && children !== undefined ? (
        <div className="mt-1 mb-2 ml-[1.375rem] flex min-w-0 flex-col gap-2">{children}</div>
      ) : null}
    </div>
  );
}

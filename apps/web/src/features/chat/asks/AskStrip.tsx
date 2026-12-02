import { ChevronDown, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";

export interface AskFrame {
  readonly label: string;
  readonly pageKey: string;
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly pager: ReactNode;
  readonly failure: string | null;
}

export function AskStrip({
  frame,
  icon: Icon,
  lead,
  actions,
  folds = true,
  children,
}: {
  readonly frame: AskFrame;
  readonly icon: LucideIcon;
  readonly lead: ReactNode;
  readonly actions: ReactNode;
  readonly folds?: boolean;
  readonly children?: ReactNode;
}) {
  const text = useText();
  const detail = children !== undefined && children !== null && children !== false;
  const toggles = detail && folds;
  const open = frame.open || !toggles;
  const head = (
    <>
      <Icon aria-hidden className="size-3.5 shrink-0 stroke-[1.9] text-(--highlight)" />
      <span className="sr-only">{frame.label}</span>
      <span key={frame.pageKey} data-slot="ask-page" className="flex min-w-0 items-baseline gap-2">
        {lead}
      </span>
      {toggles ? (
        <ChevronDown
          aria-hidden
          className={cn(
            "size-3 shrink-0 stroke-[1.9] text-muted-foreground transition-opacity duration-150",
            open
              ? "opacity-0 group-hover/lead:opacity-70 group-focus-visible/lead:opacity-70"
              : "-rotate-90 opacity-70",
          )}
        />
      ) : null}
    </>
  );
  const shape = "flex h-9 min-w-0 flex-1 items-center gap-2 text-start";
  return (
    <>
      <header className="flex min-w-0 items-center gap-2 pr-1 pl-3">
        {toggles ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={open ? text.asks.collapse : text.asks.expand}
            data-slot="ask-lead"
            className={cn(
              shape,
              "group/lead rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
            )}
            onClick={() => {
              frame.onOpen(!open);
            }}
          >
            {head}
          </button>
        ) : (
          <div data-slot="ask-lead" className={shape}>
            {head}
          </div>
        )}
        {frame.pager}
        <div
          key={frame.pageKey}
          data-slot="ask-actions"
          className="flex shrink-0 items-center gap-1 [&_button]:text-ui-label"
        >
          {actions}
        </div>
      </header>
      {detail ? (
        <div data-slot="ask-fold" data-open={open ? "" : undefined}>
          <div
            key={frame.pageKey}
            data-slot="ask-page"
            className="flex min-w-0 flex-col gap-1 px-1 pb-1"
          >
            {children}
          </div>
        </div>
      ) : null}
      {frame.failure === null ? null : (
        <p role="alert" className="truncate px-3 pb-1.5 text-ui-micro text-destructive">
          {frame.failure}
        </p>
      )}
    </>
  );
}

export function AskTitle({ children }: { readonly children: ReactNode }) {
  return <span className="min-w-0 truncate text-ui-label text-foreground">{children}</span>;
}

export function AskNote({
  children,
  code = false,
}: {
  readonly children: ReactNode;
  readonly code?: boolean;
}) {
  return (
    <span
      className={cn(
        "min-w-0 shrink-[99] truncate text-muted-foreground",
        code ? "font-mono text-code" : "text-ui-caption",
      )}
    >
      {children}
    </span>
  );
}

export const askWell = "min-w-0 rounded-[10px] bg-foreground/[0.05]";

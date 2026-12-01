import { useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { composeSurface } from "./chrome";

export function QueueBar({
  queued,
  held,
  onRelease,
  explain,
}: {
  readonly queued: number;
  readonly held: boolean;
  readonly onRelease: () => Promise<void>;
  readonly explain: (error: unknown) => string;
}) {
  const text = useText();
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  return (
    <div
      className={cn(composeSurface, "flex w-full min-w-0 flex-col rounded-xl py-1")}
      data-slot="composer-queue"
    >
      <div className="flex h-7 min-w-0 items-center gap-2 px-3">
        {held ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <span className="shrink-0 rounded-full bg-foreground/8 px-1.5 text-ui-micro leading-[1.125rem] text-muted-foreground/80 forced-colors:border forced-colors:border-[CanvasText]" />
              }
            >
              {text.composer.held}
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-72">
              {text.composer.heldHint}
            </TooltipContent>
          </Tooltip>
        ) : null}
        {failure === null ? (
          <span className="min-w-0 flex-1 truncate text-ui-caption text-foreground/85">
            {text.list.mark("queued", queued)}
          </span>
        ) : (
          <span role="alert" className="min-w-0 flex-1 truncate text-ui-caption text-destructive">
            {text.list.failed(explain(failure.error))}
          </span>
        )}
        {held ? (
          <button
            type="button"
            aria-label={text.composer.releaseLabel}
            className="shrink-0 rounded-md px-1 text-ui-caption font-medium text-(--highlight)/85 transition-colors outline-none hover:text-(--highlight) focus-visible:ring-1 focus-visible:ring-ring/70"
            onClick={() => {
              setFailure(null);
              onRelease().catch((error: unknown) => {
                setFailure({ error });
              });
            }}
          >
            {text.composer.release}
          </button>
        ) : null}
      </div>
    </div>
  );
}

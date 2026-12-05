import { ArrowUp, CircleStop, LoaderCircle } from "lucide-react";
import type { Language } from "@kraka/interface-core";
import { Kbd } from "../../../components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";
import { phrases } from "../../../shared/i18n/conversations";
import type { ComposerModel } from "./useComposer";

export function SendButton({
  model,
  language,
}: {
  readonly model: ComposerModel;
  readonly language: Language;
}) {
  const { busy, disabled, label, primary, reason, stopping } = model;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="submit"
            aria-label={reason === null ? label : phrases(language, [label, reason])}
            disabled={disabled}
            className={cn(
              "grid size-7 shrink-0 place-items-center rounded-full transition-[background-color,scale] duration-150 outline-none focus-visible:ring-1 focus-visible:ring-ring/70 forced-colors:border forced-colors:border-[CanvasText]",
              disabled
                ? "bg-foreground/30 text-background/70"
                : stopping
                  ? "bg-destructive text-destructive-foreground shadow-xs hover:bg-destructive/92 active:scale-[0.96] active:bg-destructive/85"
                  : "bg-foreground text-background shadow-xs hover:bg-foreground/92 active:scale-[0.96] active:bg-foreground/85",
            )}
          />
        }
      >
        {primary === "stopping" || busy ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden />
        ) : stopping ? (
          <CircleStop className="size-4 stroke-[1.85]" aria-hidden />
        ) : (
          <ArrowUp className="size-4 stroke-[2.15]" aria-hidden />
        )}
      </TooltipTrigger>
      <TooltipContent side="top">
        {reason ?? label}
        {reason === null && !stopping ? <Kbd>↵</Kbd> : null}
      </TooltipContent>
    </Tooltip>
  );
}

import { CornerLeftUp } from "lucide-react";
import type { ThreadOrigin } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";

export function OriginCard({
  origin,
  title,
  onOpen,
}: {
  readonly origin: ThreadOrigin;
  readonly title: string | null;
  readonly onOpen: () => void;
}) {
  const text = useText();
  const words = text.timeline.agents;
  return (
    <div className="px-4 pt-1 pb-2" data-slot="origin">
      <button
        type="button"
        aria-label={words.parent}
        className="group/origin flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-lg bg-foreground/[0.045] px-3 py-1.5 text-start outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
        onClick={onOpen}
      >
        <CornerLeftUp
          aria-hidden
          className="size-3.5 shrink-0 stroke-[1.8] text-muted-foreground group-hover/origin:text-foreground"
        />
        <span className="min-w-0 flex-1 text-ui-caption [overflow-wrap:anywhere] text-foreground/85 group-hover/origin:text-foreground">
          {words.from(title)}
        </span>
        {origin.mode === null ? null : (
          <span className="shrink-0 text-ui-micro text-muted-foreground">
            {words.ceiling(text.composer.modeNames[origin.mode])}
          </span>
        )}
      </button>
    </div>
  );
}

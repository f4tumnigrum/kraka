import { ChevronRight } from "lucide-react";
import { memo } from "react";
import type { Turn } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { EntryView } from "./EntryView";
import { useOpen } from "./open";
import { spanLabel } from "./words";

export const WorkFold = memo(function WorkFold({ turn }: { readonly turn: Turn }) {
  const text = useText();
  const [open, toggle] = useOpen(`fold:${turn.key}`);
  const stopped = turn.round.state === "stopped";
  const label =
    turn.elapsed === null || turn.elapsed < 1000
      ? stopped
        ? text.timeline.stoppedPlain
        : text.timeline.workedPlain
      : stopped
        ? text.timeline.stoppedAfter(spanLabel(text, turn.elapsed))
        : text.timeline.worked(spanLabel(text, turn.elapsed));
  return (
    <div data-slot="work-fold" data-open={open ? "" : undefined} className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        className="group/fold flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md text-ui-label text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 aria-expanded:text-foreground"
        onClick={toggle}
      >
        <span className="truncate tabular-nums">{label}</span>
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3 shrink-0 stroke-[1.8] opacity-60 transition-transform duration-150",
            open && "rotate-90",
          )}
        />
      </button>
      {open ? (
        <div data-slot="work-folded" className="mt-1.5 flex flex-col gap-2.5 pb-1">
          {turn.folded.map((entry) => (
            <EntryView key={entry.key} entry={entry} />
          ))}
        </div>
      ) : null}
    </div>
  );
});

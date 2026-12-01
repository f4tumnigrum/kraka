import { ChevronRight } from "lucide-react";
import { memo } from "react";
import { cn } from "../../../lib/utils";
import type { Fold } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { useTimelineScope } from "./timeline-context";
import { useOpen } from "./open";
import { SectionView } from "./SectionView";
import { useSection } from "./timelines";

const Folded = memo(function Folded({ entry }: { readonly entry: string }) {
  const { store } = useTimelineScope();
  const section = useSection(store, entry);
  return section === null ? null : <SectionView section={section} />;
});

export const FoldView = memo(function FoldView({
  entry,
  fold,
}: {
  readonly entry: string;
  readonly fold: Fold;
}) {
  const text = useText();
  const [open, toggle] = useOpen(entry);
  const label =
    fold.kind === "rewound"
      ? text.timeline.rewoundTurns(fold.keys.length)
      : text.timeline.inheritedTurns(fold.keys.length);
  return (
    <div data-slot="timeline-fold" data-fold={fold.kind} className="py-2.5">
      <button
        type="button"
        aria-expanded={open}
        className="flex h-7 w-full min-w-0 items-center gap-3 rounded-md text-ui-caption text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
        onClick={toggle}
      >
        <span aria-hidden className="h-px flex-1 bg-(--section-edge)" />
        <span className="flex shrink-0 items-center gap-1">
          <ChevronRight
            aria-hidden
            className={cn(
              "size-3 stroke-[1.8] transition-transform duration-150",
              open && "rotate-90",
            )}
          />
          {label}
        </span>
        <span aria-hidden className="h-px flex-1 bg-(--section-edge)" />
      </button>
      {open ? (
        <div className="mt-3 opacity-70" data-slot="timeline-folded">
          {fold.keys.map((key) => (
            <Folded key={key} entry={key} />
          ))}
        </div>
      ) : null}
    </div>
  );
});

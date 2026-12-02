import { Bot, ChevronRight } from "lucide-react";
import { memo, useEffect, useState } from "react";
import type { ThreadChild } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { useTimelineScope } from "./timeline-context";
import { spanLabel } from "./words";

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) {
      return;
    }
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [active]);
  return now;
}

const ChildRow = memo(function ChildRow({ child }: { readonly child: ThreadChild }) {
  const text = useText();
  const { openThread } = useTimelineScope();
  const active = child.state === "working" || child.state === "waiting";
  const now = useNow(active && child.startedAt !== null);
  const span =
    child.startedAt === null
      ? null
      : (child.endedAt ?? (active ? now : null)) === null
        ? null
        : Math.max(0, (child.endedAt ?? now) - child.startedAt);
  return (
    <button
      type="button"
      data-slot="child"
      data-state={child.state}
      aria-label={`${text.timeline.openThread}: ${child.title}`}
      className="group/row flex h-7 w-full min-w-0 items-center gap-2 rounded-md text-start text-ui-label text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
      onClick={() => {
        openThread(child.threadId);
      }}
    >
      <Bot aria-hidden className="size-3.5 shrink-0 stroke-[1.8] opacity-75" />
      <span className="min-w-0 truncate text-foreground/85 group-hover/row:text-foreground">
        {child.title}
      </span>
      <span
        className={cn(
          "shrink-0",
          child.state === "working" && "ink-busy",
          child.state === "waiting" && "font-medium text-foreground",
          child.state === "failed" && "text-destructive",
        )}
      >
        {text.timeline.children[child.state]}
      </span>
      {span === null || span < 1000 ? null : (
        <span className="shrink-0 text-ui-micro tabular-nums opacity-70">
          {spanLabel(text, span)}
        </span>
      )}
      <ChevronRight
        aria-hidden
        className="ml-auto size-3 shrink-0 stroke-[1.8] opacity-0 group-hover/row:opacity-60"
      />
    </button>
  );
});

export const ChildRows = memo(function ChildRows({
  items,
}: {
  readonly items: readonly ThreadChild[];
}) {
  return (
    <div data-slot="children" className="flex min-w-0 flex-col">
      {items.map((child) => (
        <ChildRow key={child.id} child={child} />
      ))}
    </div>
  );
});

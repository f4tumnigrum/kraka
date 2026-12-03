import { memo, useEffect, useState } from "react";
import type { Turn } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { useTimelineScope } from "./timeline-context";
import { spanLabel } from "./words";

function useElapsed(since: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null) {
      return;
    }
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [since]);
  return since === null ? 0 : Math.max(0, now - since);
}

export const TurnStatus = memo(function TurnStatus({ turn }: { readonly turn: Turn }) {
  const text = useText();
  const { session } = useTimelineScope();
  const round = turn.round;
  const elapsed = useElapsed(round.startedAt);
  const stopping = round.state === "stopping";
  const waiting = turn.waiting;
  const agents = turn.shown.reduce(
    (sum, entry) =>
      entry.type === "children"
        ? sum + entry.children.filter((child) => child.state !== "completed").length
        : sum,
    0,
  );
  const line = stopping
    ? text.timeline.stopping
    : round.state === "sending"
      ? text.timeline.sending
      : waiting === "agents"
        ? text.timeline.waiting.agents(Math.max(1, agents))
        : waiting !== null
          ? text.timeline.waiting[waiting]
          : elapsed < 2000
            ? text.timeline.working
            : text.timeline.workingFor(spanLabel(text, elapsed));
  const asks = waiting === "approval" || waiting === "question" || waiting === "secret";
  const grouped = waiting === "agents" && turn.shown.some((entry) => entry.type === "children");
  const tail = turn.shown.at(-1);
  const voiced = waiting === null && !stopping && tail?.type === "work" && tail.live;
  return (
    <p
      role="status"
      data-slot="turn-status"
      data-waiting={waiting ?? undefined}
      className={cn(
        "flex h-6 min-w-0 items-center gap-3 text-ui-label",
        (asks || grouped) && !round.unresponsive && "sr-only",
      )}
    >
      <span
        className={cn(
          "truncate tabular-nums",
          asks
            ? "font-medium text-foreground"
            : stopping || voiced
              ? "text-muted-foreground"
              : "ink-busy",
        )}
      >
        {line}
      </span>
      {round.unresponsive ? (
        <>
          <span className="truncate text-muted-foreground">{text.timeline.unresponsive}</span>
          <button
            type="button"
            className="shrink-0 rounded-sm font-medium text-destructive outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60"
            onClick={() => {
              void session.forceStop().catch(() => undefined);
            }}
          >
            {text.timeline.forceStop}
          </button>
        </>
      ) : null}
    </p>
  );
});

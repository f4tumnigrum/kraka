import { memo, useEffect, useState } from "react";
import { cn } from "../../../lib/utils";
import type { Progress, Text, TurnRow } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { useTimelineScope } from "./timeline-context";
import { useProgress } from "./timelines";
import { clockLabel, countLabel, durationLabel, errorText, modelLabel } from "./words";

function useSeconds(since: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === undefined) {
      return;
    }
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [since]);
  return since === undefined ? 0 : Math.max(0, now - since);
}

function hintLine(text: Text, hint: Progress | null): string | null {
  if (hint === null) {
    return null;
  }
  switch (hint.code) {
    case "compacting":
      return text.timeline.substates.compacting;
    case "agent":
      return typeof hint["text"] === "string" ? hint["text"] : null;
    default:
      return null;
  }
}

export const TurnStatus = memo(function TurnStatus({ turn }: { readonly turn: TurnRow }) {
  const text = useText();
  const { store, observed } = useTimelineScope();
  const data = turn.data;
  const hint = useProgress(store, `p${String(data.turn_seq)}.turn`);
  const elapsed = useSeconds(data.started_ts_ms);
  const stopping = data.state === "stopping";
  const substate = data.substate;
  const line = stopping
    ? text.timeline.stopping
    : (hintLine(text, hint) ??
      (substate === undefined
        ? text.timeline.substates.waiting_model
        : substate === "waiting_model" && observed
          ? text.timeline.agentWorkingUnseen
          : text.timeline.substates[substate]));
  const waiting = substate === "waiting_approval" || substate === "waiting_question";
  const quiet = substate === "streaming" && !stopping;
  return (
    <p
      role="status"
      data-slot="turn-status"
      data-substate={substate}
      className="flex h-5 min-w-0 items-center gap-2 text-ui-caption"
    >
      <span
        className={cn(
          "truncate",
          quiet
            ? "sr-only"
            : waiting
              ? "font-medium text-foreground"
              : stopping
                ? "text-muted-foreground"
                : "ink-busy",
        )}
      >
        {line}
      </span>
      {elapsed < 4000 || waiting || quiet ? null : (
        <span className="text-ui-micro text-muted-foreground tabular-nums">
          {durationLabel(text, elapsed)}
        </span>
      )}
    </p>
  );
});

export const TurnFooter = memo(function TurnFooter({ turn }: { readonly turn: TurnRow }) {
  const text = useText();
  const { language } = useTimelineScope();
  const data = turn.data;
  if (data.state !== "ended") {
    return null;
  }
  const worked =
    data.started_ts_ms === undefined || data.ended_ts_ms === undefined
      ? null
      : data.ended_ts_ms - data.started_ts_ms;
  const usage = data.usage;
  const parts = [
    data.outcome === undefined || data.outcome === "completed"
      ? null
      : text.timeline.outcomes[data.outcome],
    data.outcome === "interrupted" && data.reason !== undefined
      ? text.timeline.reasons[data.reason]
      : null,
    data.outcome === "failed" ? errorText(data.error) : null,
    modelLabel(data),
    data.effort ?? null,
    worked === null || worked < 1000 ? null : text.timeline.elapsed(durationLabel(text, worked)),
    usage === undefined
      ? null
      : text.timeline.tokens(countLabel(language, usage.input_tokens + usage.output_tokens)),
    usage?.basis === "estimated" ? text.timeline.usageEstimated : null,
    data.ended_ts_ms === undefined ? null : clockLabel(language, data.ended_ts_ms),
  ].filter((part) => part !== null);
  return (
    <p
      data-slot="turn-footer"
      data-outcome={data.outcome}
      className={cn(
        "h-5 truncate text-ui-micro leading-5 tabular-nums",
        data.outcome === "failed" ? "text-destructive" : "text-muted-foreground/80",
      )}
    >
      {parts.join(" · ")}
    </p>
  );
});

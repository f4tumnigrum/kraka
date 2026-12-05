import { memo } from "react";
import type { Turn } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";

export const TurnEnd = memo(function TurnEnd({ turn }: { readonly turn: Turn }) {
  const text = useText();
  const round = turn.round;
  if (
    round.state === "finished" ||
    round.state === "uncertain" ||
    (round.state === "stopped" && turn.folded.length > 0)
  ) {
    return null;
  }
  const limit = round.limit;
  const head =
    limit !== null
      ? text.timeline.ends.limit
      : round.state === "stopped"
        ? text.timeline.stoppedPlain
        : round.state === "failed"
          ? text.timeline.ends.failed
          : round.state === "lost"
            ? text.timeline.ends.lost
            : round.state === "superseded"
              ? text.timeline.ends.superseded
              : round.state === "undelivered"
                ? text.timeline.ends.undelivered
                : text.timeline.ends.interrupted;
  const grave = limit === null && (round.state === "failed" || round.state === "lost");
  return (
    <p
      role={grave ? "alert" : "status"}
      data-slot="turn-end"
      data-state={round.state}
      className={cn(
        "min-w-0 text-ui-label [overflow-wrap:anywhere]",
        grave
          ? "text-destructive"
          : limit !== null
            ? "text-foreground/85"
            : "text-muted-foreground",
      )}
    >
      {limit !== null || round.failure === null ? head : `${head} · ${round.failure}`}
    </p>
  );
});

import { Copy, CornerLeftUp, GitFork } from "lucide-react";
import { memo } from "react";
import type { ThreadMessage, Turn } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { ActionButton, Stamp, actionsBar } from "./MessageActions";
import { useTimelineScope } from "./timeline-context";
import { clockLabel, countLabel, fullTime } from "./words";

export const AnswerMeta = memo(function AnswerMeta({
  turn,
  message,
}: {
  readonly turn: Turn;
  readonly message: ThreadMessage;
}) {
  const text = useText();
  const { platform, session, language, openThread, bringBack } = useTimelineScope();
  const usage = turn.round.usage;
  const at = turn.round.endedAt ?? message.at;
  const facts = [
    usage?.model ?? null,
    usage?.tokens === null || usage?.tokens === undefined
      ? null
      : text.timeline.tokens(countLabel(language, usage.tokens)),
  ].filter((part) => part !== null);
  return (
    <div data-slot="answer-meta" className={cn(actionsBar, "-ml-1.5")}>
      <ActionButton
        icon={Copy}
        label={text.timeline.copyMessage}
        onAct={() => platform.copyText(message.text)}
      />
      <ActionButton
        icon={GitFork}
        label={text.timeline.fork}
        onAct={() => session.fork(turn.round.id).then(openThread)}
      />
      {bringBack === null ? null : (
        <ActionButton
          icon={CornerLeftUp}
          label={text.timeline.agents.bringBack}
          confirms={false}
          onAct={() => {
            bringBack(message.text);
          }}
        />
      )}
      {at === null ? null : (
        <Stamp label={clockLabel(language, at)} title={fullTime(language, at)} />
      )}
      {facts.length === 0 ? null : (
        <span className="min-w-0 truncate px-1 text-ui-micro text-muted-foreground/80 tabular-nums">
          {facts.join(" · ")}
        </span>
      )}
    </div>
  );
});

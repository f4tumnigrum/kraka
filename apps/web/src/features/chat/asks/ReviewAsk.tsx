import { CircleCheckBig } from "lucide-react";
import type { Ask } from "@kraka/interface-core";
import { Button } from "../../../components/ui/button";
import { useText } from "../../../shared/i18n/text";
import { spanLabel } from "../timeline/words";
import { type AskFrame, AskNote, AskStrip, AskTitle, askPrimary, askQuiet } from "./AskStrip";

export function ReviewAsk({
  ask,
  frame,
  busy,
  onDismiss,
  onDone,
}: {
  readonly ask: Extract<Ask, { kind: "review" }>;
  readonly frame: AskFrame;
  readonly busy: boolean;
  readonly onDismiss: () => void;
  readonly onDone: () => void;
}) {
  const text = useText();
  const round = ask.round;
  const files = round.changes?.files ?? null;
  const span =
    round.startedAt === null || round.endedAt === null ? null : round.endedAt - round.startedAt;
  return (
    <AskStrip
      frame={frame}
      icon={CircleCheckBig}
      lead={
        <>
          <AskTitle>
            {round.changes === null
              ? text.asks.reviewPlain
              : files === null
                ? text.asks.kinds.review
                : text.timeline.changedFiles(files)}
          </AskTitle>
          {span === null || span < 1000 ? null : (
            <AskNote>{text.timeline.worked(spanLabel(text, span))}</AskNote>
          )}
        </>
      }
      actions={
        <>
          <Button
            variant="ghost"
            size="xs"
            className={askQuiet}
            disabled={busy}
            onClick={onDismiss}
          >
            {text.asks.dismiss}
          </Button>
          <Button size="xs" className={askPrimary} disabled={busy} onClick={onDone}>
            {text.asks.done}
          </Button>
        </>
      }
    />
  );
}

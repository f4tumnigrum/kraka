import { BatteryLow } from "lucide-react";
import type { Ask, Language } from "@kraka/interface-core";
import { Button } from "../../../components/ui/button";
import { useText } from "../../../shared/i18n/text";
import { clockLabel } from "../timeline/words";
import { type AskFrame, AskNote, AskStrip, AskTitle, askPrimary, askQuiet } from "./AskStrip";

export function LimitAsk({
  ask,
  frame,
  language,
  busy,
  onRetry,
  onRemind,
}: {
  readonly ask: Extract<Ask, { kind: "limit" }>;
  readonly frame: AskFrame;
  readonly language: Language;
  readonly busy: boolean;
  readonly onRetry: () => void;
  readonly onRemind: (until: number) => void;
}) {
  const text = useText();
  const resetAt = ask.round.limit?.resetAt ?? null;
  return (
    <AskStrip
      frame={frame}
      icon={BatteryLow}
      lead={
        <>
          <AskTitle>{text.asks.kinds.limit}</AskTitle>
          {resetAt === null ? null : (
            <AskNote>{text.asks.resets(clockLabel(language, resetAt))}</AskNote>
          )}
        </>
      }
      actions={
        <>
          {resetAt === null || resetAt <= Date.now() ? null : (
            <Button
              variant="ghost"
              size="xs"
              className={askQuiet}
              disabled={busy}
              onClick={() => {
                onRemind(resetAt);
              }}
            >
              {text.asks.remind}
            </Button>
          )}
          <Button size="xs" className={askPrimary} disabled={busy} onClick={onRetry}>
            {text.timeline.retry}
          </Button>
        </>
      }
    />
  );
}

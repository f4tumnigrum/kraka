import type { Ask } from "@kraka/interface-core";
import { CircleHelp } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { useText } from "../../../shared/i18n/text";
import { type AskFrame, AskNote, AskStrip, AskTitle, askPrimary } from "./AskStrip";

export function UncertainAsk({
  frame,
  busy,
  onResend,
}: {
  readonly ask: Extract<Ask, { kind: "uncertain" }>;
  readonly frame: AskFrame;
  readonly busy: boolean;
  readonly onResend: () => void;
}) {
  const text = useText();
  return (
    <AskStrip
      frame={frame}
      icon={CircleHelp}
      lead={
        <>
          <AskTitle>{text.timeline.ends.uncertain}</AskTitle>
          <AskNote>{text.asks.uncertainNote}</AskNote>
        </>
      }
      actions={
        <Button size="xs" className={askPrimary} disabled={busy} onClick={onResend}>
          {text.asks.sendAgain}
        </Button>
      }
    />
  );
}

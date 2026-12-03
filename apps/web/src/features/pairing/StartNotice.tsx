import { TriangleAlert } from "lucide-react";
import { Button } from "../../components/ui/button";
import type { PairingView } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { askPrimary, askQuiet } from "../chat/asks/AskStrip";

export function StartNotice({
  start,
  onRetry,
  onCopy,
}: {
  readonly start: NonNullable<PairingView["start"]>;
  readonly onRetry: () => void;
  readonly onCopy: (text: string) => void;
}) {
  const text = useText();
  if (start.phase === "starting") {
    return (
      <p
        role="status"
        data-testid="environment-start"
        data-phase="starting"
        className="mx-3 mt-3 w-fit px-3 py-2 text-ui-caption"
      >
        <span className="ink-busy">{text.pairing.troubles.reconnecting}</span>
      </p>
    );
  }
  const detail = start.detail;
  return (
    <div
      role="alert"
      data-testid="environment-start"
      data-phase="failed"
      className="mx-3 mt-3 flex items-center gap-3 rounded-lg bg-(--control) px-3 py-2 text-ui-body ring-1 ring-foreground/10"
    >
      <TriangleAlert className="size-4 shrink-0 text-foreground/55" aria-hidden />
      <p className="min-w-0 flex-1" title={detail ?? undefined}>
        {text.conn.startFailed}
      </p>
      {detail === null ? null : (
        <Button
          variant="ghost"
          size="xs"
          className={askQuiet}
          onClick={() => {
            onCopy(detail);
          }}
        >
          {text.conn.copyDetails}
        </Button>
      )}
      <Button size="xs" className={askPrimary} onClick={onRetry}>
        {text.pairing.retry}
      </Button>
    </div>
  );
}

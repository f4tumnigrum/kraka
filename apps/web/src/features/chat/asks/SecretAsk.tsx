import { KeyRound } from "lucide-react";
import { useState } from "react";
import type { Ask } from "@kraka/interface-core";
import { Button } from "../../../components/ui/button";
import { useText } from "../../../shared/i18n/text";
import { type AskFrame, AskNote, AskStrip, askPrimary, askQuiet } from "./AskStrip";

export function SecretAsk({
  ask,
  frame,
  busy,
  onSecret,
}: {
  readonly ask: Extract<Ask, { kind: "secret" }>;
  readonly frame: AskFrame;
  readonly busy: boolean;
  readonly onSecret: (secret: string | null) => void;
}) {
  const text = useText();
  const [secret, setSecret] = useState("");
  const body = ask.body;
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        if (secret !== "" && !busy) {
          onSecret(secret);
        }
      }}
    >
      <AskStrip
        frame={frame}
        icon={KeyRound}
        lead={
          <>
            <AskNote code>
              {body.purpose === null ? body.slot : `${body.slot} · ${body.purpose}`}
            </AskNote>
            <input
              type="password"
              value={secret}
              autoComplete="off"
              disabled={busy}
              aria-label={body.slot}
              className="h-7 min-w-24 flex-1 self-center rounded-lg bg-foreground/[0.05] px-2.5 font-mono text-code text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              onChange={(event) => {
                setSecret(event.target.value);
              }}
            />
          </>
        }
        actions={
          <>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className={askQuiet}
              disabled={busy}
              onClick={() => {
                onSecret(null);
              }}
            >
              {text.timeline.decline}
            </Button>
            <Button type="submit" size="xs" className={askPrimary} disabled={secret === "" || busy}>
              {text.timeline.saveSecret}
            </Button>
          </>
        }
      />
    </form>
  );
}

import { useState } from "react";
import type { Language, ReturnedSend } from "@kraka/interface-core";
import type { ThreadSession } from "../../../platform/contract";
import { explain } from "../../../shared/i18n/conversations";
import { useText } from "../../../shared/i18n/text";
import { Button } from "../../../components/ui/button";
import { askPrimary, askQuiet } from "../asks/AskStrip";
import { ComposerDrawer } from "./ComposerDrawer";

export function ReturnedNotice({
  returned,
  session,
  language,
  onRestore,
}: {
  readonly returned: readonly ReturnedSend[];
  readonly session: Pick<ThreadSession, "takeReturned">;
  readonly language: Language;
  readonly onRestore: (text: string) => void;
}) {
  const text = useText();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const first = returned[0];
  if (first === undefined) {
    return null;
  }
  const take = (restore: boolean): void => {
    setBusy(true);
    session.takeReturned(first.id).then(
      (draft) => {
        setBusy(false);
        setFailure(null);
        if (restore) {
          onRestore(draft);
        }
      },
      (error: unknown) => {
        setBusy(false);
        setFailure({ error });
      },
    );
  };
  return (
    <ComposerDrawer kind="returned" label={text.queue.returned}>
      <div
        role="status"
        data-slot="returned-input"
        className="flex h-8 min-w-0 items-center gap-2 pr-2 pl-3"
      >
        <span className="shrink-0 text-ui-caption font-medium text-foreground/85">
          {text.queue.returned}
        </span>
        <span className="min-w-0 flex-1 truncate text-ui-caption text-muted-foreground">
          {first.text}
        </span>
        {failure === null ? null : (
          <span role="alert" className="min-w-0 truncate text-ui-caption text-destructive">
            {explain(text, language, failure.error)}
          </span>
        )}
        <Button
          variant="ghost"
          size="xs"
          disabled={busy}
          className={askQuiet}
          onClick={() => {
            take(false);
          }}
        >
          {text.timeline.removeQueued}
        </Button>
        <Button
          size="xs"
          disabled={busy}
          className={askPrimary}
          onClick={() => {
            take(true);
          }}
        >
          {text.timeline.editQueued}
        </Button>
      </div>
    </ComposerDrawer>
  );
}

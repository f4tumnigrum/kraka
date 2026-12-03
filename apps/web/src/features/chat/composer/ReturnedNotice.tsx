import { useState } from "react";
import type { Language, ReturnedSend } from "@kraka/interface-core";
import type { ThreadSession } from "../../../platform/contract";
import { explain } from "../../../shared/i18n/conversations";
import { useText } from "../../../shared/i18n/text";
import { quietButton } from "../../repo/repo-chrome";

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
    <div
      role="status"
      data-slot="returned-input"
      className="flex min-w-0 flex-col gap-1 px-1 text-ui-caption text-muted-foreground"
    >
      <p>{text.queue.returned}</p>
      <p className="truncate text-foreground/80">{first.text}</p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={busy}
          className={quietButton}
          onClick={() => {
            take(true);
          }}
        >
          {text.timeline.editQueued}
        </button>
        <button
          type="button"
          disabled={busy}
          className={quietButton}
          onClick={() => {
            take(false);
          }}
        >
          {text.timeline.removeQueued}
        </button>
      </div>
      {failure === null ? null : (
        <p role="alert" className="text-destructive">
          {explain(text, language, failure.error)}
        </p>
      )}
    </div>
  );
}

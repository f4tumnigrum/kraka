import { useId, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../../components/ui/dialog";
import { Switch } from "../../../components/ui/switch";
import type { RevertMode } from "../../../platform/contract";
import { explain } from "../../../shared/i18n/conversations";
import { useText } from "../../../shared/i18n/text";
import { useTimelineScope } from "./timeline-context";

export function RevertDialog({
  open,
  later,
  files,
  onClose,
  onRevert,
}: {
  readonly open: boolean;
  readonly later: number;
  readonly files: boolean;
  readonly onClose: () => void;
  readonly onRevert: (mode: RevertMode) => Promise<void>;
}) {
  const text = useText();
  const { language } = useTimelineScope();
  const label = useId();
  const confirm = useRef<HTMLButtonElement>(null);
  const [undo, setUndo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const run = (): void => {
    setBusy(true);
    setFailure(null);
    onRevert(files && undo ? "both" : "dialogue").then(
      () => {
        setBusy(false);
        onClose();
      },
      (error: unknown) => {
        setBusy(false);
        setFailure({ error });
      },
    );
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) {
          onClose();
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        initialFocus={confirm}
        data-slot="revert-dialog"
        className="flex flex-col gap-3 rounded-xl p-3 shadow-xl sm:max-w-sm"
      >
        <div className="flex min-w-0 flex-col gap-1 px-3 pt-2 pb-1">
          <DialogTitle className="text-foreground">{text.timeline.revertTitle}</DialogTitle>
          <DialogDescription className="text-ui-label text-balance text-muted-foreground">
            {text.timeline.revertTurns(later)}
          </DialogDescription>
        </div>
        {files ? (
          <label
            htmlFor={label}
            data-slot="revert-files"
            className="flex min-w-0 cursor-default items-center gap-3 rounded-lg bg-foreground/[0.045] px-3 py-2.5"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-px">
              <span className="text-ui-label font-medium text-foreground">
                {text.timeline.revertFiles}
              </span>
              <span className="text-ui-caption text-muted-foreground [overflow-wrap:anywhere]">
                {text.timeline.revertFilesHint}
              </span>
            </span>
            <Switch id={label} checked={undo} disabled={busy} onCheckedChange={setUndo} />
          </label>
        ) : null}
        {failure === null ? null : (
          <p role="alert" className="px-3 text-ui-caption text-destructive">
            {explain(text, language, failure.error)}
          </p>
        )}
        <div className="flex min-w-0 items-center justify-end gap-1.5">
          <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>
            {text.timeline.cancel}
          </Button>
          <Button ref={confirm} size="sm" disabled={busy} data-slot="revert-confirm" onClick={run}>
            {text.timeline.editFromHere}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

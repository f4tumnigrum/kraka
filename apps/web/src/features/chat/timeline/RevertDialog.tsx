import { useState } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../../../components/ui/alert-dialog";
import { Button } from "../../../components/ui/button";
import type { RevertMode } from "../../../platform/contract";
import { useText } from "../../../shared/i18n/text";

export function RevertDialog({
  open,
  files,
  onClose,
  onRevert,
}: {
  readonly open: boolean;
  readonly files: boolean;
  readonly onClose: () => void;
  readonly onRevert: (mode: RevertMode) => Promise<void>;
}) {
  const text = useText();
  const [busy, setBusy] = useState(false);
  const run = (mode: RevertMode): void => {
    setBusy(true);
    onRevert(mode).then(
      () => {
        setBusy(false);
        onClose();
      },
      () => {
        setBusy(false);
      },
    );
  };
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{text.timeline.revertTitle}</AlertDialogTitle>
          <AlertDialogDescription>{text.timeline.revertBody}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{text.timeline.cancel}</AlertDialogCancel>
          {files ? (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                run("both");
              }}
            >
              {text.timeline.revertFiles}
            </Button>
          ) : null}
          <Button
            disabled={busy}
            onClick={() => {
              run("dialogue");
            }}
          >
            {files ? text.timeline.revertKeep : text.timeline.editFromHere}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

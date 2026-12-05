import { Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "../../design-system/dialogs";
import { useText } from "../../shared/i18n/text";
import type { ExecutorHelp } from "./executor-help";

export function ForgetExecutor({
  instanceId,
  name,
  help,
  open,
  onOpenChange,
}: {
  readonly instanceId: string;
  readonly name: string;
  readonly help: ExecutorHelp;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const text = useText();
  const words = text.executors;
  const [busy, setBusy] = useState(false);
  return (
    <ConfirmDialog
      open={open}
      icon={Trash2}
      title={words.forgetTitle(name)}
      description={words.forgetBody}
      cancel={words.cancel}
      confirm={words.forget}
      busy={busy}
      onOpenChange={onOpenChange}
      onConfirm={() => {
        setBusy(true);
        help.client
          .forget(instanceId)
          .catch(() => undefined)
          .finally(() => {
            setBusy(false);
            onOpenChange(false);
          });
      }}
    />
  );
}

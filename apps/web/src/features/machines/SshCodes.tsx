import type { AddDialog } from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { PairingCode } from "../pairing/PairingCode";

export function SshCodes({
  dialog,
}: {
  readonly dialog: Extract<AddDialog, { readonly stage: "comparing" }>;
}) {
  const t = useText().machines.adding;
  const differ = dialog.remote !== null && dialog.remote !== dialog.code;
  return (
    <div className="flex min-w-0 flex-col items-start gap-2 py-1" role="status">
      <p className="text-ui-body text-foreground">{t.compareSsh}</p>
      <div className="flex min-w-0 flex-wrap gap-x-8 gap-y-2" data-slot="ssh-codes">
        <div className="flex min-w-0 flex-col gap-1" data-side="here">
          <span className="text-ui-caption text-muted-foreground">{t.codeHere}</span>
          <PairingCode code={dialog.code} />
        </div>
        <div className="flex min-w-0 flex-col gap-1" data-side="there">
          <span className="truncate text-ui-caption text-muted-foreground">
            {t.codeThere(dialog.host)}
          </span>
          {dialog.remote === null ? (
            <p className="ink-busy text-ui-caption leading-[calc(var(--type-heading-size)*1.5)] text-muted-foreground">
              {t.readingCode}
            </p>
          ) : (
            <PairingCode code={dialog.remote} />
          )}
        </div>
      </div>
      {differ ? (
        <p role="alert" className="text-ui-caption text-destructive [overflow-wrap:anywhere]">
          {t.codesDiffer}
        </p>
      ) : dialog.approving ? (
        <p className="ink-busy text-ui-caption text-muted-foreground">{t.approving}</p>
      ) : null}
    </div>
  );
}

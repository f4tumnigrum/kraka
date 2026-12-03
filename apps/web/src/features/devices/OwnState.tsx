import type { Language } from "@kraka/interface-core";
import { Unlink } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { ConfirmDialog } from "../../design-system/dialogs";
import type { OwnDevice } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";

export function OwnState({
  own,
  language,
  onForget,
}: {
  readonly own: OwnDevice;
  readonly language: Language;
  readonly onForget: () => Promise<void>;
}) {
  const text = useText();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const renewal =
    own.keyExpiresAt === null
      ? text.devices.renews
      : text.devices.renewsOn(
          new Date(own.keyExpiresAt).toLocaleDateString(language === "zh" ? "zh-CN" : "en-US", {
            month: "short",
            day: "numeric",
          }),
        );
  return (
    <div data-slot="own-device" className="flex min-w-0 flex-col gap-1 px-2 py-1.5">
      <p className="min-w-0 truncate text-ui-label text-foreground">
        {text.devices.pairedAs(own.name)}
      </p>
      {own.renews ? <p className="text-ui-caption text-muted-foreground">{renewal}</p> : null}
      <div className="-ml-1.5 pt-1">
        <Button
          variant="ghost"
          size="xs"
          className={askQuiet}
          onClick={() => {
            setAsking(true);
          }}
        >
          {text.devices.forget}
        </Button>
      </div>
      <ConfirmDialog
        open={asking}
        icon={Unlink}
        title={text.devices.forgetTitle}
        description={text.devices.forgetBody}
        cancel={text.devices.cancel}
        confirm={text.devices.forget}
        busy={busy}
        onOpenChange={setAsking}
        onConfirm={() => {
          setBusy(true);
          onForget().finally(() => {
            setBusy(false);
            setAsking(false);
          });
        }}
      />
    </div>
  );
}

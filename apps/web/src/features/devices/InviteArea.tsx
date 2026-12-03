import { countdown } from "@kraka/interface-core";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import type { DeviceInvite, DevicesClient } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { askPrimary, askQuiet } from "../chat/asks/AskStrip";
import { CommandLine } from "../executors/CommandLine";
import { expiryWords } from "./device-words";
import { QrMark } from "./QrMark";
import { useTickingNow } from "./use-ticking-now";

export function InviteArea({
  invite,
  client,
  copy,
  onFailure,
}: {
  readonly invite: DeviceInvite | null;
  readonly client: Pick<DevicesClient, "invite" | "cancelInvite">;
  readonly copy: (text: string) => Promise<void>;
  readonly onFailure: (error: unknown) => void;
}) {
  const text = useText();
  const [busy, setBusy] = useState(false);
  const now = useTickingNow(1_000, invite !== null);
  const create = (): void => {
    setBusy(true);
    client
      .invite()
      .catch(onFailure)
      .finally(() => {
        setBusy(false);
      });
  };
  if (invite === null) {
    return (
      <div className="px-2 py-1">
        <Button size="xs" className={askPrimary} disabled={busy} onClick={create}>
          <span className={busy ? "ink-busy" : undefined}>{text.devices.connect}</span>
        </Button>
      </div>
    );
  }
  const expired = invite.expiresAt <= now;
  const left = countdown(now, invite.expiresAt);
  const spoken =
    left.unit === "expired"
      ? text.devices.expired
      : text.devices.expiresMinutes(left.unit === "minutes" ? left.value : 1);
  return (
    <div data-slot="invite" className="flex min-w-0 flex-col gap-2 px-2 py-1">
      {invite.link === null || expired ? null : (
        <div className="flex min-w-0 items-end gap-3">
          <QrMark value={invite.link} label={invite.link} />
          <p className="min-w-0 pb-1 text-ui-caption text-pretty text-muted-foreground">
            {text.devices.scan}
          </p>
        </div>
      )}
      {invite.link === null || expired ? null : <CommandLine command={invite.link} onCopy={copy} />}
      <span className="sr-only" aria-live="polite">
        {spoken}
      </span>
      <p
        className={cn(
          "text-ui-micro tabular-nums",
          expired ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {expired
          ? text.devices.expired
          : `${expiryWords(text, now, invite.expiresAt)} · ${
              invite.link === null ? text.devices.noAddress : text.devices.reachNotes[invite.reach]
            }`}
      </p>
      <div className="-ml-1.5 flex items-center gap-0.5">
        {expired ? (
          <Button size="xs" className={cn(askPrimary, "ml-1.5")} disabled={busy} onClick={create}>
            {text.devices.newInvite}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="xs"
          className={askQuiet}
          onClick={() => {
            client.cancelInvite(invite.id).catch(onFailure);
          }}
        >
          {text.devices.stopInvite}
        </Button>
      </div>
    </div>
  );
}

import { countdown } from "@kraka/interface-core";
import { cn } from "../../lib/utils";
import type { DeviceInvite } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { CommandLine } from "../executors/CommandLine";
import { expiryWords } from "./device-words";
import { QrMark } from "./QrMark";

const frame =
  "grid size-48 shrink-0 place-items-center rounded-xl bg-background ring-1 ring-foreground/8";

export function InviteCode({
  invite,
  now,
  copy,
}: {
  readonly invite: DeviceInvite | null;
  readonly now: number;
  readonly copy: (text: string) => Promise<void>;
}) {
  const text = useText();
  const expired = invite !== null && invite.expiresAt <= now;
  const link = invite === null || expired ? null : invite.link;
  const left = invite === null ? null : countdown(now, invite.expiresAt);
  const spoken =
    left === null
      ? ""
      : left.unit === "expired"
        ? text.devices.expired
        : text.devices.expiresMinutes(left.unit === "minutes" ? left.value : 1);
  return (
    <div
      data-slot="invite"
      aria-busy={invite === null || undefined}
      className="flex min-w-0 flex-col items-center gap-3 px-6 pt-1 pb-1"
    >
      {link !== null ? (
        <div className={frame}>
          <QrMark value={link} label={link} className="size-40" />
        </div>
      ) : (
        <div
          className={cn(
            frame,
            "bg-foreground/[0.035] px-6 text-center text-ui-caption text-pretty text-muted-foreground ring-0",
          )}
        >
          {invite === null ? null : expired ? text.devices.expired : text.devices.noAddress}
        </div>
      )}
      <div className="h-7 w-full max-w-80">
        {link === null ? null : <CommandLine command={link} onCopy={copy} />}
      </div>
      <span className="sr-only" aria-live="polite">
        {spoken}
      </span>
      <p className="min-h-4 text-center text-ui-micro text-pretty text-muted-foreground tabular-nums">
        {invite === null || expired
          ? null
          : `${expiryWords(text, now, invite.expiresAt)} · ${text.devices.reachNotes[invite.reach]}`}
      </p>
    </div>
  );
}

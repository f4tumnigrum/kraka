import { useId, useState } from "react";
import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { cn } from "../../lib/utils";
import type { TailscaleReach } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";
import { CommandLine } from "../executors/CommandLine";

export function ReachRow({
  reach,
  onSet,
  copy,
  open,
}: {
  readonly reach: TailscaleReach;
  readonly onSet: (on: boolean) => Promise<void>;
  readonly copy: (text: string) => Promise<void>;
  readonly open: (url: string) => void;
}) {
  const text = useText();
  const label = useId();
  const [busy, setBusy] = useState(false);
  const words = text.devices.reachStates[reach.state];
  const step =
    reach.missing === "install" || reach.missing === "signIn" || reach.missing === "certificates"
      ? text.devices.reachSteps[reach.missing]
      : null;
  return (
    <div
      data-slot="reach"
      data-state={reach.state}
      className="flex min-w-0 flex-col gap-1 px-2 py-1"
    >
      <div className="flex min-h-7 min-w-0 items-center gap-2">
        <span id={label} className="min-w-0 flex-1 truncate text-ui-label text-foreground">
          {text.devices.reach}
        </span>
        <span
          className={cn(
            "shrink-0 text-ui-micro",
            reach.state === "starting" ? "ink-busy" : "text-muted-foreground",
          )}
        >
          {words}
        </span>
        <Switch
          size="sm"
          aria-labelledby={label}
          checked={reach.state === "on" || reach.state === "starting"}
          disabled={busy || reach.state === "unavailable" || reach.state === "starting"}
          onCheckedChange={(on) => {
            setBusy(true);
            onSet(on)
              .catch(() => undefined)
              .finally(() => {
                setBusy(false);
              });
          }}
        />
      </div>
      {reach.state === "on" && reach.origin !== null ? (
        <p className="min-w-0 truncate text-ui-micro text-muted-foreground">
          {text.devices.reachAt(reach.origin.replace(/^https:\/\//, ""))}
        </p>
      ) : null}
      {reach.state === "unavailable" && step !== null && reach.url === null ? (
        <p className="text-ui-caption text-foreground">{step}</p>
      ) : null}
      {reach.state === "unavailable" && step === null && reach.detail !== null ? (
        <p className="text-ui-caption text-foreground">{reach.detail}</p>
      ) : null}
      {reach.state === "unavailable" && reach.command !== null ? (
        <CommandLine command={reach.command} onCopy={copy} />
      ) : null}
      {reach.state === "unavailable" && step !== null && reach.url !== null ? (
        <div className="-ml-1.5">
          <Button
            variant="ghost"
            size="xs"
            className={askQuiet}
            onClick={() => {
              if (reach.url !== null) open(reach.url);
            }}
          >
            {step}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

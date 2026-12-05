import { machineStatus } from "@kraka/interface-core";
import { useState } from "react";
import { useReadable } from "../../hooks/use-readable";
import type { Machine } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { machineName } from "./machine-name";

export function MachineLine({ machine }: { readonly machine: Machine }) {
  const text = useText();
  const connection = useReadable(machine.work.connection);
  const status = machineStatus(connection);
  const [updating, setUpdating] = useState(false);
  const name = machineName(text, machine);
  if (status === "online" || status === "unpaired") return null;
  const { update } = machine;
  return (
    <p
      role="status"
      data-slot="machine-line"
      className="mx-auto flex w-full max-w-(--chat-width) min-w-0 items-center gap-2 px-3 pb-1.5 text-ui-caption text-muted-foreground"
    >
      <span className="min-w-0 truncate">
        {status === "outdated"
          ? text.machines.composerOutdated(name)
          : text.machines.composerOffline(name)}
      </span>
      {status === "outdated" && update !== null ? (
        <button
          type="button"
          disabled={updating}
          className="shrink-0 rounded-sm font-medium text-foreground outline-none transition-opacity duration-100 hover:opacity-70 focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50"
          onClick={() => {
            setUpdating(true);
            update().finally(() => {
              setUpdating(false);
            });
          }}
        >
          {text.machines.update}
        </button>
      ) : null}
    </p>
  );
}

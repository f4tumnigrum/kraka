import { shortIdentity } from "@kraka/interface-core";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { useReadable } from "../../hooks/use-readable";
import type { Platform } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { AddMachineDialog } from "./AddMachineDialog";
import { knownMachineIds } from "./machine-world";

export function MissingMachine({
  id,
  platform,
}: {
  readonly id: string;
  readonly platform: Pick<Platform, "kind" | "machines">;
}) {
  const text = useText();
  const machines = useReadable(platform.machines.list);
  const [adding, setAdding] = useState(false);
  return (
    <div
      className="page-viewport flex flex-col items-center justify-center px-4 pb-[6vh]"
      data-testid="missing-machine"
    >
      <h1 className="text-center text-[calc(var(--type-heading-size)*1.4)] leading-[1.25] font-normal text-balance text-foreground">
        {text.machines.missingTitle}
      </h1>
      <p className="mt-2 text-ui-caption text-muted-foreground tabular-nums">
        {text.machines.missingId(shortIdentity(id, 6))}
      </p>
      <Button
        className="mt-5"
        size="sm"
        onClick={() => {
          setAdding(true);
        }}
      >
        {text.machines.add}
      </Button>
      <AddMachineDialog
        open={adding}
        machines={platform.machines}
        source={platform.machines.source}
        known={knownMachineIds(machines)}
        onOpenChange={setAdding}
      />
    </div>
  );
}

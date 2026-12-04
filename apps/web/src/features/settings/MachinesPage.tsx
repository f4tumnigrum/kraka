import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { sheet } from "../../design-system/controls";
import { ConfirmDialog } from "../../design-system/dialogs";
import { useReadable } from "../../hooks/use-readable";
import type { Machine, Platform } from "../../platform/contract";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { AddMachineDialog } from "../machines/AddMachineDialog";
import { knownMachineIds, type MachineWorld } from "../machines/machine-world";
import { machineName } from "../machines/machine-name";
import { MachineRow } from "../machines/MachineRow";
import { SettingsHeader } from "./SettingsHeader";

export type MachinesHost = Pick<Platform, "kind" | "language" | "machines">;

export function MachinesPage({
  platform,
  world,
}: {
  readonly platform: MachinesHost;
  readonly world: Pick<MachineWorld, "states">;
}) {
  const text = useText();
  const { language } = useReadable(platform.language);
  const machines = useReadable(platform.machines.list);
  const states = useReadable(world.states);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Machine | null>(null);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const attempt = (work: Promise<void>): Promise<void> =>
    work.then(
      () => {
        setFailure(null);
      },
      (error: unknown) => {
        setFailure({ error });
        throw error;
      },
    );
  return (
    <>
      <SettingsHeader
        title={text.settings.machines}
        description={text.machines.description}
        action={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={text.machines.add}
            title={text.machines.add}
            data-slot="add-machine"
            onClick={() => {
              setAdding(true);
            }}
          >
            <Plus />
          </Button>
        }
      />
      <div className="rounded-xl bg-(--section) p-[3px] ring-1 ring-(--section-edge)">
        <div className={sheet}>
          <ul
            aria-label={text.machines.list}
            className="flex min-w-0 flex-col px-1 py-1.5"
            data-slot="machines"
          >
            {states.map((state) => (
              <MachineRow
                key={state.machine.id}
                state={state}
                onRename={(name) => attempt(platform.machines.rename(state.machine.id, name))}
                onUpdate={
                  state.status === "outdated" && state.machine.update !== null
                    ? () => {
                        attempt(state.machine.update?.() ?? Promise.resolve()).catch(
                          () => undefined,
                        );
                      }
                    : null
                }
                onRemove={() => {
                  setRemoving(state.machine);
                }}
              />
            ))}
          </ul>
          {failure === null ? null : (
            <p role="alert" className="px-3 pb-2 text-ui-caption text-destructive">
              {explain(text, language, failure.error)}
            </p>
          )}
        </div>
      </div>
      <AddMachineDialog
        open={adding}
        machines={platform.machines}
        source={platform.machines.source}
        known={knownMachineIds(machines)}
        onOpenChange={setAdding}
      />
      <ConfirmDialog
        open={removing !== null}
        icon={Trash2}
        title={removing === null ? "" : text.machines.removeTitle(machineName(text, removing))}
        description={text.machines.removeBody}
        cancel={text.machines.cancel}
        confirm={text.machines.remove}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        onConfirm={() => {
          if (removing !== null)
            attempt(platform.machines.remove(removing.id)).catch(() => undefined);
          setRemoving(null);
        }}
      />
    </>
  );
}

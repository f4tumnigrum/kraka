import { Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "../../design-system/dialogs";
import { useReadable } from "../../hooks/use-readable";
import { navigate } from "../../navigation/route";
import type { Platform } from "../../platform/contract";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { SettingsBack } from "../settings/SettingsBack";
import { bind } from "./bind";
import { MachineAccess } from "./MachineAccess";
import type { MachineWorld } from "./machine-world";
import { MachineMoreMenu } from "./MachineMoreMenu";
import { MachineNameField } from "./MachineNameField";
import { machineFacts, machineName } from "./machine-name";
import { MissingMachine } from "./MissingMachine";
import { resolveMachine } from "./resolve-machine";

export function MachineDetail({
  id,
  platform,
  world,
}: {
  readonly id: string;
  readonly platform: Platform;
  readonly world: Pick<MachineWorld, "list" | "states">;
}) {
  const text = useText();
  const { language } = useReadable(platform.language);
  const machines = useReadable(world.list);
  const states = useReadable(world.states);
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const back = (): void => {
    navigate({ kind: "settings", page: "machines" });
  };
  const localStatus = states.find((state) => state.machine.local)?.status ?? null;
  const found = resolveMachine(machines, id, localStatus);
  if (found.kind === "missing") return <MissingMachine id={found.id} platform={platform} />;
  const state =
    found.kind === "machine"
      ? states.find((known) => known.machine.id === found.machine.id)
      : undefined;
  if (state === undefined) return <SettingsBack label={text.settings.machines} onBack={back} />;
  const { machine, status } = state;
  const name = machineName(text, machine);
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
  const update = machine.update;
  return (
    <div
      data-slot="machine-detail"
      data-machine={machine.id}
      data-status={status}
      className="flex min-w-0 flex-col gap-3"
    >
      <SettingsBack label={text.settings.machines} onBack={back} />
      <header className="mb-2 flex min-w-0 items-start gap-3 px-1">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {editing ? (
            <MachineNameField
              machine={machine}
              className="text-heading"
              onRename={(next) => attempt(platform.machines.rename(machine.id, next))}
              onDone={() => {
                setEditing(false);
              }}
            />
          ) : (
            <h1 className="min-w-0 truncate text-heading">{name}</h1>
          )}
          <p className="min-w-0 truncate text-ui-caption text-muted-foreground">
            {machineFacts(text, state)}
          </p>
          {failure === null ? null : (
            <p role="alert" className="text-ui-caption text-destructive">
              {explain(text, language, failure.error)}
            </p>
          )}
        </div>
        <MachineMoreMenu
          name={name}
          shown
          removable={!machine.local}
          onRename={() => {
            setEditing(true);
          }}
          onUpdate={
            status === "outdated" && update !== null
              ? () => {
                  attempt(update()).catch(() => undefined);
                }
              : null
          }
          onRemove={() => {
            setRemoving(true);
          }}
        />
      </header>
      {status === "online" ? <MachineAccess platform={bind(platform, machine)} /> : null}
      <ConfirmDialog
        open={removing}
        icon={Trash2}
        title={text.machines.removeTitle(name)}
        description={text.machines.removeBody}
        cancel={text.machines.cancel}
        confirm={text.machines.remove}
        onOpenChange={setRemoving}
        onConfirm={() => {
          setRemoving(false);
          attempt(platform.machines.remove(machine.id)).then(back, () => undefined);
        }}
      />
    </div>
  );
}

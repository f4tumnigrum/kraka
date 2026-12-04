import type { MachinePage } from "@kraka/interface-core";
import { ChoiceSelect } from "../../design-system/controls";
import { navigate } from "../../navigation/route";
import { useText } from "../../shared/i18n/text";
import type { MachineState } from "./machine-world";
import { machineName } from "./machine-name";

export function MachineSwitch({
  states,
  current,
  page,
}: {
  readonly states: readonly MachineState[];
  readonly current: string;
  readonly page: MachinePage;
}) {
  const text = useText();
  return (
    <div className="flex min-w-0" data-slot="machine-switch">
      <ChoiceSelect
        className="max-w-64"
        label={text.machines.list}
        value={current}
        options={states.map(({ machine, status }) => ({
          value: machine.id,
          label:
            status === "online"
              ? machineName(text, machine)
              : `${machineName(text, machine)} · ${text.machines.offline}`,
        }))}
        onValueChange={(machine) => {
          navigate({ kind: "settings", page, machine });
        }}
      />
    </div>
  );
}

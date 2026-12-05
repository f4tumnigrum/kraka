import type { ExecutorInstance } from "@kraka/interface-core";
import { Settings2 } from "lucide-react";
import { ControlRow, Section } from "../../design-system/controls";
import { useText } from "../../shared/i18n/text";
import { EditField } from "./EditField";
import type { ExecutorHelp } from "./executor-help";
import { ExecutorSwitch } from "./ExecutorSwitch";
import type { ExecutorEdit } from "./use-executor-edit";

export function ExecutorBasics({
  instance,
  help,
  edit,
}: {
  readonly instance: ExecutorInstance;
  readonly help: ExecutorHelp;
  readonly edit: ExecutorEdit;
}) {
  const text = useText();
  const words = text.executors;
  const failure = edit.failed("name");
  return (
    <Section icon={Settings2} title={text.settings.general} data-section="basics">
      <ControlRow
        title={words.name}
        description={
          failure === null ? undefined : <span className="text-destructive">{failure}</span>
        }
        control={
          <EditField
            label={words.name}
            value={instance.name}
            placeholder={words.name}
            allowed={edit.allowed}
            onCommit={(name) =>
              name === "" ? Promise.resolve(false) : edit.apply("name", { name })
            }
          />
        }
      />
      {instance.detail.canDisable && help.owner ? (
        <ControlRow
          title={words.enabled}
          control={<ExecutorSwitch instance={instance} help={help} />}
        />
      ) : null}
    </Section>
  );
}

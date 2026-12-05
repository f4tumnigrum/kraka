import type { ExecutorInstance } from "@kraka/interface-core";
import { Switch } from "../../components/ui/switch";
import { useText } from "../../shared/i18n/text";
import type { ExecutorHelp } from "./executor-help";

export function ExecutorSwitch({
  instance,
  help,
}: {
  readonly instance: ExecutorInstance;
  readonly help: ExecutorHelp;
}) {
  const text = useText();
  if (!instance.detail.canDisable || !help.owner) {
    return <span />;
  }
  return (
    <Switch
      size="sm"
      aria-label={instance.enabled ? text.executors.turnOff : text.executors.turnOn}
      checked={instance.enabled}
      className="justify-self-end"
      onCheckedChange={(on) => {
        help.client.setEnabled(instance.id, on).catch(() => undefined);
      }}
    />
  );
}

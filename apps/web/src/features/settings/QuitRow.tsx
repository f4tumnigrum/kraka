import { ControlRow, Segmented } from "../../design-system/controls";
import { useReadable } from "../../hooks/use-readable";
import type { QuitChoice, QuitSetting } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";

const choices: readonly QuitChoice[] = ["ask", "keep", "stop"];

export function QuitRow({ quit }: { readonly quit: QuitSetting }) {
  const text = useText();
  const choice = useReadable(quit.choice);
  return (
    <ControlRow
      anchor="general.quit"
      title={text.desk.quitChoice}
      control={
        <Segmented
          label={text.desk.quitChoice}
          value={choice}
          options={choices.map((value) => ({ value, label: text.desk.quitChoices[value] }))}
          onValueChange={(next) => {
            quit.set(next).catch(() => undefined);
          }}
        />
      }
    />
  );
}

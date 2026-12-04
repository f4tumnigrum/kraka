import { MessageSquareDashed } from "lucide-react";
import type { ReactElement } from "react";
import { type FolderSuggestion, type Language, machineKey } from "@kraka/interface-core";
import { useReadable } from "../../../hooks/use-readable";
import type { Machine } from "../../../platform/contract";
import { useText } from "../../../shared/i18n/text";
import type { MachineWorld } from "../../machines/machine-world";
import { type PickerHost, ProjectPicker } from "../../projects/ProjectPicker";

export function ProjectMenu({
  platform,
  world,
  machine,
  language,
  project,
  trigger,
  onProject,
  onScratch,
  folder,
  onFolder,
}: {
  readonly folder: string | null;
  readonly onFolder: (suggestion: FolderSuggestion) => void;
  readonly platform: PickerHost;
  readonly world: MachineWorld;
  readonly machine: Machine;
  readonly language: Language;
  readonly project: string | null;
  readonly trigger: ReactElement;
  readonly onProject: (machine: string, project: string) => void;
  readonly onScratch: () => void;
}) {
  const text = useText();
  const catalog = useReadable(machine.work.catalog);
  const unfiled = catalog.projects.some((known) => known.scratch && known.id === project);
  return (
    <ProjectPicker
      trigger={trigger}
      label={text.start.project}
      world={world}
      home={machine}
      selected={project === null ? null : machineKey(machine.id, project)}
      platform={platform}
      language={language}
      onPick={onProject}
      folders={{ selected: folder, onFolder }}
      lead={[
        {
          key: "scratch",
          icon: MessageSquareDashed,
          label: text.list.noProject,
          checked: unfiled,
          onPick: onScratch,
        },
      ]}
    />
  );
}

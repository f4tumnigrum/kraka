import { MessageSquareDashed } from "lucide-react";
import type { ReactElement } from "react";
import type { Catalog, FolderSuggestion, Language } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { type PickerHost, ProjectPicker } from "../../projects/ProjectPicker";

export function ProjectMenu({
  platform,
  language,
  catalog,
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
  readonly language: Language;
  readonly catalog: Catalog;
  readonly project: string | null;
  readonly trigger: ReactElement;
  readonly onProject: (project: string) => void;
  readonly onScratch: () => void;
}) {
  const text = useText();
  const unfiled = catalog.projects.some((known) => known.scratch && known.id === project);
  return (
    <ProjectPicker
      trigger={trigger}
      label={text.start.project}
      catalog={catalog}
      selected={project}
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

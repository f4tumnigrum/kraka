import type { Catalog, Language } from "@kraka/interface-core";
import { Layers, ListFilter } from "lucide-react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { Tip } from "../conversations/sidebar/Tip";
import { type PickerHost, ProjectPicker } from "../projects/ProjectPicker";

export function ScopePicker({
  platform,
  language,
  catalog,
  scope,
  onScope,
  onPending,
}: {
  readonly platform: PickerHost;
  readonly language: Language;
  readonly catalog: Catalog;
  readonly scope: string | null;
  readonly onScope: (scope: string | null) => void;
  readonly onPending: (creationId: string) => void;
}) {
  const text = useText();
  const known = (id: string): boolean => catalog.projects.some((project) => project.id === id);
  return (
    <ProjectPicker
      label={text.threads.scope}
      align="end"
      catalog={catalog}
      selected={scope}
      platform={platform}
      language={language}
      onPick={(id) => {
        if (known(id)) onScope(id);
        else onPending(id);
      }}
      onRemoved={(id) => {
        if (id === scope) onScope(null);
      }}
      lead={[
        {
          key: "all",
          icon: Layers,
          label: text.threads.scopeAll,
          checked: scope === null,
          onPick: () => {
            onScope(null);
          },
        },
      ]}
      wrap={(trigger) => <Tip label={text.threads.scope}>{trigger}</Tip>}
      trigger={
        <Button
          variant="sidebar"
          size="icon-sm"
          aria-label={text.threads.scope}
          className={cn(scope !== null && "bg-(--sidebar-selected) text-sidebar-foreground")}
        >
          <ListFilter className="size-4 stroke-[1.6]" />
        </Button>
      }
    />
  );
}

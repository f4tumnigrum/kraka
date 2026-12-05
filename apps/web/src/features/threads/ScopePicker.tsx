import { type Language, machineKey } from "@kraka/interface-core";
import { Layers, ListFilter } from "lucide-react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import type { Machine } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { Tip } from "../conversations/sidebar/Tip";
import type { MachineWorld } from "../machines/machine-world";
import { type PickerHost, ProjectPicker } from "../projects/ProjectPicker";

export function ScopePicker({
  platform,
  world,
  home,
  language,
  scope,
  onScope,
  onPending,
}: {
  readonly platform: PickerHost;
  readonly world: MachineWorld;
  readonly home: Machine;
  readonly language: Language;
  readonly scope: string | null;
  readonly onScope: (scope: string | null) => void;
  readonly onPending: (machine: string, creationId: string) => void;
}) {
  const text = useText();
  const known = (machine: string, id: string): boolean =>
    world.catalogs
      .get()
      .some(
        (entry) =>
          entry.machine.id === machine &&
          entry.catalog.projects.some((project) => project.id === id),
      );
  return (
    <ProjectPicker
      label={text.threads.scope}
      align="end"
      world={world}
      home={home}
      selected={scope}
      platform={platform}
      language={language}
      onPick={(machine, id) => {
        if (known(machine, id)) onScope(machineKey(machine, id));
        else onPending(machine, id);
      }}
      onRemoved={(machine, id) => {
        if (machineKey(machine, id) === scope) onScope(null);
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

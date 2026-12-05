import {
  type FolderSuggestion,
  type Language,
  type WorkProject,
  lastSegmentOf,
  machineKey,
} from "@kraka/interface-core";
import { Folder, FolderDown, FolderPlus, type LucideIcon } from "lucide-react";
import { type ReactElement, type ReactNode, useCallback, useState } from "react";
import { MenuSurface } from "../../components/ui/menu-surface";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { useReadable } from "../../hooks/use-readable";
import { rove } from "../../lib/roving";
import { cn } from "../../lib/utils";
import type { Machine, Platform } from "../../platform/contract";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { menuItem } from "../repo/repo-chrome";
import { creationLabel, creationName } from "./creation-label";
import { useProjectPalette } from "./project-palette-context";
import { ProjectMoreMenu } from "./ProjectMoreMenu";
import { ProjectPickerRow } from "./ProjectPickerRow";
import { ProjectRenameRow } from "./ProjectRenameRow";
import { RemoveProjectDialog } from "./RemoveProjectDialog";
import { SuggestionRow } from "./SuggestionRow";
import { useRecentFolders } from "./use-recent-folders";
import type { MachineWorld } from "../machines/machine-world";
import { machineName } from "../machines/machine-name";

export interface PickerLead {
  readonly key: string;
  readonly icon: LucideIcon;
  readonly label: string;
  readonly checked: boolean;
  readonly onPick: () => void;
}

export type PickerHost = Pick<Platform, "copyText">;

interface Removing {
  readonly machine: Machine;
  readonly project: WorkProject;
}

export function ProjectPicker({
  trigger,
  wrap,
  label,
  align = "center",
  world,
  home,
  selected,
  lead = [],
  platform,
  language,
  onPick,
  onRemoved,
  folders,
}: {
  readonly folders?: {
    readonly selected: string | null;
    readonly onFolder: (suggestion: FolderSuggestion) => void;
  };
  readonly trigger: ReactElement;
  readonly wrap?: (trigger: ReactElement) => ReactNode;
  readonly label: string;
  readonly align?: "start" | "center" | "end";
  readonly world: Pick<MachineWorld, "catalogs" | "states" | "creations" | "access">;
  readonly home: Machine;
  readonly selected: string | null;
  readonly lead?: readonly PickerLead[];
  readonly platform: PickerHost;
  readonly language: Language;
  readonly onPick: (machine: string, projectId: string) => void;
  readonly onRemoved?: (machine: string, projectId: string) => void;
}) {
  const text = useText();
  const palette = useProjectPalette();
  const catalogs = useReadable(world.catalogs);
  const states = useReadable(world.states);
  const creations = useReadable(world.creations);
  const access = useReadable(world.access);
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Removing | null>(null);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const many = catalogs.length > 1;
  const trailingOf = (machine: Machine): string | undefined => {
    if (!many) return undefined;
    const online = states.find((state) => state.machine.id === machine.id)?.status === "online";
    const name = machineName(text, machine);
    return online ? name : `${name} · ${text.machines.offline}`;
  };
  const quietOf = (machine: Machine): boolean =>
    many && states.find((state) => state.machine.id === machine.id)?.status !== "online";
  const projects = catalogs.flatMap(({ machine, catalog }) =>
    catalog.projects
      .filter((project) => !project.scratch)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((project) => ({ key: machineKey(machine.id, project.id), machine, project })),
  );
  const pending = creations.flatMap(({ machine, creations: held }) =>
    held
      .filter((creation) => creation.state.kind !== "done")
      .map((creation) => ({ key: machineKey(machine.id, creation.id), machine, creation })),
  );
  const manages = (machine: Machine): boolean =>
    access.find((entry) => entry.machine.id === machine.id)?.access.manage === true;
  const homeCatalog = catalogs.find((entry) => entry.machine.id === home.id)?.catalog;
  const suggestions = useRecentFolders(
    home.work.projects,
    homeCatalog?.projects ?? [],
    open && folders !== undefined,
  ).slice(0, 5);
  const [now, setNow] = useState(0);
  const fail = useCallback((error: unknown) => {
    setFailure({ error });
    setOpen(true);
  }, []);
  const closeRemoval = useCallback(() => {
    setRemoving(null);
  }, []);
  const choose = (run: () => void): void => {
    setOpen(false);
    run();
  };
  const folderOf = (project: WorkProject): string =>
    project.root === null
      ? project.name
      : lastSegmentOf(project.root, project.root.includes("\\") ? "\\" : "/");

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setRenaming(null);
          if (next) {
            setFailure(null);
            setNow(Date.now());
          }
        }}
      >
        {wrap === undefined ? (
          <PopoverTrigger render={trigger} />
        ) : (
          wrap(<PopoverTrigger render={trigger} />)
        )}
        <PopoverContent
          render={<MenuSurface />}
          side="bottom"
          align={align}
          sideOffset={4}
          aria-label={label}
          className="w-auto max-w-80 min-w-56 gap-0 text-foreground"
        >
          <div className="flex min-w-0 flex-col gap-px" onKeyDownCapture={rove}>
            {lead.map((row) => (
              <ProjectPickerRow
                key={row.key}
                icon={row.icon}
                label={row.label}
                checked={row.checked}
                onPick={() => {
                  choose(row.onPick);
                }}
              />
            ))}
            {projects.map(({ key, machine, project }) =>
              renaming === key ? (
                <ProjectRenameRow
                  key={key}
                  project={project}
                  folder={folderOf(project)}
                  onCancel={() => {
                    setRenaming(null);
                  }}
                  onSave={(name) => {
                    setRenaming(null);
                    machine.work.projects.rename(project.id, name).catch(fail);
                  }}
                />
              ) : (
                <ProjectPickerRow
                  key={key}
                  icon={Folder}
                  label={project.name}
                  trailing={trailingOf(machine)}
                  quiet={quietOf(machine)}
                  checked={key === selected}
                  onPick={() => {
                    choose(() => {
                      onPick(machine.id, project.id);
                    });
                  }}
                  more={
                    manages(machine) ? (
                      <ProjectMoreMenu
                        name={project.name}
                        path={project.root}
                        onRename={() => {
                          setRenaming(key);
                        }}
                        onCopy={() => {
                          if (project.root !== null) platform.copyText(project.root).catch(fail);
                        }}
                        onRemove={() => {
                          setOpen(false);
                          setRemoving({ machine, project });
                        }}
                      />
                    ) : undefined
                  }
                />
              ),
            )}
            {pending.map(({ key, machine, creation }) => (
              <ProjectPickerRow
                key={key}
                icon={FolderDown}
                label={creationName(text, creation)}
                trailing={creationLabel(text, creation)}
                checked={key === selected}
                onPick={() => {
                  choose(() => {
                    onPick(machine.id, creation.id);
                  });
                }}
              />
            ))}
            {folders === undefined || suggestions.length === 0 ? null : (
              <>
                <p className="px-2 pt-1.5 pb-0.5 text-ui-micro font-medium text-muted-foreground">
                  {text.recent.title}
                </p>
                {suggestions.map((suggestion) => (
                  <SuggestionRow
                    key={suggestion.path}
                    suggestion={suggestion}
                    language={language}
                    now={now}
                    checked={folders.selected === suggestion.path}
                    onPick={() => {
                      choose(() => {
                        folders.onFolder(suggestion);
                      });
                    }}
                  />
                ))}
              </>
            )}
            <button
              type="button"
              data-item
              disabled={palette.block !== null}
              className={cn(menuItem, "text-foreground")}
              onClick={() => {
                choose(() => {
                  palette.open();
                });
              }}
            >
              <FolderPlus
                aria-hidden
                className="size-3.5 shrink-0 stroke-[1.8] text-muted-foreground"
              />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span>{text.list.addProject}</span>
                {palette.block === null ? null : (
                  <span className="text-ui-micro text-muted-foreground">{palette.block}</span>
                )}
              </span>
            </button>
            {failure === null ? null : (
              <p role="alert" className="px-2 py-1 text-ui-micro text-destructive">
                {explain(text, language, failure.error)}
              </p>
            )}
          </div>
        </PopoverContent>
      </Popover>
      <RemoveProjectDialog
        project={removing?.project ?? null}
        projects={removing?.machine.work.projects ?? home.work.projects}
        onClose={closeRemoval}
        onFailure={fail}
        onRemoved={(projectId) => {
          if (removing !== null) onRemoved?.(removing.machine.id, projectId);
        }}
      />
    </>
  );
}

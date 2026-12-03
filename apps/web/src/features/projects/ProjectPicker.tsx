import {
  type Catalog,
  type FolderSuggestion,
  type Language,
  type WorkProject,
  lastSegmentOf,
} from "@kraka/interface-core";
import { Folder, FolderDown, FolderPlus, type LucideIcon } from "lucide-react";
import { type ReactElement, type ReactNode, useCallback, useState } from "react";
import { MenuSurface } from "../../components/ui/menu-surface";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { useReadable } from "../../hooks/use-readable";
import { rove } from "../../lib/roving";
import { cn } from "../../lib/utils";
import type { Platform, WorkAccess } from "../../platform/contract";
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

export interface PickerLead {
  readonly key: string;
  readonly icon: LucideIcon;
  readonly label: string;
  readonly checked: boolean;
  readonly onPick: () => void;
}

export type PickerHost = Pick<Platform, "copyText"> & WorkAccess<"projects">;

export function ProjectPicker({
  trigger,
  wrap,
  label,
  align = "center",
  catalog,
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
  readonly catalog: Catalog;
  readonly selected: string | null;
  readonly lead?: readonly PickerLead[];
  readonly platform: PickerHost;
  readonly language: Language;
  readonly onPick: (projectId: string) => void;
  readonly onRemoved?: (projectId: string) => void;
}) {
  const text = useText();
  const palette = useProjectPalette();
  const access = useReadable(platform.work.projects.access);
  const creations = useReadable(platform.work.projects.creations);
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<WorkProject | null>(null);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const projects = catalog.projects
    .filter((project) => !project.scratch)
    .sort((a, b) => a.name.localeCompare(b.name));
  const pending = creations.filter((creation) => creation.state.kind !== "done");
  const suggestions = useRecentFolders(
    platform.work.projects,
    catalog.projects,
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
            {projects.map((project) =>
              renaming === project.id ? (
                <ProjectRenameRow
                  key={project.id}
                  project={project}
                  folder={folderOf(project)}
                  onCancel={() => {
                    setRenaming(null);
                  }}
                  onSave={(name) => {
                    setRenaming(null);
                    platform.work.projects.rename(project.id, name).catch(fail);
                  }}
                />
              ) : (
                <ProjectPickerRow
                  key={project.id}
                  icon={Folder}
                  label={project.name}
                  checked={project.id === selected}
                  onPick={() => {
                    choose(() => {
                      onPick(project.id);
                    });
                  }}
                  more={
                    access.manage ? (
                      <ProjectMoreMenu
                        name={project.name}
                        path={project.root}
                        onRename={() => {
                          setRenaming(project.id);
                        }}
                        onCopy={() => {
                          if (project.root !== null) platform.copyText(project.root).catch(fail);
                        }}
                        onRemove={() => {
                          setOpen(false);
                          setRemoving(project);
                        }}
                      />
                    ) : undefined
                  }
                />
              ),
            )}
            {pending.map((creation) => (
              <ProjectPickerRow
                key={creation.id}
                icon={FolderDown}
                label={creationName(text, creation)}
                trailing={creationLabel(text, creation)}
                checked={creation.id === selected}
                onPick={() => {
                  choose(() => {
                    onPick(creation.id);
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
        project={removing}
        projects={platform.work.projects}
        onClose={closeRemoval}
        onFailure={fail}
        onRemoved={(projectId) => {
          onRemoved?.(projectId);
        }}
      />
    </>
  );
}

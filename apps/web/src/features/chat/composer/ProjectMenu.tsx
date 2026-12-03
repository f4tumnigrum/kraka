import { Check, Folder, FolderPlus, MessageSquareDashed } from "lucide-react";
import { useState, type ReactElement } from "react";
import type { Catalog } from "@kraka/interface-core";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { useReadable } from "../../../hooks/use-readable";
import type { Platform, WorkAccess } from "../../../platform/contract";
import { explain } from "../../../shared/i18n/conversations";
import { useText } from "../../../shared/i18n/text";
import { AddProjectDialog } from "../../../shared/projects/AddProjectDialog";

type ProjectMenuHost = Pick<Platform, "language"> & WorkAccess<"addProject">;

export function ProjectMenu({
  platform,
  catalog,
  project,
  canAdd,
  trigger,
  onProject,
  onScratch,
}: {
  readonly platform: ProjectMenuHost;
  readonly catalog: Catalog;
  readonly project: string | null;
  readonly canAdd: boolean;
  readonly trigger: ReactElement;
  readonly onProject: (project: string) => void;
  readonly onScratch: () => void;
}) {
  const text = useText();
  const { language } = useReadable(platform.language);
  const [adding, setAdding] = useState(false);
  const projects = catalog.projects.filter((known) => !known.scratch);
  const unfiled = catalog.projects.some((known) => known.scratch && known.id === project);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={trigger} />
        <DropdownMenuContent align="center" className="w-auto max-w-80 min-w-56">
          {projects.length === 0 ? null : (
            <DropdownMenuGroup>
              {projects.map((known) => (
                <DropdownMenuItem
                  key={known.id}
                  onClick={() => {
                    onProject(known.id);
                  }}
                >
                  <Folder />
                  <span className="min-w-0 flex-1 truncate">{known.name}</span>
                  {known.id === project ? <Check className="ml-2" /> : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          )}
          {projects.length === 0 ? null : <DropdownMenuSeparator />}
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={onScratch}>
              <MessageSquareDashed />
              <span className="min-w-0 flex-1">{text.list.noProject}</span>
              {unfiled ? <Check className="ml-2" /> : null}
            </DropdownMenuItem>
            {canAdd ? (
              <DropdownMenuItem
                onClick={() => {
                  setAdding(true);
                }}
              >
                <FolderPlus />
                <span>{text.list.addProject}</span>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <AddProjectDialog
        open={adding}
        explain={(error) => explain(text, language, error)}
        onClose={() => {
          setAdding(false);
        }}
        onAdd={(path) => platform.work.addProject(path).then(onProject)}
      />
    </>
  );
}

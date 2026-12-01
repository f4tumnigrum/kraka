import { Check, Folder, FolderPlus, MessageSquareDashed } from "lucide-react";
import { useState, type ReactElement } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { useReadable } from "../../../hooks/use-readable";
import type { EnvironmentAccess, Platform } from "../../../platform/contract";
import { type Environment, gate, projectName, scratchGroup } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { AddProjectDialog } from "../../../shared/projects/AddProjectDialog";
import { explain } from "../../../shared/i18n/conversations";

type ProjectMenuHost = Pick<Platform, "language"> & EnvironmentAccess<"addWorkspace">;
export function ProjectMenu({
  platform,
  environment,
  project,
  trigger,
  onProject,
}: {
  readonly platform: ProjectMenuHost;
  readonly environment: Environment;
  readonly project: string;
  readonly trigger: ReactElement;
  readonly onProject: (project: string) => void;
}) {
  const text = useText();
  const { language } = useReadable(platform.language);
  const [adding, setAdding] = useState(false);
  const workspaces = new Map(
    environment.workspaces.map((workspace) => [workspace.workspace_id, workspace]),
  );
  const named = environment.projects.filter((known) => known.scratch !== true);
  const canAdd = gate(environment, "full") === null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={trigger} />
        <DropdownMenuContent align="center" className="w-auto max-w-80 min-w-56">
          {named.length === 0 ? null : (
            <DropdownMenuGroup>
              {named.map((known) => (
                <DropdownMenuItem
                  key={known.project_id}
                  onClick={() => {
                    onProject(known.project_id);
                  }}
                >
                  <Folder />
                  <span className="min-w-0 flex-1 truncate">{projectName(known, workspaces)}</span>
                  {known.project_id === project ? <Check className="ml-2" /> : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          )}
          {named.length === 0 ? null : <DropdownMenuSeparator />}
          <DropdownMenuGroup>
            <DropdownMenuItem
              onClick={() => {
                onProject(scratchGroup);
              }}
            >
              <MessageSquareDashed />
              <span className="min-w-0 flex-1">{text.list.noProject}</span>
              {project === scratchGroup ? <Check className="ml-2" /> : null}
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
        onAdd={platform.environment.addWorkspace}
      />
    </>
  );
}

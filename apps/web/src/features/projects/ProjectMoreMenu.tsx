import { MoreHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useText } from "../../shared/i18n/text";

export function ProjectMoreMenu({
  name,
  path,
  onRename,
  onCopy,
  onRemove,
}: {
  readonly name: string;
  readonly path: string | null;
  readonly onRename: () => void;
  readonly onCopy: () => void;
  readonly onRemove: () => void;
}) {
  const text = useText();
  const t = text.projects.manage;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t.more(name)}
        data-slot="project-more"
        className="grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground opacity-0 outline-none transition-opacity duration-100 group-hover/project:opacity-100 group-focus-within/project:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring/60 data-popup-open:opacity-100 pointer-coarse:opacity-100"
      >
        <MoreHorizontal aria-hidden className="size-3.5 stroke-[1.8]" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={3} className="w-max min-w-[128px]">
        <DropdownMenuItem className="sidebar-menu-item" onClick={onRename}>
          {t.rename}
        </DropdownMenuItem>
        {path === null ? null : (
          <DropdownMenuItem className="sidebar-menu-item" onClick={onCopy}>
            {t.copyPath}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem className="sidebar-menu-item" variant="destructive" onClick={onRemove}>
          {t.remove}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

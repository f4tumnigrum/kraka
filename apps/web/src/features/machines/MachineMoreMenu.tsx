import { MoreHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useText } from "../../shared/i18n/text";

export function MachineMoreMenu({
  name,
  removable,
  onRename,
  onUpdate,
  onRemove,
}: {
  readonly name: string;
  readonly removable: boolean;
  readonly onRename: () => void;
  readonly onUpdate: (() => void) | null;
  readonly onRemove: () => void;
}) {
  const text = useText();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={text.machines.more(name)}
        data-slot="machine-more"
        className="grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground opacity-0 outline-none transition-opacity duration-100 group-hover/machine:opacity-100 group-focus-within/machine:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring/60 data-popup-open:opacity-100 pointer-coarse:opacity-100"
      >
        <MoreHorizontal aria-hidden className="size-3.5 stroke-[1.8]" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={3} className="w-max min-w-[128px]">
        <DropdownMenuItem className="sidebar-menu-item" onClick={onRename}>
          {text.machines.rename}
        </DropdownMenuItem>
        {onUpdate === null ? null : (
          <DropdownMenuItem className="sidebar-menu-item" onClick={onUpdate}>
            {text.machines.update}
          </DropdownMenuItem>
        )}
        {removable ? (
          <DropdownMenuItem className="sidebar-menu-item" variant="destructive" onClick={onRemove}>
            {text.machines.remove}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

import { MoreHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useText } from "../../shared/i18n/text";

export function DeviceMoreMenu({
  name,
  revocable,
  onRename,
  onRevoke,
}: {
  readonly name: string;
  readonly revocable: boolean;
  readonly onRename: () => void;
  readonly onRevoke: () => void;
}) {
  const text = useText();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={text.devices.more(name)}
        data-slot="device-more"
        className="grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground opacity-0 outline-none transition-opacity duration-100 group-hover/device:opacity-100 group-focus-within/device:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring/60 data-popup-open:opacity-100 pointer-coarse:opacity-100"
      >
        <MoreHorizontal aria-hidden className="size-3.5 stroke-[1.8]" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={3} className="w-max min-w-[128px]">
        <DropdownMenuItem className="sidebar-menu-item" onClick={onRename}>
          {text.devices.rename}
        </DropdownMenuItem>
        {revocable ? (
          <DropdownMenuItem className="sidebar-menu-item" variant="destructive" onClick={onRevoke}>
            {text.devices.revoke}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

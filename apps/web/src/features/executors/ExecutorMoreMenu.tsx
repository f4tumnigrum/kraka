import { MoreHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useText } from "../../shared/i18n/text";

export function ExecutorMoreMenu({
  name,
  onRecheck,
  onCopyPath,
  onForget,
}: {
  readonly name: string;
  readonly onRecheck: () => void;
  readonly onCopyPath: (() => void) | null;
  readonly onForget: (() => void) | null;
}) {
  const text = useText();
  const words = text.executors;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={words.more(name)}
        data-slot="executor-more"
        className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 outline-none transition-opacity duration-100 group-hover/card:opacity-100 group-focus-within/card:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring/60 data-popup-open:opacity-100 pointer-coarse:opacity-100"
      >
        <MoreHorizontal aria-hidden className="size-3.5 stroke-[1.8]" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={3} className="w-max min-w-[128px]">
        <DropdownMenuItem className="sidebar-menu-item" onClick={onRecheck}>
          {words.checkAgain}
        </DropdownMenuItem>
        {onCopyPath === null ? null : (
          <DropdownMenuItem className="sidebar-menu-item" onClick={onCopyPath}>
            {words.copyPath}
          </DropdownMenuItem>
        )}
        {onForget === null ? null : (
          <DropdownMenuItem className="sidebar-menu-item" variant="destructive" onClick={onForget}>
            {words.forget}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

import type { LucideIcon } from "lucide-react";
import { cn } from "../../lib/utils";

export interface SidebarRowProps {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly href?: string;
  readonly selected?: boolean;
  readonly onSelect: () => void;
}

export function SidebarRow({
  icon: Icon,
  label,
  href,
  selected = false,
  onSelect,
}: SidebarRowProps) {
  const className = cn(
    "sidebar-page flex min-h-(--row-thread) w-full shrink-0 items-center gap-2 rounded-md px-2 py-1 text-left text-ui-body outline-none select-none",
    "sidebar-action sidebar-row text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/60",
    selected && "bg-(--sidebar-selected) font-medium text-sidebar-accent-foreground",
  );
  const content = (
    <>
      <Icon
        className={cn(
          "size-4 shrink-0 stroke-[1.75] text-muted-foreground",
          selected && "text-sidebar-accent-foreground",
        )}
        aria-hidden
      />
      <span className="truncate">{label}</span>
    </>
  );
  if (href === undefined) {
    return (
      <button type="button" className={className} onClick={onSelect}>
        {content}
      </button>
    );
  }
  return (
    <a
      href={href}
      aria-current={selected ? "page" : undefined}
      className={className}
      onClick={(event) => {
        event.preventDefault();
        onSelect();
      }}
    >
      {content}
    </a>
  );
}

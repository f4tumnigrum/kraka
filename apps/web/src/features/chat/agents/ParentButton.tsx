import { CornerLeftUp } from "lucide-react";
import { useText } from "../../../shared/i18n/text";
import { Tip } from "../../conversations/sidebar/Tip";

export function ParentButton({
  title,
  onOpen,
}: {
  readonly title: string | null;
  readonly onOpen: () => void;
}) {
  const text = useText();
  const label =
    title === null ? text.timeline.agents.parent : `${text.timeline.agents.parent} · ${title}`;
  return (
    <Tip label={label} side="bottom">
      <button
        type="button"
        aria-label={label}
        data-slot="parent-button"
        className="grid size-7 shrink-0 place-items-center rounded-md text-sidebar-foreground/65 outline-none transition-colors duration-100 hover:bg-(--sidebar-hover) hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
        onClick={onOpen}
      >
        <CornerLeftUp className="size-4 stroke-[1.75]" aria-hidden />
      </button>
    </Tip>
  );
}

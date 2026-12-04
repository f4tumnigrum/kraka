import { ChevronLeft } from "lucide-react";
import { TitlebarLeading } from "../../shared/titlebar/titlebar-leading";
import { Tip } from "../conversations/sidebar/Tip";

export function SettingsBack({
  label,
  onBack,
}: {
  readonly label: string;
  readonly onBack: () => void;
}) {
  return (
    <TitlebarLeading>
      <Tip label={label} side="bottom">
        <button
          type="button"
          aria-label={label}
          data-slot="settings-back"
          className="grid size-7 shrink-0 place-items-center rounded-md text-sidebar-foreground/65 outline-none transition-colors duration-100 hover:bg-(--sidebar-hover) hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
          onClick={onBack}
        >
          <ChevronLeft className="size-4 stroke-[1.75]" aria-hidden />
        </button>
      </Tip>
    </TitlebarLeading>
  );
}

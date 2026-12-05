import { Bot } from "lucide-react";
import type { AgentsSignal } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { Tip } from "../../conversations/sidebar/Tip";

export function AgentsButton({
  signal,
  open,
  onToggle,
}: {
  readonly signal: AgentsSignal;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const text = useText();
  const words = text.timeline.agents;
  if (signal.total === 0) {
    return null;
  }
  const label = [
    words.title,
    signal.asks > 0 ? words.asks(signal.asks) : null,
    signal.active > 0 ? words.active(signal.active) : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  return (
    <Tip label={label} side="bottom">
      <button
        type="button"
        aria-label={label}
        aria-pressed={open}
        data-slot="agents-button"
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-md outline-none transition-colors duration-100 focus-visible:ring-1 focus-visible:ring-ring/60",
          signal.asks > 0
            ? "bg-(--highlight)/12 text-(--highlight) hover:bg-(--highlight)/18"
            : signal.active > 0
              ? "repo-button-busy text-sidebar-foreground/85"
              : "text-sidebar-foreground/65 hover:bg-(--sidebar-hover) hover:text-sidebar-foreground aria-pressed:bg-(--sidebar-hover) aria-pressed:text-sidebar-foreground",
        )}
        onClick={onToggle}
      >
        <Bot className="size-4 stroke-[1.75]" aria-hidden />
      </button>
    </Tip>
  );
}

import type { FolderSuggestion, Language } from "@kraka/interface-core";
import { Folder } from "lucide-react";
import { MiddleText } from "../../design-system/MiddleText";
import { cn } from "../../lib/utils";
import { timeLabel } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { menuItem } from "../repo/repo-chrome";

export function SuggestionRow({
  suggestion,
  language,
  now,
  checked = false,
  onPick,
}: {
  readonly suggestion: FolderSuggestion;
  readonly language: Language;
  readonly now: number;
  readonly checked?: boolean;
  readonly onPick: () => void;
}) {
  const text = useText();
  return (
    <button
      type="button"
      data-item
      data-slot="folder-suggestion"
      aria-current={checked || undefined}
      title={suggestion.path}
      className={cn(menuItem, "gap-2 text-foreground")}
      onClick={onPick}
    >
      <Folder aria-hidden className="size-3.5 shrink-0 stroke-[1.8] text-muted-foreground/70" />
      <span className="max-w-[60%] min-w-0 truncate">{suggestion.name}</span>
      <span className="flex min-w-0 flex-1 text-ui-micro text-muted-foreground">
        <MiddleText text={suggestion.place} tail={10} />
      </span>
      <span className="shrink-0 text-ui-micro text-muted-foreground/75 tabular-nums">
        {timeLabel(text, language, now, suggestion.usedAt)}
      </span>
    </button>
  );
}

import type { FolderSuggestion, Language } from "@kraka/interface-core";
import { useState } from "react";
import { rove } from "../../lib/roving";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { menuItem } from "../repo/repo-chrome";
import { SuggestionRow } from "./SuggestionRow";

export function FirstFolders({
  suggestions,
  language,
  selected,
  onFolder,
  onMore,
}: {
  readonly suggestions: readonly FolderSuggestion[];
  readonly language: Language;
  readonly selected: string | null;
  readonly onFolder: (suggestion: FolderSuggestion) => void;
  readonly onMore: () => void;
}) {
  const text = useText();
  const [now] = useState(Date.now);
  return (
    <nav
      aria-label={text.recent.title}
      data-slot="first-folders"
      className="mx-auto mb-3 flex w-full max-w-[26rem] min-w-0 flex-col gap-px"
      onKeyDownCapture={rove}
    >
      {suggestions.slice(0, 3).map((suggestion) => (
        <SuggestionRow
          key={suggestion.path}
          suggestion={suggestion}
          language={language}
          now={now}
          checked={selected === suggestion.path}
          onPick={() => {
            onFolder(suggestion);
          }}
        />
      ))}
      <button
        type="button"
        data-item
        className={cn(menuItem, "pl-[1.875rem] text-muted-foreground hover:text-foreground")}
        onClick={onMore}
      >
        {text.recent.more}
      </button>
    </nav>
  );
}

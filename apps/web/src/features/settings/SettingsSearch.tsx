import { Search, X } from "lucide-react";
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { SettingsPage } from "../../navigation/route";
import { useKeys } from "../../hooks/use-keys";
import type { Platform } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { revealSetting, searchSettings, settingsIndex, type Found } from "./search";

export function SettingsSearch({
  platform,
  onSettings,
  children,
}: {
  readonly platform: Pick<Platform, "kind" | "os" | "keys">;
  readonly onSettings: (page: SettingsPage) => void;
  readonly children: ReactNode;
}) {
  const text = useText();
  const keys = useKeys(platform);
  const [query, setQuery] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const index = useMemo(() => settingsIndex(text, platform, keys), [text, platform, keys]);
  const results = searchSettings(index, query);
  const searching = query.trim() !== "";

  const open = (found: Found): void => {
    setQuery("");
    onSettings(found.page);
    void revealSetting(found);
  };
  const items = (): HTMLButtonElement[] => [
    ...(list.current?.querySelectorAll<HTMLButtonElement>("button") ?? []),
  ];
  const fieldKeys = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "Escape" && query !== "") {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      items()[0]?.focus();
    } else if (event.key === "Enter") {
      const [first] = results;
      if (first !== undefined) {
        event.preventDefault();
        open(first);
      }
    }
  };
  const listKeys = (event: KeyboardEvent<HTMLUListElement>): void => {
    const all = items();
    const at = all.findIndex((item) => item === document.activeElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      all[Math.min(at + 1, all.length - 1)]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      (at <= 0 ? field.current : all[at - 1])?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
      field.current?.focus();
    }
  };

  return (
    <>
      <div className="relative mb-1 shrink-0">
        <Search
          className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 stroke-[1.75] text-muted-foreground"
          aria-hidden
        />
        <input
          ref={field}
          type="text"
          role="searchbox"
          value={query}
          placeholder={text.settings.search}
          aria-label={text.settings.search}
          aria-controls={results.length > 0 ? "settings-results" : undefined}
          autoComplete="off"
          spellCheck={false}
          className="h-(--row) w-full min-w-0 rounded-lg bg-(--control) pr-7 pl-7 text-ui-body font-normal text-sidebar-foreground/88 outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          onKeyDown={fieldKeys}
        />
        {query === "" ? null : (
          <button
            type="button"
            aria-label={text.list.clearSearch}
            className="absolute top-1/2 right-1 grid size-5 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground sidebar-action outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            onClick={() => {
              setQuery("");
              field.current?.focus();
            }}
          >
            <X className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
      {!searching ? (
        children
      ) : results.length === 0 ? (
        <p role="status" className="px-2 py-3 text-ui-caption text-muted-foreground">
          {text.settings.searchNone}
        </p>
      ) : (
        <ul
          ref={list}
          id="settings-results"
          aria-label={text.settings.search}
          className="flex flex-col gap-(--sidebar-item-gap)"
          onKeyDown={listKeys}
        >
          {results.map((found) => (
            <li key={found.anchor}>
              <button
                type="button"
                className="flex w-full min-w-0 flex-col items-start rounded-md px-2 py-1 text-left sidebar-action sidebar-row text-sidebar-foreground/88 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/60"
                onClick={() => {
                  open(found);
                }}
              >
                <span className="w-full truncate text-ui-body">{found.title}</span>
                <span className="w-full truncate text-ui-caption text-muted-foreground">
                  {found.trail}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

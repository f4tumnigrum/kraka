import { ListFilter, Search, SquarePen, X } from "lucide-react";
import type { KeyboardEventHandler, RefObject } from "react";
import { Button } from "../../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { MenuItems, type MenuSections } from "./menus";
import { Tip } from "./Tip";

const glyph = "size-4 stroke-[1.6]";

export function ListHeader({
  query,
  scope,
  scopes,
  newReason,
  shortcut,
  searchShortcut,
  searchRef,
  resultsId,
  onQuery,
  onSearchKeyDown,
  onSettled,
  onNew,
}: {
  readonly query: string;
  readonly scope: string | null;
  readonly scopes: MenuSections;
  readonly newReason: string | null;
  readonly shortcut: string | null;
  readonly searchShortcut: string | null;
  readonly searchRef: RefObject<HTMLInputElement | null>;
  readonly resultsId: string;
  readonly onQuery: (query: string) => void;
  readonly onSearchKeyDown: KeyboardEventHandler<HTMLInputElement>;
  readonly onSettled: (open: boolean) => void;
  readonly onNew: () => void;
}) {
  const text = useText();
  return (
    <div className="flex shrink-0 items-center gap-1 px-2 pt-1 pb-(--sidebar-section-gap)">
      <div className="group/search flex h-(--row) min-w-0 flex-1 items-center rounded-md bg-(--control) text-sidebar-foreground/62 focus-within:ring-2 focus-within:ring-ring/60">
        <label className="flex h-full min-w-0 flex-1 cursor-text items-center gap-[7px] pr-2 pl-[7px]">
          <Search className="pointer-events-none size-3.5 shrink-0 stroke-[1.75]" aria-hidden />
          <input
            ref={searchRef}
            type="text"
            role="searchbox"
            value={query}
            placeholder={scope ?? text.threads.scopeAll}
            aria-label={text.list.searchLabel}
            aria-controls={resultsId}
            autoComplete="off"
            spellCheck={false}
            className="h-full min-w-0 flex-1 bg-transparent text-ui-body text-sidebar-foreground outline-none placeholder:text-sidebar-foreground/62"
            onChange={(event) => {
              onQuery(event.target.value);
            }}
            onKeyDown={onSearchKeyDown}
          />
          {query === "" && searchShortcut !== null ? (
            <kbd
              aria-hidden
              className="pointer-events-none max-w-[45%] shrink-0 font-mono text-kbd whitespace-nowrap group-focus-within/search:hidden pointer-coarse:hidden"
            >
              {searchShortcut}
            </kbd>
          ) : null}
        </label>
        {query !== "" ? (
          <Tip label={text.list.clearSearch}>
            <button
              type="button"
              aria-label={text.list.clearSearch}
              className="mr-1 grid size-5 shrink-0 place-items-center rounded-sm sidebar-action outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              onClick={() => {
                onQuery("");
                searchRef.current?.focus();
              }}
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </Tip>
        ) : null}
      </div>
      <DropdownMenu onOpenChangeComplete={onSettled}>
        <Tip label={text.threads.scope}>
          <DropdownMenuTrigger
            render={
              <Button
                variant="sidebar"
                size="icon-sm"
                aria-label={text.threads.scope}
                className={cn(scope !== null && "bg-(--sidebar-selected) text-sidebar-foreground")}
              />
            }
          >
            <ListFilter className={glyph} />
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent align="end" sideOffset={3} className="w-max max-w-64 min-w-[144px]">
          <MenuItems kind="dropdown" sections={scopes} />
        </DropdownMenuContent>
      </DropdownMenu>
      <Tip
        label={newReason ?? text.list.new}
        shortcut={newReason === null ? shortcut : null}
        described={newReason !== null}
      >
        <Button
          variant="sidebar"
          size="icon-sm"
          aria-label={text.list.new}
          disabled={newReason !== null}
          focusableWhenDisabled
          onClick={onNew}
        >
          <SquarePen className={glyph} />
        </Button>
      </Tip>
    </div>
  );
}

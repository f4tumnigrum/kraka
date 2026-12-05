import { Check, GitBranchPlus, Search } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { type RepoBranch, branchChoices } from "@kraka/interface-core";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { menuItem } from "./repo-chrome";

const note = "px-2 py-1 text-ui-micro text-muted-foreground";

export function BranchMenu({
  branches,
  current,
  switching,
  placeholder,
  locked,
  failure,
  onPick,
  onCreate,
  footer,
}: {
  readonly branches: readonly RepoBranch[] | null;
  readonly current: string | null;
  readonly switching: boolean;
  readonly placeholder: string;
  readonly locked: string | null;
  readonly failure: string | null;
  readonly onPick: (name: string) => void;
  readonly onCreate?: ((name: string) => void) | undefined;
  readonly footer?: ReactNode;
}) {
  const text = useText();
  const [query, setQuery] = useState("");
  const results = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const choices = branchChoices(branches ?? [], query, current);
  const create = onCreate === undefined ? null : choices.create;
  const taken = (branch: RepoBranch): boolean =>
    switching && branch.checkout !== null && branch.name !== current;

  const moveFocus = (event: KeyboardEvent<HTMLElement>): void => {
    const { key, target } = event;
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (key === "Enter" && target instanceof HTMLInputElement) {
      event.preventDefault();
      results.current?.querySelector<HTMLButtonElement>("button:enabled")?.click();
      return;
    }
    if (key !== "ArrowDown" && key !== "ArrowUp") {
      return;
    }
    const buttons = Array.from(
      results.current?.querySelectorAll<HTMLButtonElement>("button:enabled") ?? [],
    );
    const index = target instanceof HTMLButtonElement ? buttons.indexOf(target) : -1;
    const next = key === "ArrowDown" ? buttons[index + 1] : (buttons[index - 1] ?? field.current);
    event.preventDefault();
    next?.focus();
  };

  return (
    <div className="flex min-h-0 flex-col gap-0.5" data-slot="branch-menu">
      <label className="flex h-7 min-w-0 shrink-0 cursor-text items-center gap-1.5 rounded-md bg-foreground/[0.06] px-2 text-muted-foreground has-[:focus-visible]:outline-1 has-[:focus-visible]:-outline-offset-1 has-[:focus-visible]:outline-ring/60">
        <Search aria-hidden className="size-3 shrink-0 stroke-[1.9]" />
        <input
          ref={field}
          type="text"
          onKeyDown={moveFocus}
          aria-label={placeholder}
          placeholder={placeholder}
          value={query}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          className="min-w-0 flex-1 bg-transparent text-ui-caption text-foreground outline-none placeholder:text-muted-foreground"
        />
      </label>
      <div
        ref={results}
        className="scrollbar-none flex max-h-48 min-h-0 min-w-0 flex-col overflow-y-auto overscroll-contain"
      >
        {create === null ? null : (
          <button
            type="button"
            onKeyDown={moveFocus}
            disabled={locked !== null}
            className={cn(menuItem, "text-foreground")}
            onClick={() => {
              onCreate?.(create);
            }}
          >
            <GitBranchPlus
              aria-hidden
              className="size-3 shrink-0 stroke-[1.9] text-(--highlight)"
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {text.repo.createBranch(create)}
            </span>
          </button>
        )}
        {branches === null ? (
          <p role="status" className={note}>
            {text.composer.loading}
          </p>
        ) : choices.listed.length === 0 && create === null ? (
          <p role="status" className={note}>
            {text.repo.noBranches}
          </p>
        ) : (
          choices.listed.map((branch) => {
            const selected = branch.name === current;
            const elsewhere = taken(branch);
            return (
              <button
                key={branch.name}
                type="button"
                onKeyDown={moveFocus}
                title={locked !== null && !selected ? locked : branch.name}
                disabled={(locked !== null && !selected) || elsewhere}
                aria-pressed={selected}
                className={cn(
                  menuItem,
                  selected
                    ? "bg-(--row-selected) font-medium text-foreground enabled:hover:bg-(--row-selected)"
                    : "text-foreground/90",
                  elsewhere && "cursor-not-allowed text-muted-foreground",
                )}
                onClick={() => {
                  onPick(branch.name);
                }}
              >
                <span className="min-w-0 flex-1 truncate font-mono">{branch.name}</span>
                {elsewhere ? (
                  <span className="shrink-0 text-ui-micro text-muted-foreground">
                    {text.repo.branchElsewhere}
                  </span>
                ) : selected ? (
                  <Check aria-hidden className="size-3 shrink-0 stroke-[2.2] text-(--highlight)" />
                ) : null}
              </button>
            );
          })
        )}
      </div>
      {footer}
      {failure === null ? null : (
        <p role="alert" className={cn(note, "text-destructive")}>
          {failure}
        </p>
      )}
    </div>
  );
}

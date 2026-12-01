import { ChevronDown, GitBranch, GitBranchPlus, Laptop } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { type Environment, type StartPlace, placeKey, placesOf } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { chip, chipChevron, chipIcon, chipLabel } from "./chrome";

const detail = "ml-auto shrink-0 pl-6 text-ui-caption text-muted-foreground";

export interface StartOptionsProps {
  readonly environment: Environment;
  readonly project: string;
  readonly place: StartPlace;
  readonly onPlace: (place: StartPlace) => void;
}

export function StartOptions({ environment, project, place, onPlace }: StartOptionsProps) {
  const text = useText();
  const t = text.start;
  const places = placesOf(environment, project);
  const shownPlace =
    places.find((choice) => placeKey(choice.place) === placeKey(place)) ?? places[0];
  const worktrees = places.filter((choice) => choice.place.kind === "workspace");
  const primaryBranch =
    places.find((choice) => choice.place.kind === "primary")?.workspace?.git?.branch ?? null;
  const branch =
    shownPlace === undefined
      ? null
      : shownPlace.place.kind === "new_worktree"
        ? primaryBranch
        : (shownPlace.workspace?.git?.branch ?? null);

  return (
    <div className="flex h-8 min-w-0 items-center gap-1 px-2" data-slot="start-options">
      <div className="contents" data-slot="start-place">
        {shownPlace === undefined ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger aria-label={t.place} className={chip}>
              {shownPlace.place.kind === "primary" ? (
                <Laptop className={chipIcon} aria-hidden />
              ) : shownPlace.place.kind === "new_worktree" ? (
                <GitBranchPlus className={chipIcon} aria-hidden />
              ) : (
                <GitBranch className={chipIcon} aria-hidden />
              )}
              <span className="max-w-48 truncate">
                {shownPlace.place.kind === "primary"
                  ? t.primary
                  : shownPlace.place.kind === "new_worktree"
                    ? t.newWorktree
                    : (shownPlace.workspace?.label ?? t.worktrees)}
              </span>
              <ChevronDown className={chipChevron} aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-auto max-w-96 min-w-64">
              <DropdownMenuRadioGroup
                value={placeKey(shownPlace.place)}
                onValueChange={(value: string) => {
                  const next = places.find((choice) => placeKey(choice.place) === value);
                  if (next !== undefined) {
                    onPlace(next.place);
                  }
                }}
              >
                {places
                  .filter((choice) => choice.place.kind !== "workspace")
                  .map((choice) => (
                    <DropdownMenuRadioItem
                      key={placeKey(choice.place)}
                      value={placeKey(choice.place)}
                      closeOnClick
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex items-baseline">
                          <span>{choice.place.kind === "primary" ? t.primary : t.newWorktree}</span>
                          {choice.place.kind === "primary" &&
                          choice.workspace?.git?.branch !== undefined ? (
                            <span className={detail}>{choice.workspace.git.branch}</span>
                          ) : null}
                        </span>
                        {choice.place.kind === "new_worktree" ? (
                          <span className="text-ui-caption text-muted-foreground">
                            {t.newWorktreeHint}
                          </span>
                        ) : null}
                      </span>
                    </DropdownMenuRadioItem>
                  ))}
                {worktrees.length === 0 ? null : (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel>{t.worktrees}</DropdownMenuLabel>
                    {worktrees.map((choice) => (
                      <DropdownMenuRadioItem
                        key={placeKey(choice.place)}
                        value={placeKey(choice.place)}
                        closeOnClick
                      >
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate">
                            {choice.workspace?.git?.branch ??
                              choice.workspace?.label ??
                              t.worktrees}
                          </span>
                          {choice.workspace?.state === "cleaned" ? (
                            <span className="text-ui-caption text-muted-foreground">
                              {t.cleaned}
                            </span>
                          ) : (choice.workspace?.conversations ?? 0) > 0 ? (
                            <span className="text-ui-caption text-muted-foreground">
                              {t.inUse(choice.workspace?.conversations ?? 0)}
                            </span>
                          ) : null}
                        </span>
                      </DropdownMenuRadioItem>
                    ))}
                  </>
                )}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {branch === null ? null : (
        <span className={cn(chipLabel, "ml-auto")} data-slot="start-branch">
          <GitBranch className="size-3.5 shrink-0 stroke-[1.8] opacity-80" aria-hidden />
          <span className="max-w-56 truncate">{branch}</span>
        </span>
      )}
    </div>
  );
}

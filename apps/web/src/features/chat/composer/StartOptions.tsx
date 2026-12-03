import { ChevronDown, GitBranch, GitBranchPlus, Laptop } from "lucide-react";
import { useState } from "react";
import type { Checkout, ProjectBranches } from "@kraka/interface-core";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { MenuSurface } from "../../../components/ui/menu-surface";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { BranchMenu } from "../../repo/BranchMenu";
import { chip, chipChevron, chipIcon, chipLabel } from "./chrome";

const checkouts: readonly Checkout[] = ["current", "new"];

export function StartOptions({
  checkout,
  repository,
  base,
  onCheckout,
  onBase,
}: {
  readonly checkout: Checkout;
  readonly repository: ProjectBranches | null;
  readonly base: string | null;
  readonly onCheckout: (checkout: Checkout) => void;
  readonly onBase: (base: string) => void;
}) {
  const text = useText();
  const t = text.start;
  const [choosing, setChoosing] = useState(false);
  const Icon = checkout === "current" ? Laptop : GitBranchPlus;
  const head = repository?.head?.kind === "branch" ? repository.head.name : null;
  return (
    <div className="flex h-8 min-w-0 items-center gap-1 px-2" data-slot="start-options">
      <DropdownMenu>
        <DropdownMenuTrigger aria-label={t.checkout} className={chip}>
          <Icon className={chipIcon} aria-hidden />
          <span className="max-w-48 truncate">{t.checkouts[checkout]}</span>
          <ChevronDown className={chipChevron} aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-auto max-w-96 min-w-64">
          <DropdownMenuRadioGroup
            value={checkout}
            onValueChange={(value: string) => {
              const next = checkouts.find((known) => known === value);
              if (next !== undefined) {
                onCheckout(next);
              }
            }}
          >
            {checkouts.map((known) => (
              <DropdownMenuRadioItem key={known} value={known} closeOnClick>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span>{t.checkouts[known]}</span>
                  {known === "new" ? (
                    <span className="text-ui-caption text-muted-foreground">{t.newHint}</span>
                  ) : null}
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {checkout === "new" && base !== null ? (
        <Popover open={choosing} onOpenChange={setChoosing}>
          <PopoverTrigger
            aria-label={t.chooseBase}
            data-slot="start-base"
            className={cn(chip, "ml-auto min-w-0 shrink")}
          >
            <span className="max-w-56 truncate">{t.base(base)}</span>
            <ChevronDown className={chipChevron} aria-hidden />
          </PopoverTrigger>
          <PopoverContent
            render={<MenuSurface />}
            side="bottom"
            align="end"
            sideOffset={6}
            aria-label={t.chooseBase}
            className="w-64 gap-0 text-foreground"
          >
            <BranchMenu
              branches={repository?.branches ?? null}
              current={base}
              switching={false}
              placeholder={text.repo.baseSearch}
              locked={null}
              failure={null}
              onPick={(name) => {
                onBase(name);
                setChoosing(false);
              }}
            />
          </PopoverContent>
        </Popover>
      ) : head === null ? null : (
        <span className={cn(chipLabel, "ml-auto")} data-slot="start-branch">
          <GitBranch className="size-3.5 shrink-0 stroke-[1.8] opacity-80" aria-hidden />
          <span className="max-w-56 truncate font-mono text-code">{head}</span>
        </span>
      )}
    </div>
  );
}

import { Check, Search } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import {
  type Catalog,
  type ExecutorInstance,
  type ExecutorModel,
  type ExecutorPick,
  type Language,
  type OptionValue,
  type Text,
  completePick,
  menuExecutors,
  modelOf,
  problemOf,
  usableExecutor,
} from "@kraka/interface-core";
import { familyMarks } from "../../../components/marks/marks";
import { MenuSurface } from "../../../components/ui/menu-surface";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import type { ExecutorHelp } from "../../executors/executor-help";
import { WaitingRow } from "../../executors/WaitingRow";
import { menuItem, raised } from "../../repo/repo-chrome";
import { chip } from "./chrome";
import { OptionDial } from "./OptionDial";

const row = cn(menuItem, "min-h-7 gap-2 px-2 text-ui-label pointer-coarse:min-h-9");

function whyNot(text: Text, instance: ExecutorInstance): string | null {
  if (!instance.enabled) {
    return text.start.disabled;
  }
  return instance.signedIn === "no" ? text.start.signedOut : null;
}

export function ExecutorMenu({
  catalog,
  pick,
  side = "bottom",
  fixed,
  language,
  help,
  onPick,
  open: shown,
  onOpenChange,
}: {
  readonly help: ExecutorHelp | null;
  readonly catalog: Catalog;
  readonly pick: ExecutorPick | null;
  readonly side?: "top" | "bottom";
  readonly fixed?: string | undefined;
  readonly language: Language;
  readonly onPick: (pick: ExecutorPick) => void;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}) {
  const text = useText();
  const [own, setOwn] = useState(false);
  const open = shown ?? own;
  const setOpen = (next: boolean): void => {
    setOwn(next);
    onOpenChange?.(next);
  };
  const [rail, setRail] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const results = useRef<HTMLDivElement>(null);
  const { ready: instances, waiting } = menuExecutors(catalog);
  const split = instances.length > 1;
  const current = catalog.executors.find((known) => known.id === pick?.instanceId);
  const stuck = current !== undefined && !usableExecutor(current) ? current : undefined;
  const [unfolded, setUnfolded] = useState<string | null>(stuck?.id ?? null);
  const active =
    instances.find((known) => known.id === rail) ??
    instances.find((known) => known.id === current?.id) ??
    instances[0];
  const model = pick === null ? null : modelOf(current, pick.model);
  const chosen = pick?.model?.id === model?.id ? (pick?.model?.options ?? {}) : {};
  const needle = query.trim().toLowerCase();
  const offered =
    active === undefined
      ? []
      : active.models.filter(
          (known) => !active.detail.hiddenModels.includes(known.id) || known.id === model?.id,
        );
  const models =
    active === undefined
      ? []
      : needle === ""
        ? offered
        : offered.filter(
            (known) =>
              known.name.toLowerCase().includes(needle) || known.id.toLowerCase().includes(needle),
          );
  const blocked = active === undefined ? null : whyNot(text, active);
  const elsewhere = active !== undefined && current !== undefined && active.id !== current.id;
  const refusal = blocked ?? (elsewhere ? (fixed ?? null) : null);
  const missing = pick !== null && current === undefined;
  const stuckWord =
    stuck === undefined
      ? null
      : text.executors.states[
          problemOf(stuck.readiness) ?? (stuck.enabled ? "signedOut" : "disabled")
        ];
  const label =
    pick === null
      ? text.start.pickExecutor
      : current === undefined
        ? (pick.model?.id ?? pick.instanceId)
        : (model?.name ?? current.name);
  const Current = current === undefined ? null : familyMarks[current.family];

  const close = (): void => {
    setOpen(false);
    setQuery("");
    setRail(null);
    setUnfolded(stuck?.id ?? null);
  };
  const choose = (instance: ExecutorInstance, next: ExecutorModel | null): void => {
    const kept = pick?.instanceId === instance.id && pick.model?.id === next?.id;
    onPick(
      completePick(catalog, {
        instanceId: instance.id,
        model: next === null ? null : { id: next.id, options: kept ? chosen : {} },
      }),
    );
    close();
  };
  const setOption = (key: string, value: OptionValue | null): void => {
    if (pick === null || model === null) {
      return;
    }
    const options: Record<string, OptionValue> = { ...chosen };
    if (value === null) {
      delete options[key];
    } else {
      options[key] = value;
    }
    onPick({ instanceId: pick.instanceId, model: { id: model.id, options } });
  };

  const moveFocus = (event: KeyboardEvent<HTMLDivElement>): void => {
    const { key, target } = event;
    if (
      (key !== "ArrowDown" && key !== "ArrowUp") ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }
    const column =
      target instanceof HTMLButtonElement
        ? target.parentElement
        : target instanceof HTMLInputElement && key === "ArrowDown"
          ? results.current
          : null;
    if (column === null) {
      return;
    }
    const buttons = Array.from(column.querySelectorAll<HTMLButtonElement>("button:enabled"));
    const index = target instanceof HTMLButtonElement ? buttons.indexOf(target) : -1;
    const next =
      key === "ArrowDown"
        ? buttons[index + 1]
        : (buttons[index - 1] ?? event.currentTarget.querySelector("input"));
    event.preventDefault();
    next?.focus();
  };

  return (
    <span className="inline-flex min-w-0 shrink items-center" data-slot="executor-control">
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) {
            setOpen(true);
          } else {
            close();
          }
        }}
      >
        <PopoverTrigger
          data-slot="executor-trigger"
          aria-label={text.composer.binding}
          title={missing ? text.start.unavailable : (stuckWord ?? undefined)}
          data-unavailable={missing || stuck !== undefined ? "" : undefined}
          className={cn(
            chip,
            "min-w-0 shrink gap-1.5 pr-1 pl-2",
            pick === null && "text-foreground",
            (missing || stuck !== undefined) && "text-muted-foreground/60",
          )}
        >
          {Current === null ? null : (
            <Current className={cn("size-3.5 shrink-0", stuck !== undefined && "opacity-60")} />
          )}
          <span className="max-w-[160px] min-w-0 truncate @max-[21rem]/composer:hidden">
            {label}
          </span>
        </PopoverTrigger>
        <PopoverContent
          render={<MenuSurface />}
          side={side}
          align="end"
          sideOffset={6}
          aria-label={text.composer.binding}
          onKeyDown={moveFocus}
          className={cn("gap-0 text-foreground", split ? "w-[20rem]" : "w-56")}
        >
          <div className="flex min-h-0 flex-col gap-1" data-slot="executor-menu">
            <label className="flex h-8 min-w-0 shrink-0 cursor-text items-center gap-2 rounded-[calc(var(--radius)-1px)] bg-foreground/[0.05] px-2.5 text-muted-foreground focus-within:text-foreground">
              <Search aria-hidden className="size-3.5 shrink-0 stroke-[1.8]" />
              <input
                type="text"
                aria-label={text.composer.search}
                placeholder={text.composer.search}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                }}
                className="min-w-0 flex-1 bg-transparent text-ui-label text-foreground outline-none placeholder:text-muted-foreground"
              />
              {!split && active ? (
                <span className="shrink-0 text-ui-micro text-muted-foreground">{active.name}</span>
              ) : null}
            </label>
            <div
              className={cn(
                "grid min-h-0 gap-1",
                split && "min-h-[11rem] grid-cols-[minmax(0,5fr)_minmax(0,7fr)]",
              )}
            >
              {split ? (
                <div
                  role="group"
                  aria-label={text.start.pickExecutor}
                  className="scrollbar-none flex max-h-72 min-h-0 min-w-0 flex-col gap-0.5 overflow-y-auto overscroll-contain rounded-[calc(var(--radius)-1px)] bg-foreground/[0.045] p-1"
                >
                  {instances.map((instance) => {
                    const shownNow = instance.id === active?.id;
                    const usable = usableExecutor(instance);
                    const Mark = familyMarks[instance.family];
                    return (
                      <button
                        key={instance.id}
                        type="button"
                        aria-pressed={shownNow}
                        onClick={() => {
                          setRail(instance.id);
                          setQuery("");
                        }}
                        className={cn(
                          row,
                          shownNow
                            ? cn(raised, "font-medium text-foreground enabled:hover:bg-card")
                            : usable
                              ? "text-foreground/80"
                              : "text-muted-foreground",
                        )}
                      >
                        <Mark className={cn("size-3.5 shrink-0", !usable && "opacity-60")} />
                        <span className="min-w-0 flex-1 truncate">{instance.name}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
              <div
                ref={results}
                role="group"
                aria-label={text.composer.model}
                className="scrollbar-none flex max-h-72 min-h-0 min-w-0 flex-col gap-0.5 overflow-y-auto overscroll-contain py-1"
              >
                {missing && needle === "" ? (
                  <div
                    role="status"
                    data-slot="unavailable-pick"
                    className={cn(row, "pointer-events-none gap-2 text-muted-foreground")}
                  >
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    <span className="shrink-0 text-ui-micro">{text.start.unavailable}</span>
                  </div>
                ) : null}
                {active === undefined && waiting.length > 0 && !missing ? null : active ===
                    undefined ||
                  (models.length === 0 && needle !== "") ? (
                  missing && needle === "" ? null : (
                    <div role="status" className="px-2 py-1 text-ui-caption text-muted-foreground">
                      {text.composer.noMatch}
                    </div>
                  )
                ) : models.length === 0 ? (
                  <button
                    type="button"
                    disabled={refusal !== null}
                    aria-pressed={pick?.instanceId === active.id}
                    onClick={() => {
                      choose(active, null);
                    }}
                    className={cn(
                      row,
                      pick?.instanceId === active.id
                        ? "font-medium text-foreground"
                        : "text-foreground/85",
                      refusal !== null && "cursor-not-allowed text-muted-foreground",
                    )}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="[overflow-wrap:anywhere]">{active.name}</span>
                      {refusal === null ? null : (
                        <span className="text-ui-micro text-muted-foreground [overflow-wrap:anywhere]">
                          {refusal}
                        </span>
                      )}
                    </span>
                    <Check
                      aria-hidden
                      className={cn(
                        "size-3 shrink-0 stroke-[2.2]",
                        pick?.instanceId !== active.id && "invisible",
                      )}
                    />
                  </button>
                ) : (
                  models.map((known) => {
                    const selected = pick?.instanceId === active.id && model?.id === known.id;
                    const detail = selected ? known.unavailable : (refusal ?? known.unavailable);
                    const available = selected || (refusal === null && known.unavailable === null);
                    return (
                      <button
                        key={known.id}
                        type="button"
                        title={known.name}
                        disabled={!available}
                        aria-pressed={selected}
                        onClick={() => {
                          choose(active, known);
                        }}
                        className={cn(
                          row,
                          selected ? "font-medium text-foreground" : "text-foreground/85",
                          !available && "cursor-not-allowed text-muted-foreground",
                        )}
                      >
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="line-clamp-2 [overflow-wrap:anywhere]">
                            {known.name}
                          </span>
                          {detail === null ? null : (
                            <span className="text-ui-micro text-muted-foreground [overflow-wrap:anywhere]">
                              {detail}
                            </span>
                          )}
                        </span>
                        <Check
                          aria-hidden
                          className={cn("size-3 shrink-0 stroke-[2.2]", !selected && "invisible")}
                        />
                      </button>
                    );
                  })
                )}
              </div>
            </div>
            {waiting.length === 0 || help === null || needle !== "" ? null : (
              <div
                role="group"
                aria-label={text.settings.executors}
                data-slot="waiting-executors"
                className="flex min-w-0 flex-col gap-0.5 pt-0.5"
              >
                {waiting.map((instance) => (
                  <WaitingRow
                    key={instance.id}
                    instance={instance}
                    help={help}
                    open={unfolded === instance.id}
                    onOpen={(next) => {
                      setUnfolded(next ? instance.id : null);
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        </PopoverContent>
      </Popover>
      <OptionDial
        options={model?.options ?? []}
        chosen={chosen}
        language={language}
        onSet={setOption}
      />
    </span>
  );
}

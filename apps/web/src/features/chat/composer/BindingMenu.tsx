import { Check, ChevronRight, Cloud, Search } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { executorMarks, providerMark } from "../../../components/marks/marks";
import { LiquidGlass } from "../../../components/ui/liquid-glass";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { cn } from "../../../lib/utils";
import {
  type Environment,
  type Executor,
  type ExecutorChoice,
  type ExecutorRow,
  type Language,
  type ModelChoice,
  type Text,
  candidatesOf,
  executors,
  sameExecutor,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { phrases } from "../../../shared/i18n/conversations";
import { chip, composerGlassIntensity } from "./chrome";

const row =
  "group flex min-h-(--row) w-full min-w-0 shrink-0 items-center gap-2 rounded-md px-2 py-1 text-start text-ui-label transition-colors duration-100 outline-none enabled:hover:bg-(--row-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-10";

type Mark = (typeof executorMarks)[Executor];

interface Option {
  readonly key: string;
  readonly mark: Mark | null;
  readonly name: string;
  readonly meta: string | null;
  readonly available: boolean;
  readonly selected: boolean;
  readonly choice: ExecutorChoice;
}

interface Group {
  readonly executor: Executor;
  readonly available: boolean;
  readonly options: readonly Option[];
}

export function executorName(
  text: Text,
  choice: ExecutorChoice,
  row: ExecutorRow | undefined,
): string {
  if (choice.executor !== "acp" || choice.acp_agent === undefined) {
    return text.list.executors[choice.executor];
  }
  const agent = row?.agents?.find((known) => known.name === choice.acp_agent);
  return `${text.list.executors.acp} · ${agent?.label ?? choice.acp_agent}`;
}

function sameModel(first: ModelChoice | undefined, second: ModelChoice): boolean {
  return first?.provider === second.provider && first.model_id === second.model_id;
}

function groupsOf(
  text: Text,
  environment: Environment,
  binding: ExecutorChoice | null,
): readonly Group[] {
  const candidates = candidatesOf(environment);
  const present = new Set(candidates.map((candidate) => candidate.choice.executor));
  return executors
    .filter((executor) => present.has(executor))
    .map((executor): Group => {
      const own = candidates.filter((candidate) => candidate.choice.executor === executor);
      const available = own.some((candidate) => candidate.available);
      if (executor === "kernel") {
        const kernel = own[0];
        return {
          executor,
          available,
          options: environment.models.map((model): Option => {
            const choice: ModelChoice = { provider: model.provider, model_id: model.model_id };
            const usable = available && model.available;
            return {
              key: `${model.provider}/${model.model_id}`,
              mark: providerMark(model.provider),
              name: model.label ?? model.model_id,
              meta: usable
                ? null
                : available
                  ? text.composer.modelWhy(model.why ?? null)
                  : text.start.executorWhy(kernel?.why ?? null),
              available: usable,
              selected: binding?.executor === "kernel" && sameModel(binding.model, choice),
              choice: { executor: "kernel", model: choice },
            };
          }),
        };
      }
      return {
        executor,
        available,
        options: own.map(
          (candidate): Option => ({
            key: candidate.choice.acp_agent ?? candidate.choice.executor,
            mark: executorMarks[executor],
            name:
              candidate.choice.acp_agent === undefined
                ? text.list.executors[executor]
                : (candidate.row.agents?.find((agent) => agent.name === candidate.choice.acp_agent)
                    ?.label ?? candidate.choice.acp_agent),
            meta: candidate.available ? candidate.version : text.start.executorWhy(candidate.why),
            available: candidate.available,
            selected: binding !== null && sameExecutor(binding, candidate.choice),
            choice: candidate.choice,
          }),
        ),
      };
    });
}

export function BindingMenu({
  environment,
  binding,
  side = "bottom",
  handoffReason,
  effort,
  language,
  onBinding,
  onEffort,
  open: shown,
  onOpenChange,
}: {
  readonly environment: Environment;
  readonly binding: ExecutorChoice | null;
  readonly side?: "top" | "bottom";
  readonly handoffReason?: string | undefined;
  readonly effort: string | null;
  readonly language: Language;
  readonly onBinding: (binding: ExecutorChoice) => void;
  readonly onEffort: (effort: string | null) => void;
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
  const [rail, setRail] = useState<Executor | null>(null);
  const [query, setQuery] = useState("");
  const results = useRef<HTMLDivElement>(null);
  const groups = groupsOf(text, environment, binding);
  const split = groups.length > 1;
  const active =
    groups.find((group) => group.executor === rail) ??
    groups.find((group) => group.executor === binding?.executor) ??
    groups.find((group) => group.available) ??
    groups[0];
  const needle = query.trim().toLowerCase();
  const visible =
    active === undefined
      ? []
      : needle === ""
        ? active.options
        : active.options.filter(
            (option) =>
              option.name.toLowerCase().includes(needle) ||
              option.key.toLowerCase().includes(needle),
          );
  const model =
    binding?.executor === "kernel" && binding.model !== undefined
      ? environment.models.find((known) => sameModel(binding.model, known))
      : undefined;
  const efforts = model?.efforts ?? [];
  const shownEffort = effort !== null && efforts.includes(effort) ? effort : null;
  const executorRow =
    binding === null
      ? undefined
      : environment.executors.find((known) => known.executor === binding.executor);
  const label =
    binding === null
      ? text.start.pickExecutor
      : binding.executor === "kernel"
        ? (model?.label ?? binding.model?.model_id ?? text.composer.model)
        : executorName(text, binding, executorRow);
  const levelName =
    shownEffort === null ? text.composer.effortDefault : text.composer.effortName(shownEffort);
  const pill =
    efforts.length === 0 ? null : (
      <button
        type="button"
        aria-label={phrases(language, [text.composer.effort, levelName])}
        title={text.composer.effort}
        className="-ml-1 shrink-0 cursor-pointer rounded-full bg-(--highlight)/10 px-1.5 py-px text-ui-micro font-medium text-(--highlight) transition-colors outline-none hover:bg-(--highlight)/20 focus-visible:ring-1 focus-visible:ring-ring/60"
        onClick={() => {
          const order: readonly (string | null)[] = [null, ...efforts];
          onEffort(order[(order.indexOf(shownEffort) + 1) % order.length] ?? null);
        }}
      >
        {levelName}
      </button>
    );

  const Current = binding === null ? null : executorMarks[binding.executor];

  const choose = (option: Option): void => {
    onBinding(option.choice);
    setOpen(false);
    setQuery("");
    setRail(null);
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
    <span className="inline-flex min-w-0 items-center" data-slot="binding-control">
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setQuery("");
            setRail(null);
          }
        }}
      >
        <PopoverTrigger
          aria-label={text.composer.binding}
          className={cn(chip, "min-w-0 shrink gap-1.5 px-2", binding === null && "text-foreground")}
        >
          {Current === null ? null : <Current className="size-3.5 shrink-0" />}
          <span className="min-w-0 max-w-[132px] truncate sm:max-w-[160px]">{label}</span>
        </PopoverTrigger>
        <PopoverContent
          render={<LiquidGlass intensity={composerGlassIntensity} />}
          side={side}
          align="end"
          sideOffset={8}
          aria-label={text.composer.binding}
          onKeyDown={moveFocus}
          className={cn(
            "max-h-(--available-height) max-w-[calc(100vw-1rem)] gap-0 overflow-hidden rounded-xl bg-transparent p-0 text-foreground shadow-none! ring-0",
            split ? "w-[26rem]" : "w-72",
          )}
        >
          <div className="relative z-10 flex min-h-0 flex-col">
            <div className="shrink-0 border-b border-(--section-edge) p-1.5">
              <label className="flex min-h-(--row) min-w-0 cursor-text items-center gap-2 rounded-md bg-(--control) px-2 text-muted-foreground focus-within:bg-(--control-hover) has-[:focus-visible]:outline-1 has-[:focus-visible]:-outline-offset-1 has-[:focus-visible]:outline-ring/60 pointer-coarse:min-h-10">
                <Search aria-hidden className="size-3.5 shrink-0 stroke-[1.75]" />
                <input
                  type="text"
                  aria-label={text.composer.search}
                  placeholder={text.composer.search}
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                  }}
                  className="min-w-0 flex-1 bg-transparent py-1 text-ui-label text-foreground outline-none placeholder:text-muted-foreground"
                />
                {!split && active ? (
                  <span className="shrink-0 text-ui-caption text-muted-foreground">
                    {text.list.executors[active.executor]}
                  </span>
                ) : null}
              </label>
            </div>
            <div
              className={cn(
                "grid min-h-0",
                split
                  ? "h-[calc(var(--row)*7)] grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
                  : "h-[calc(var(--row)*5)]",
              )}
            >
              {split ? (
                <div
                  role="group"
                  aria-label={text.start.pickExecutor}
                  className="scrollbar-none flex min-h-0 min-w-0 flex-col gap-0.5 overflow-y-auto overscroll-contain border-r border-(--section-edge) p-1.5"
                >
                  {groups.map((group) => {
                    const current = group.executor === active?.executor;
                    const Mark = executorMarks[group.executor];
                    return (
                      <button
                        key={group.executor}
                        type="button"
                        aria-pressed={current}
                        onClick={() => {
                          setRail(group.executor);
                          setQuery("");
                        }}
                        className={cn(
                          row,
                          current
                            ? "bg-(--row-selected) font-medium text-foreground enabled:hover:bg-(--row-selected)"
                            : group.available
                              ? "text-foreground/85"
                              : "text-muted-foreground",
                        )}
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-2">
                          <Mark
                            className={cn("size-4 shrink-0", !group.available && "opacity-60")}
                          />
                          <span className="min-w-0 [overflow-wrap:anywhere]">
                            {text.list.executors[group.executor]}
                          </span>
                        </span>
                        {current ? (
                          <ChevronRight
                            aria-hidden
                            className="size-3 shrink-0 text-muted-foreground"
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              <div
                ref={results}
                role="group"
                aria-label={
                  active?.executor === "kernel" ? text.composer.model : text.composer.binding
                }
                className="scrollbar-none flex min-h-0 min-w-0 flex-col gap-0.5 overflow-y-auto overscroll-contain p-1.5"
              >
                {visible.length === 0 ? (
                  <div
                    role="status"
                    className="grid min-h-0 flex-1 place-items-center px-3 py-2 text-center text-ui-label text-muted-foreground"
                  >
                    {text.composer.noMatch}
                  </div>
                ) : (
                  visible.map((option) => {
                    const reason =
                      binding && sameExecutor(binding, option.choice) ? undefined : handoffReason;
                    const available = option.available && reason === undefined;
                    const detail = reason ?? option.meta;
                    return (
                      <button
                        key={option.key}
                        type="button"
                        title={option.name}
                        disabled={!available}
                        aria-pressed={option.selected}
                        onClick={() => {
                          choose(option);
                        }}
                        className={cn(
                          row,
                          option.selected
                            ? "bg-(--row-selected) font-medium text-foreground enabled:hover:bg-(--row-selected)"
                            : "text-foreground",
                          !available && "cursor-not-allowed text-muted-foreground",
                        )}
                      >
                        {option.mark === null ? (
                          <Cloud aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                        ) : (
                          <option.mark
                            className={cn("size-4 shrink-0", !available && "opacity-60")}
                          />
                        )}
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="line-clamp-2 [overflow-wrap:anywhere]">
                            {option.name}
                          </span>
                          {detail === null ? null : (
                            <span className="text-ui-caption text-muted-foreground [overflow-wrap:anywhere]">
                              {detail}
                            </span>
                          )}
                        </span>
                        {option.selected ? (
                          <Check aria-hidden className="size-3.5 shrink-0 text-(--highlight)" />
                        ) : null}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </PopoverContent>
      </Popover>
      {pill}
    </span>
  );
}

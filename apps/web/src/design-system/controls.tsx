import { ChevronDown, RotateCcw, type LucideIcon } from "lucide-react";
import {
  useId,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Button } from "../components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../components/ui/collapsible";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Slider } from "../components/ui/slider";
import { Textarea } from "../components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { cn } from "../lib/utils";
import type { Range } from "@kraka/interface-core";
import { useText } from "../shared/i18n/text";
import { focusSettingControl } from "./focus-control";

export interface SectionProps extends Omit<ComponentProps<"section">, "title"> {
  readonly icon: LucideIcon | ((props: { readonly className?: string }) => ReactNode);
  readonly title: string;
  readonly action?: ReactNode;
}

export const headerRow = "flex min-h-11 items-center gap-2.5 px-2.5 pt-[5px] pb-2";
export const headerIcon =
  "grid size-5 flex-none place-items-center [&_svg]:size-4 [&_svg]:stroke-[1.75]";
export const headerTitle = "text-ui-title text-foreground/90";
export const headerCaption = "text-ui-caption text-muted-foreground";
export const well = "m-[3px] rounded-lg bg-foreground/[0.03]";
export const sheet =
  "flex min-w-0 flex-col overflow-hidden rounded-[calc(var(--radius)*1.4-3px)] bg-(--sheet) [box-shadow:var(--sheet-shadow)] forced-colors:border forced-colors:border-[CanvasText]";

export function Section({
  icon: Icon,
  title,
  action,
  children,
  className,
  ...props
}: SectionProps) {
  const heading = useId();
  return (
    <section
      aria-labelledby={heading}
      className={cn(
        "relative min-w-0 rounded-xl bg-(--section) p-[3px] ring-1 ring-(--section-edge) forced-colors:border forced-colors:border-[CanvasText]",
        className,
      )}
      {...props}
    >
      <div className="flex min-h-8 flex-wrap items-center gap-2 px-2.5 py-1">
        <span
          className="grid size-4 flex-none place-items-center text-foreground/45 [&_svg]:size-3.5 [&_svg]:stroke-[1.8]"
          aria-hidden
        >
          <Icon />
        </span>
        <h2
          id={heading}
          className="min-w-0 flex-[1_1_10em] text-ui-label font-medium text-foreground/80"
        >
          {title}
        </h2>
        {action === undefined ? null : (
          <div className="ml-auto flex max-w-full flex-wrap items-center gap-1.5">{action}</div>
        )}
      </div>
      <div className={sheet}>{children}</div>
    </section>
  );
}

export function RestoreButton({
  name,
  onRestore,
}: {
  readonly name: string;
  readonly onRestore: () => void;
}) {
  const text = useText();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={text.settings.restoreRow(name)}
            className="text-muted-foreground hover:text-foreground"
            onClick={(event) => {
              const row = event.currentTarget.closest<HTMLElement>("[data-slot=control-row]");
              onRestore();
              requestAnimationFrame(() => {
                if (row !== null) {
                  focusSettingControl(row);
                }
              });
            }}
          />
        }
      >
        <RotateCcw />
      </TooltipTrigger>
      <TooltipContent>{text.settings.restore}</TooltipContent>
    </Tooltip>
  );
}

export function ControlRow({
  title,
  description,
  control,
  muted = false,
  anchor,
  restore = null,
}: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly control: ReactNode;
  readonly muted?: boolean;
  readonly anchor?: string;
  readonly restore?: (() => void) | null;
}) {
  return (
    <div
      data-slot="control-row"
      tabIndex={-1}
      data-setting={anchor}
      className="flex min-h-(--control-row) flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg px-2.5 py-1.5"
    >
      <div className={cn("min-w-0 flex-[1_1_12em] transition-opacity", muted && "opacity-50")}>
        <div className="text-ui-body text-foreground/88">{title}</div>
        {description === undefined ? null : (
          <div className="text-ui-caption text-muted-foreground">{description}</div>
        )}
      </div>
      <div className="ml-auto flex min-w-0 max-w-full items-center justify-end gap-2">
        {restore === null ? null : <RestoreButton name={title} onRestore={restore} />}
        <div data-slot="row-control" className="contents">
          {control}
        </div>
      </div>
    </div>
  );
}

export function TextField({ className, ...props }: ComponentProps<typeof Input>) {
  return (
    <Input
      className={cn(
        "h-7 rounded-lg border-0 bg-(--control) px-2 text-ui-label text-foreground/88 shadow-none placeholder:text-muted-foreground hover:bg-(--control-hover) focus-visible:ring-2 focus-visible:ring-ring/50 md:text-ui-label dark:bg-(--control) dark:hover:bg-(--control-hover)",
        className,
      )}
      {...props}
    />
  );
}

export function CodeField({ className, ...props }: ComponentProps<typeof Textarea>) {
  return (
    <Textarea
      className={cn(
        "field-sizing-fixed min-h-0 resize-none rounded-lg border-0 bg-(--control) px-2.5 py-2 font-mono text-code text-foreground/88 shadow-none placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-ring/50 md:text-code dark:bg-(--control) aria-invalid:ring-2",
        className,
      )}
      {...props}
    />
  );
}

export interface Option<T extends string> {
  readonly value: T;
  readonly label: string;
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  disabled = false,
  onValueChange,
}: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly Option<T>[];
  readonly disabled?: boolean;
  readonly onValueChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset
      disabled={disabled}
      className="m-0 inline-flex min-w-0 gap-px rounded-lg border-0 bg-(--control) p-0.5 transition-opacity disabled:opacity-45"
    >
      <legend className="sr-only">{label}</legend>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <label
            key={option.value}
            className={cn(
              "flex h-6 min-w-0 items-center justify-center rounded-md px-2.5 text-ui-label whitespace-nowrap text-muted-foreground transition-colors duration-100 hover:text-foreground has-[input:disabled]:pointer-events-none has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-ring",
              selected &&
                "bg-background text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)] ring-1 ring-foreground/8 dark:bg-foreground/14 forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]",
            )}
          >
            <input
              type="radio"
              className="sr-only"
              name={name}
              value={option.value}
              checked={selected}
              onChange={() => {
                onValueChange(option.value);
              }}
            />
            {option.label}
          </label>
        );
      })}
    </fieldset>
  );
}

export function Disclosure({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <Collapsible className="min-w-0">
      <CollapsibleTrigger className="group mx-[3px] grid min-h-(--control-row) w-[calc(100%-6px)] min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-[calc(var(--spacing)*2.5-3px)] py-1.5 text-left outline-none hover:bg-(--row-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring data-panel-open:bg-(--row-hover)">
        <span className="min-w-0 text-ui-body text-foreground/88">{title}</span>
        <ChevronDown
          className="size-4 text-muted-foreground transition-transform duration-150 group-data-panel-open:rotate-180"
          aria-hidden
        />
      </CollapsibleTrigger>
      <CollapsibleContent
        keepMounted
        className="h-(--collapsible-panel-height) min-w-0 overflow-hidden transition-[height] duration-200 ease-out data-ending-style:h-0 data-starting-style:h-0"
      >
        <div className={cn(well, "flex min-w-0 flex-col p-1")}>{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function first(value: number | readonly number[]): number {
  return typeof value === "number" ? value : (value[0] ?? 0);
}

export function RangeControl({
  value,
  range,
  label,
  format,
  disabled = false,
  onPreview,
  onCommit,
}: {
  readonly value: number;
  readonly range: Range;
  readonly label: string;
  readonly format: (value: number) => string;
  readonly disabled?: boolean;
  readonly onPreview: (value: number) => void;
  readonly onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? value;
  return (
    <div className="grid w-[min(15rem,34vw)] grid-cols-[minmax(6rem,1fr)_3rem] items-center gap-2.5">
      <Slider
        value={[shown]}
        min={range.min}
        max={range.max}
        step={range.step}
        disabled={disabled}
        label={label}
        onValueChange={(next) => {
          setDraft(first(next));
          onPreview(first(next));
        }}
        onValueCommitted={(next) => {
          setDraft(null);
          onCommit(first(next));
        }}
      />
      <output className="inline-flex h-6 items-center justify-center rounded-md bg-(--control) text-ui-micro text-muted-foreground tabular-nums">
        {format(shown)}
      </output>
    </div>
  );
}

export interface SelectOption<T extends string> extends Option<T> {
  readonly style?: CSSProperties;
  readonly group?: string;
  readonly lang?: string;
}

interface OptionRun<T extends string> {
  readonly group: string | undefined;
  readonly options: SelectOption<T>[];
}

function runs<T extends string>(options: readonly SelectOption<T>[]): OptionRun<T>[] {
  const found: OptionRun<T>[] = [];
  for (const option of options) {
    const last = found.at(-1);
    if (last !== undefined && last.group === option.group) {
      last.options.push(option);
    } else {
      found.push({ group: option.group, options: [option] });
    }
  }
  return found;
}

export function ChoiceSelect<T extends string>({
  label,
  value,
  options,
  disabled = false,
  className,
  onValueChange,
}: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly SelectOption<T>[];
  readonly disabled?: boolean;
  readonly className?: string;
  readonly onValueChange: (value: T) => void;
}) {
  return (
    <Select
      value={value}
      items={options}
      disabled={disabled}
      onValueChange={(next) => {
        const picked = options.find((option) => option.value === next);
        if (picked !== undefined) {
          onValueChange(picked.value);
        }
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={label}
        className={cn(
          "h-7 min-w-36 rounded-lg border-0 bg-(--control) px-2 text-ui-label text-foreground/85 shadow-none hover:bg-(--control-hover) focus-visible:ring-2 focus-visible:ring-ring/50 dark:bg-(--control) dark:hover:bg-(--control-hover)",
          className,
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" alignItemWithTrigger={false}>
        {runs(options).map((run) => {
          const items = run.options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              className="text-ui-label"
              style={option.style}
              lang={option.lang}
            >
              {option.label}
            </SelectItem>
          ));
          return run.group === undefined ? (
            items
          ) : (
            <SelectGroup key={run.group} className="p-0">
              <SelectLabel className="px-2 pt-2 pb-1 text-ui-micro font-medium">
                {run.group}
              </SelectLabel>
              {items}
            </SelectGroup>
          );
        })}
      </SelectContent>
    </Select>
  );
}

export interface FocalPointLabels {
  readonly group: string;
  readonly points: readonly string[];
}

const points = [0, 50, 100].flatMap((y) => [0, 50, 100].map((x) => ({ x, y })));

export function FocalPoint({
  x,
  y,
  disabled,
  labels,
  onChange,
}: {
  readonly x: number;
  readonly y: number;
  readonly disabled: boolean;
  readonly labels: FocalPointLabels;
  readonly onChange: (x: number, y: number) => void;
}) {
  const name = useId();
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const move = (event: KeyboardEvent<HTMLInputElement>, at: number): void => {
    const column = at % 3;
    const row = Math.floor(at / 3);
    const steps: Readonly<Record<string, readonly [number, number]>> = {
      ArrowLeft: [Math.max(0, column - 1), row],
      ArrowRight: [Math.min(2, column + 1), row],
      ArrowUp: [column, Math.max(0, row - 1)],
      ArrowDown: [column, Math.min(2, row + 1)],
    };
    const step = steps[event.key];
    if (step === undefined) {
      return;
    }
    event.preventDefault();
    const target = step[1] * 3 + step[0];
    const point = points[target];
    if (point !== undefined && target !== at) {
      onChange(point.x, point.y);
      inputs.current[target]?.focus();
    }
  };
  return (
    <fieldset
      disabled={disabled}
      className="m-0 grid size-[78px] grid-cols-3 grid-rows-3 gap-0.5 rounded-lg border-0 bg-(--control) p-1 transition-opacity disabled:opacity-45"
    >
      <legend className="sr-only">{labels.group}</legend>
      {points.map((point, index) => {
        const selected = point.x === x && point.y === y;
        return (
          <label
            key={`${String(point.x)}-${String(point.y)}`}
            title={labels.points[index]}
            className={cn(
              "grid place-items-center rounded-[5px] transition-colors duration-150 hover:bg-(--row-hover) has-[input:disabled]:pointer-events-none has-[input:focus-visible]:outline-2 has-[input:focus-visible]:-outline-offset-2 has-[input:focus-visible]:outline-ring",
              selected && "bg-(--row-selected)",
            )}
          >
            <input
              ref={(element) => {
                inputs.current[index] = element;
              }}
              type="radio"
              className="sr-only"
              name={name}
              aria-label={labels.points[index]}
              checked={selected}
              onChange={() => {
                onChange(point.x, point.y);
              }}
              onKeyDown={(event) => {
                move(event, index);
              }}
            />
            <span
              className={cn(
                "size-[5px] rounded-full bg-muted-foreground/50 transition-[background-color,scale] duration-150",
                selected && "scale-150 bg-highlight",
              )}
              aria-hidden
            />
          </label>
        );
      })}
    </fieldset>
  );
}

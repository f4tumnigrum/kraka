import type { KeyboardEvent } from "react";
import type { Language, ModelOption, OptionValue } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { phrases } from "../../../shared/i18n/conversations";
import { useText } from "../../../shared/i18n/text";
import { Tip } from "../../conversations/sidebar/Tip";

const onUnlessOff: ReadonlySet<string> = new Set(["thinking"]);

const word =
  "inline-flex h-6 shrink-0 items-center rounded-full px-1 text-ui-caption leading-none font-medium transition-colors duration-150 outline-none select-none focus-visible:ring-1 focus-visible:ring-ring/60";
const lit = "text-(--highlight) hover:text-(--highlight)/75";
const dim = "text-muted-foreground/60 hover:text-foreground";

function Level({
  option,
  value,
  language,
  onSet,
}: {
  readonly option: ModelOption;
  readonly value: string | null;
  readonly language: Language;
  readonly onSet: (value: string | null) => void;
}) {
  const text = useText();
  const order: readonly (string | null)[] = [null, ...option.values];
  const at = order.indexOf(value);
  const name = text.composer.optionName(option.key);
  const level =
    value === null
      ? text.composer.effortDefault
      : option.key === "effort"
        ? text.composer.effortName(value)
        : value;
  const keys = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const up = event.key === "ArrowUp" || event.key === "ArrowRight";
    const down = event.key === "ArrowDown" || event.key === "ArrowLeft";
    if (!up && !down) {
      return;
    }
    event.preventDefault();
    onSet(order[Math.min(order.length - 1, Math.max(0, at + (up ? 1 : -1)))] ?? null);
  };
  return (
    <Tip label={phrases(language, [name, level])} side="top">
      <button
        type="button"
        role="slider"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={option.values.length}
        aria-valuenow={at}
        aria-valuetext={level}
        data-slot="option-level"
        data-option={option.key}
        className={cn(word, value === null ? dim : lit)}
        onClick={() => {
          onSet(order[(at + 1) % order.length] ?? null);
        }}
        onKeyDown={keys}
      >
        {level}
      </button>
    </Tip>
  );
}

export function OptionDial({
  options,
  chosen,
  language,
  onSet,
}: {
  readonly options: readonly ModelOption[];
  readonly chosen: Readonly<Record<string, OptionValue>>;
  readonly language: Language;
  readonly onSet: (key: string, value: OptionValue | null) => void;
}) {
  const text = useText();
  return (
    <>
      {options.map((option) => {
        if (option.kind === "enum" && option.values.length > 0) {
          const value = chosen[option.key];
          return (
            <Level
              key={option.key}
              option={option}
              value={typeof value === "string" && option.values.includes(value) ? value : null}
              language={language}
              onSet={(next) => {
                onSet(option.key, next);
              }}
            />
          );
        }
        if (option.kind !== "boolean") {
          return null;
        }
        const usual = onUnlessOff.has(option.key);
        const on = usual ? chosen[option.key] !== false : chosen[option.key] === true;
        return (
          <button
            key={option.key}
            type="button"
            aria-pressed={on}
            data-slot="option-switch"
            data-option={option.key}
            className={cn(word, on ? lit : cn(dim, "line-through decoration-current/50"))}
            onClick={() => {
              onSet(option.key, on ? (usual ? false : null) : usual ? null : true);
            }}
          >
            {text.composer.optionName(option.key)}
          </button>
        );
      })}
    </>
  );
}

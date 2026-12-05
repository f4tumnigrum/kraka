import { cn } from "../../lib/utils";
import { type KeyboardEvent, type RefObject, useEffect } from "react";

export function PaletteInput({
  value,
  label,
  placeholder,
  listId,
  active,
  inputRef,
  mono = false,
  invalid = false,
  onChange,
  onKeyDown,
  inline = false,
  describedBy,
}: {
  readonly describedBy?: string;
  readonly inline?: boolean;
  readonly value: string;
  readonly label: string;
  readonly placeholder: string;
  readonly listId: string;
  readonly active: string | null;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly mono?: boolean;
  readonly invalid?: boolean;
  readonly onChange: (value: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}) {
  useEffect(() => {
    const field = inputRef.current;
    if (field === null) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [inputRef]);
  return (
    <input
      ref={inputRef}
      type="text"
      role="combobox"
      aria-label={label}
      aria-expanded
      aria-controls={listId}
      aria-activedescendant={active ?? undefined}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      aria-autocomplete="list"
      autoComplete="off"
      autoCapitalize="off"
      spellCheck={false}
      value={value}
      placeholder={placeholder}
      className={cn(
        "h-10 w-full min-w-0 bg-transparent text-foreground caret-(--highlight) outline-none placeholder:font-sans placeholder:text-ui-title placeholder:font-normal placeholder:text-muted-foreground/75",
        inline ? "px-0" : "px-2",
        mono
          ? "font-mono text-[length:calc(var(--type-code-size)*1.1)]"
          : "text-ui-title font-normal",
      )}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      onKeyDown={onKeyDown}
    />
  );
}

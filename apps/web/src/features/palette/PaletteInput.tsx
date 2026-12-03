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
}: {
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
      aria-invalid={invalid || undefined}
      aria-autocomplete="list"
      autoComplete="off"
      autoCapitalize="off"
      spellCheck={false}
      value={value}
      placeholder={placeholder}
      className={
        mono
          ? "h-9 w-full min-w-0 bg-transparent px-2 font-mono text-[length:calc(var(--type-code-size)*1.1)] text-foreground caret-(--highlight) outline-none placeholder:font-sans placeholder:text-ui-title placeholder:font-normal placeholder:text-muted-foreground/80"
          : "h-9 w-full min-w-0 bg-transparent px-2 text-ui-title font-normal text-foreground caret-(--highlight) outline-none placeholder:text-muted-foreground/80"
      }
      onChange={(event) => {
        onChange(event.target.value);
      }}
      onKeyDown={onKeyDown}
    />
  );
}

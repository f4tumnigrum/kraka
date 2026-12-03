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
          ? "h-9 w-full min-w-0 rounded-md bg-foreground/[0.045] px-2.5 font-mono text-code text-foreground outline-none placeholder:font-sans placeholder:text-ui-body placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
          : "h-9 w-full min-w-0 rounded-md bg-foreground/[0.045] px-2.5 text-ui-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
      }
      onChange={(event) => {
        onChange(event.target.value);
      }}
      onKeyDown={onKeyDown}
    />
  );
}

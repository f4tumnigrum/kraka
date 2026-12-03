import { useEffect, useState } from "react";
import { TextField } from "../../design-system/controls";
import { MiddleText } from "../../design-system/MiddleText";
import { cn } from "../../lib/utils";

export function EditableField({
  label,
  value,
  placeholder,
  mono = false,
  allowed,
  onCommit,
}: {
  readonly label: string;
  readonly value: string;
  readonly placeholder?: string;
  readonly mono?: boolean;
  readonly allowed: boolean;
  readonly onCommit: (value: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(value);
  const [held, setHeld] = useState(value);
  useEffect(() => {
    setDraft(value);
    setHeld(value);
  }, [value]);
  if (!allowed) {
    return value === "" ? (
      <span>{placeholder}</span>
    ) : (
      <MiddleText text={value} tail={18} className={cn(mono && "font-mono text-code")} />
    );
  }
  const commit = (): void => {
    const next = draft.trim();
    if (next === held) {
      setDraft(next);
      return;
    }
    setHeld(next);
    onCommit(next).then(
      (kept) => {
        if (!kept) setHeld(value);
      },
      () => {
        setHeld(value);
      },
    );
  };
  return (
    <TextField
      aria-label={label}
      value={draft}
      placeholder={placeholder}
      autoComplete="off"
      autoCapitalize="off"
      spellCheck={false}
      className={cn("w-[min(24rem,100%)] text-end", mono && "font-mono text-code md:text-code")}
      onChange={(event) => {
        setDraft(event.target.value);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.stopPropagation();
          setDraft(held);
        }
      }}
    />
  );
}

import { useEffect, useState } from "react";
import { TextField } from "../../design-system/controls";
import { MiddleText } from "../../design-system/MiddleText";
import { cn } from "../../lib/utils";

export function EditField({
  label,
  value,
  placeholder,
  mono = false,
  allowed,
  onCommit,
}: {
  readonly label: string;
  readonly value: string;
  readonly placeholder: string;
  readonly mono?: boolean;
  readonly allowed: boolean;
  readonly onCommit: (value: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    setDraft(value);
  }, [value]);
  if (!allowed) {
    return (
      <span className="flex max-w-[24rem] min-w-0 justify-end text-ui-label text-muted-foreground">
        {value === "" ? (
          placeholder
        ) : (
          <MiddleText text={value} tail={18} className={cn(mono && "font-mono text-code")} />
        )}
      </span>
    );
  }
  const commit = (): void => {
    const next = draft.trim();
    if (next === value) {
      setDraft(next);
      return;
    }
    onCommit(next).then(
      (kept) => {
        if (!kept) setDraft(value);
      },
      () => {
        setDraft(value);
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
      className={cn("max-w-full", mono ? "w-[24rem] font-mono text-code md:text-code" : "w-64")}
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
          event.preventDefault();
          event.stopPropagation();
          setDraft(value);
        }
      }}
    />
  );
}

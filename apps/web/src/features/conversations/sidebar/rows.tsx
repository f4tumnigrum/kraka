import { useEffect, useRef, useState } from "react";
import { cn } from "../../../lib/utils";

const renameInput =
  "min-h-(--type-ui-body-line-height) min-w-0 flex-1 rounded-sm bg-sidebar px-1 text-sidebar-foreground ring-1 ring-sidebar-ring outline-none select-text";

export function RenameField({
  label,
  value,
  limit,
  className,
  onDone,
}: {
  readonly label: string;
  readonly value: string;
  readonly limit: number;
  readonly className?: string;
  readonly onDone: (next: string | null) => void;
}) {
  const [draft, setDraft] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const settle = (next: string | null): void => {
    if (!settled.current) {
      settled.current = true;
      onDone(next);
    }
  };
  return (
    <input
      ref={input}
      value={draft}
      maxLength={limit}
      aria-label={label}
      autoComplete="off"
      spellCheck={false}
      className={cn(renameInput, className)}
      onChange={(event) => {
        setDraft(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) {
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          settle(draft);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          settle(null);
        }
      }}
      onBlur={() => {
        settle(draft);
      }}
    />
  );
}

import { useEffect, useState } from "react";
import { useText } from "../../shared/i18n/text";

export function ExecutorName({
  name,
  allowed,
  onCommit,
}: {
  readonly name: string;
  readonly allowed: boolean;
  readonly onCommit: (name: string) => Promise<boolean>;
}) {
  const text = useText();
  const [draft, setDraft] = useState(name);
  useEffect(() => {
    setDraft(name);
  }, [name]);
  if (!allowed) {
    return <h1 className="min-w-0 truncate text-heading">{name}</h1>;
  }
  return (
    <h1 className="-mx-1.5 flex min-w-0">
      <input
        aria-label={text.executors.name}
        value={draft}
        maxLength={200}
        autoComplete="off"
        spellCheck={false}
        className="w-full min-w-0 rounded-md bg-transparent px-1.5 text-heading text-foreground outline-none transition-colors duration-100 hover:bg-(--control) focus-visible:bg-(--control) focus-visible:ring-2 focus-visible:ring-ring/50"
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onBlur={() => {
          const next = draft.trim();
          if (next === "" || next === name) {
            setDraft(name);
            return;
          }
          onCommit(next).then(
            (kept) => {
              if (!kept) setDraft(name);
            },
            () => {
              setDraft(name);
            },
          );
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.stopPropagation();
            setDraft(name);
          }
        }}
      />
    </h1>
  );
}

import { useState } from "react";
import type { Language } from "@kraka/interface-core";
import { cn } from "../../lib/utils";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { raised, well } from "./repo-chrome";

export function LinkPull({
  language,
  onLink,
}: {
  readonly language: Language;
  readonly onLink: (locator: string) => Promise<void>;
}) {
  const text = useText();
  const [locator, setLocator] = useState("");
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const ready = locator.trim() !== "" && !sending;
  return (
    <form
      className="flex min-w-0 flex-col gap-1.5"
      data-slot="link-pull"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) {
          return;
        }
        setSending(true);
        setFailure(null);
        onLink(locator.trim()).then(
          () => {
            setSending(false);
            setLocator("");
          },
          (error: unknown) => {
            setSending(false);
            setFailure({ error });
          },
        );
      }}
    >
      <div
        className={cn(
          well,
          "flex h-8 min-w-0 items-center gap-1 pr-1 pl-2.5 transition-shadow duration-150 focus-within:shadow-[0_0_0_1px_color-mix(in_oklab,var(--ring)_45%,transparent)]",
        )}
      >
        <input
          type="text"
          aria-label={text.repo.linkPlaceholder}
          placeholder={text.repo.linkPlaceholder}
          value={locator}
          disabled={sending}
          spellCheck={false}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-ui-caption text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-60"
          onChange={(event) => {
            setLocator(event.target.value);
          }}
        />
        <button
          type="submit"
          disabled={!ready}
          className={cn(
            raised,
            "inline-flex h-6 shrink-0 items-center rounded-md px-2.5 text-ui-caption font-medium text-foreground outline-none transition-opacity duration-150 focus-visible:ring-1 focus-visible:ring-ring/60 disabled:opacity-0",
          )}
        >
          {text.repo.link}
        </button>
      </div>
      {failure === null ? null : (
        <p role="alert" className="px-1 text-ui-caption text-destructive">
          {explain(text, language, failure.error)}
        </p>
      )}
    </form>
  );
}

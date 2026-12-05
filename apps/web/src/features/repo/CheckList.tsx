import { ChevronRight } from "lucide-react";
import { useState } from "react";
import type { Language, PullCheck, PullChecks } from "@kraka/interface-core";
import { cn } from "../../lib/utils";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { CodeBlock } from "../chat/timeline/CodeBlock";
import { well } from "./repo-chrome";

type Log =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly text: string }
  | { readonly kind: "failed"; readonly error: unknown };

function CheckRow({
  check,
  language,
  onLog,
}: {
  readonly check: PullCheck;
  readonly language: Language;
  readonly onLog: (checkId: string) => Promise<string>;
}) {
  const text = useText();
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState<Log | null>(null);
  const failed = check.state === "failed";
  const state = (
    <span
      className={cn(
        "shrink-0 text-ui-caption",
        failed ? "font-medium text-destructive" : "text-muted-foreground",
        check.state === "pending" && "ink-busy",
      )}
    >
      {text.repo.checkStates[check.state]}
    </span>
  );
  const name = (
    <span className="min-w-0 flex-1 font-mono text-ui-caption text-foreground/90 [overflow-wrap:anywhere]">
      {check.name}
    </span>
  );
  if (!failed) {
    return (
      <li
        data-slot="check"
        data-state={check.state}
        className="flex min-h-7 min-w-0 items-center gap-3 px-2 py-0.5"
      >
        {name}
        {state}
      </li>
    );
  }
  return (
    <li data-slot="check" data-state={check.state} className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        aria-label={text.repo.viewLog(check.name)}
        className="group/check flex min-h-7 w-full min-w-0 items-center gap-2 px-2 py-0.5 text-start outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next && log === null) {
            setLog({ kind: "loading" });
            onLog(check.id).then(
              (found) => {
                setLog({ kind: "ready", text: found });
              },
              (error: unknown) => {
                setLog({ kind: "failed", error });
              },
            );
          }
        }}
      >
        {name}
        {state}
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3 shrink-0 stroke-[1.8] text-muted-foreground/60 transition-transform duration-150 group-hover/check:text-foreground",
            open && "rotate-90",
          )}
        />
      </button>
      {!open || log === null ? null : log.kind === "loading" ? (
        <p role="status" className="px-2 pb-1.5 text-ui-caption text-muted-foreground">
          {text.composer.loading}
        </p>
      ) : log.kind === "failed" ? (
        <p role="alert" className="px-2 pb-1.5 text-ui-caption text-destructive">
          {explain(text, language, log.error)}
        </p>
      ) : (
        <div className="px-1 pb-1 [&_.md-code]:rounded-md [&_.md-code]:bg-card dark:[&_.md-code]:bg-background/60">
          <CodeBlock lang="" title={check.name} code={log.text.trimEnd()} live={false} />
        </div>
      )}
    </li>
  );
}

export function CheckList({
  checks,
  language,
  onLog,
}: {
  readonly checks: PullChecks;
  readonly language: Language;
  readonly onLog: (checkId: string) => Promise<string>;
}) {
  const text = useText();
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-slot="checks">
      <ul className={cn(well, "m-0 flex list-none flex-col p-0.5")}>
        {checks.list.map((check) => (
          <CheckRow key={check.id} check={check} language={language} onLog={onLog} />
        ))}
      </ul>
      {checks.complete ? null : (
        <p className="px-1 text-ui-caption text-muted-foreground">{text.repo.checksPartial}</p>
      )}
    </div>
  );
}

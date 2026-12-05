import { ArrowRight } from "lucide-react";
import { useId, useState } from "react";
import {
  type CheckState,
  type Language,
  type RepoPull,
  checksVerdict,
} from "@kraka/interface-core";
import { Switch } from "../../components/ui/switch";
import { cn } from "../../lib/utils";
import type { Platform, ThreadSession } from "../../platform/contract";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { DiffStat } from "../chat/timeline/DiffView";
import { CheckList } from "./CheckList";
import { DiffBar } from "../chat/timeline/DiffBar";
import { headline, quietButton } from "./repo-chrome";

const tints: Readonly<Record<CheckState, string>> = {
  failed: "bg-destructive",
  pending: "bg-(--highlight)/55",
  waiting: "bg-foreground/30",
  passed: "bg-(--syntax-inserted) opacity-75",
  other: "bg-foreground/25",
};

export function PullCard({
  pull,
  session,
  platform,
  language,
}: {
  readonly pull: RepoPull;
  readonly session: Pick<ThreadSession, "unlinkPull" | "watchPull" | "checkLog">;
  readonly platform: Pick<Platform, "openLink">;
  readonly language: Language;
}) {
  const text = useText();
  const watchId = useId();
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const attempt = (run: Promise<void>): void => {
    setFailure(null);
    run.catch((error: unknown) => {
      setFailure({ error });
    });
  };
  const verdict = checksVerdict(pull.checks);
  const facts = [
    pull.files === null ? null : text.repo.files(pull.files),
    pull.comments === null || pull.comments === 0 ? null : text.repo.comments(pull.comments),
  ].filter((part) => part !== null);
  const closed = pull.state !== "open";
  return (
    <article className="flex min-w-0 flex-col gap-2.5" data-slot="pull" data-state={pull.state}>
      <header className="flex min-w-0 flex-col gap-1 px-1">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-ui-caption text-muted-foreground">
          <span className="tabular-nums">{`#${String(pull.number)}`}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{pull.repository}</span>
          {closed || pull.draft ? (
            <span className="ml-auto shrink-0 rounded-sm bg-foreground/[0.07] px-1.5 font-medium text-foreground/80">
              {closed ? text.repo.pullStates[pull.state] : text.repo.draft}
            </span>
          ) : null}
        </p>
        <h3 className={cn(headline, "[overflow-wrap:anywhere]")}>{pull.title}</h3>
        <p className="font-mono text-ui-micro text-muted-foreground [overflow-wrap:anywhere]">
          {pull.source}
          <ArrowRight aria-hidden className="mx-1.5 inline size-3 stroke-[1.8]" />
          {pull.target}
        </p>
        {pull.added === null && facts.length === 0 ? null : (
          <div className="flex min-w-0 flex-col gap-1.5 pt-1">
            <p className="flex min-w-0 items-baseline justify-between gap-3 text-ui-caption text-muted-foreground">
              <span className="min-w-0 [overflow-wrap:anywhere]">{facts.join(" · ")}</span>
              <DiffStat added={pull.added ?? 0} removed={pull.removed ?? 0} />
            </p>
            <DiffBar added={pull.added ?? 0} removed={pull.removed ?? 0} className="h-1" />
          </div>
        )}
      </header>
      {pull.checks === null || pull.checks.list.length === 0 ? null : (
        <section className="flex min-w-0 flex-col gap-1.5" aria-label={text.repo.checks}>
          <p className="flex min-w-0 items-center gap-2.5 px-1 text-ui-caption">
            <span className="shrink-0 font-semibold text-foreground">{text.repo.checks}</span>
            <span aria-hidden className="flex h-1 min-w-0 flex-1 gap-0.5">
              {pull.checks.list.map((check) => (
                <span
                  key={check.id}
                  className={cn("h-full flex-1 rounded-sm", tints[check.state])}
                />
              ))}
            </span>
            {verdict === null ? null : (
              <span
                className={cn(
                  "shrink-0",
                  verdict === "failed" ? "text-destructive" : "text-muted-foreground",
                  verdict === "pending" && "ink-busy",
                )}
              >
                {text.repo.verdicts[verdict]}
              </span>
            )}
          </p>
          <CheckList
            checks={pull.checks}
            language={language}
            onLog={(checkId) => session.checkLog(pull.number, checkId)}
          />
        </section>
      )}
      {failure === null ? null : (
        <p role="alert" className="px-1 text-ui-caption text-destructive">
          {explain(text, language, failure.error)}
        </p>
      )}
      <footer className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1.5 pl-1">
        {closed ? null : (
          <label
            htmlFor={watchId}
            className="mr-auto flex min-w-0 items-center gap-2 text-ui-caption text-foreground/85"
          >
            <Switch
              id={watchId}
              size="sm"
              checked={pull.watching}
              onCheckedChange={(checked) => {
                attempt(session.watchPull(pull.number, checked));
              }}
            />
            <span className="min-w-0">{text.repo.watch}</span>
          </label>
        )}
        <button
          type="button"
          className={cn(quietButton, "text-foreground/80")}
          onClick={() => {
            platform.openLink(pull.url);
          }}
        >
          {text.repo.openPull}
        </button>
        <button
          type="button"
          className={quietButton}
          onClick={() => {
            attempt(session.unlinkPull(pull.number));
          }}
        >
          {text.repo.unlink}
        </button>
      </footer>
    </article>
  );
}

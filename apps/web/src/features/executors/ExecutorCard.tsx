import { type ExecutorInstance, problemOf } from "@kraka/interface-core";
import { ArrowRight } from "lucide-react";
import { familyMarks } from "../../components/marks/marks";
import { Badge } from "../../design-system/Badge";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { ExecutorStatusBadge } from "./ExecutorStatusBadge";
import { executorStatus, executorSummary } from "./executor-words";

export function ExecutorCard({
  instance,
  plan,
  owner,
  href,
  onOpen,
}: {
  readonly instance: ExecutorInstance;
  readonly plan: string | null;
  readonly owner: boolean;
  readonly href: string;
  readonly onOpen: () => void;
}) {
  const text = useText();
  const words = text.executors;
  const Mark = familyMarks[instance.family];
  const { detail, readiness, models } = instance;
  const problem = problemOf(readiness);
  const ready = problem === null;
  const status = executorStatus(text, instance);
  const summary = executorSummary(text, instance, plan, owner);
  return (
    <article
      data-slot="executor-setting"
      data-executor={instance.id}
      data-state={problem ?? readiness.state}
      className={cn(
        "group/executor-card relative isolate overflow-hidden rounded-xl border border-foreground/15 transition-colors hover:border-foreground/25",
        ready && "border-foreground/25",
      )}
    >
      <a
        href={href}
        className="absolute inset-0 z-10 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onOpen();
        }}
      >
        <span className="sr-only">{`${instance.name}: ${status}`}</span>
      </a>
      <div
        className={cn(
          "relative flex min-h-[116px] flex-col overflow-hidden rounded-[calc(var(--radius)+3px)] bg-secondary text-card-foreground shadow-xs transition-[background-color,box-shadow] duration-200 ease-out group-hover/executor-card:shadow-sm group-active/executor-card:shadow-xs",
          ready && "bg-[color-mix(in_oklab,var(--secondary)_65%,var(--background))]",
        )}
      >
        <div className="pointer-events-none relative flex h-full flex-1 flex-col px-3 pt-3 pb-2">
          <div className="flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <Mark className={cn("size-4 shrink-0", !ready && "opacity-60")} />
              <strong className="min-w-0 truncate text-ui-body leading-tight font-medium">
                {instance.name}
              </strong>
              {detail.version === null ? null : <Badge>{detail.version}</Badge>}
              <Badge>{detail.source === "added" ? words.added : words.found}</Badge>
            </div>
            <p
              title={summary}
              className="mt-2 line-clamp-2 min-h-[2lh] text-ui-caption text-muted-foreground/90 [overflow-wrap:anywhere]"
            >
              {summary}
            </p>
          </div>
          <div aria-hidden className="my-2">
            <div className="h-px w-full bg-gradient-to-r from-transparent via-border/50 to-transparent" />
          </div>
          <footer className="flex min-h-5 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <ExecutorStatusBadge instance={instance} />
              {models.length === 0 ? null : <Badge>{words.modelCount(models.length)}</Badge>}
            </div>
            <ArrowRight
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground/30 transition-all group-hover/executor-card:translate-x-0.5 group-hover/executor-card:text-muted-foreground/60"
            />
          </footer>
        </div>
      </div>
    </article>
  );
}

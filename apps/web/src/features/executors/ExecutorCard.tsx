import { type ExecutorInstance, problemOf } from "@kraka/interface-core";
import { ArrowRight } from "lucide-react";
import { familyMarks } from "../../components/marks/marks";
import { LiquidGlass } from "../../components/ui/liquid-glass";
import { Badge } from "../../design-system/Badge";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { composerGlassIntensity } from "../chat/composer/chrome";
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
    <LiquidGlass
      intensity={composerGlassIntensity}
      data-slot="executor-setting"
      data-executor={instance.id}
      data-state={problem ?? readiness.state}
      className="group/executor-card flex min-h-[116px] min-w-0 flex-col overflow-hidden rounded-xl shadow-none!"
    >
      <Mark
        aria-hidden
        className={cn(
          "pointer-events-none absolute top-1/2 right-3 z-0 size-[5.25rem] -translate-y-1/2 -rotate-6 [mask-image:linear-gradient(to_left,black_25%,transparent)] transition-[opacity,scale,rotate] duration-300 ease-out group-hover/executor-card:scale-105 group-hover/executor-card:rotate-0",
          ready ? "opacity-[0.12]" : "opacity-[0.06]",
        )}
      />
      <a
        href={href}
        className="absolute inset-0 z-20 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onOpen();
        }}
      >
        <span className="sr-only">{`${instance.name}: ${status}`}</span>
      </a>
      <div className="pointer-events-none relative z-10 flex h-full flex-1 flex-col px-3 pt-3 pb-2">
        <div className="flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <strong
              className={cn(
                "min-w-0 truncate text-ui-body leading-tight font-medium",
                !ready && "text-foreground/80",
              )}
            >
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
    </LiquidGlass>
  );
}

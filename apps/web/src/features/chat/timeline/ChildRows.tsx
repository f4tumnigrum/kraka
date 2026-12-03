import { ChevronRight, FolderGit2 } from "lucide-react";
import { memo } from "react";
import { type ThreadChild, childPhase, executorFace, leadLine } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { AgentFace } from "../agents/AgentFace";
import { useOpen } from "./open";
import { useTimelineScope } from "./timeline-context";
import { useNow } from "./use-now";
import { spanLabel } from "./words";

const crowded = 8;
const kept = 5;

function spanOf(child: ThreadChild, now: number, active: boolean): number | null {
  if (child.startedAt === null) {
    return null;
  }
  const end = child.endedAt ?? (active ? now : null);
  return end === null ? null : Math.max(0, end - child.startedAt);
}

const ChildLine = memo(function ChildLine({ child }: { readonly child: ThreadChild }) {
  const text = useText();
  const words = text.timeline.agents;
  const { catalog, openAgent, pickedAgent } = useTimelineScope();
  const current = pickedAgent?.kind === "thread" && pickedAgent.threadId === child.threadId;
  const phase = childPhase(child);
  const active = phase === "queued" || phase === "working" || phase === "waiting";
  const now = useNow(active && phase !== "queued" && child.startedAt !== null);
  const span = spanOf(child, now, active && phase !== "queued");
  const face = executorFace(catalog, child.executor);
  const reason = phase === "failed" ? leadLine(child.result) : null;
  const facts = [
    child.title,
    face.label,
    child.mode === null ? null : words.ceiling(text.composer.modeNames[child.mode]),
    child.isolated ? words.isolated : null,
  ].filter((fact) => fact !== null);
  return (
    <li data-slot="child" data-state={phase} className="min-w-0">
      <button
        type="button"
        title={facts.join(" · ")}
        aria-current={current || undefined}
        className="group/child flex min-h-7 w-full min-w-0 flex-wrap items-center gap-x-2 rounded-md px-1.5 text-start outline-none focus-visible:ring-1 focus-visible:ring-ring/60 aria-[current]:bg-card aria-[current]:shadow-xs dark:aria-[current]:bg-foreground/[0.14] dark:aria-[current]:shadow-none"
        onClick={() => {
          openAgent({ kind: "thread", threadId: child.threadId });
        }}
      >
        <AgentFace family={face.family} className="size-4 shadow-none ring-0" />
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span
            className={cn(
              "min-w-0 truncate text-ui-caption font-medium text-foreground/90 group-hover/child:text-foreground",
              phase === "working" && "ink-busy",
              (phase === "queued" || phase === "cancelled") && "font-normal text-muted-foreground",
            )}
          >
            {child.title}
          </span>
          {face.label === null ? null : (
            <span className="min-w-0 shrink-[100] truncate text-ui-micro text-muted-foreground/70">
              {face.label}
            </span>
          )}
          {child.isolated ? (
            <FolderGit2
              aria-label={words.isolated}
              className="size-3 shrink-0 self-center stroke-[1.8] text-muted-foreground/60"
            />
          ) : null}
        </span>
        <span className="flex shrink-0 items-baseline gap-2 text-ui-micro text-muted-foreground tabular-nums">
          {phase === "working" ? null : (
            <span
              className={cn(
                phase === "waiting" && "font-medium text-(--highlight)",
                phase === "failed" && "text-destructive",
              )}
            >
              {text.timeline.children[phase]}
            </span>
          )}
          {span === null || span < 1000 ? null : <span>{spanLabel(text, span)}</span>}
        </span>
        <ChevronRight
          aria-hidden
          className="size-3 shrink-0 stroke-[1.8] text-muted-foreground/50 group-hover/child:text-foreground"
        />
        {reason === null ? null : (
          <span className="line-clamp-2 min-w-0 basis-full pb-1.5 pl-6 text-ui-micro [overflow-wrap:anywhere] text-destructive/85">
            {reason}
          </span>
        )}
      </button>
    </li>
  );
});

export const ChildRows = memo(function ChildRows({
  items,
}: {
  readonly items: readonly ThreadChild[];
}) {
  const text = useText();
  const words = text.timeline.agents;
  const { catalog, openAgent } = useTimelineScope();
  const [first] = items;
  const [open, toggle] = useOpen(`children:${first?.id ?? ""}`, items.length === 1);
  const phases = items.map((child) => childPhase(child));
  const asks = phases.filter((phase) => phase === "waiting").length;
  const active = phases.filter((phase) => phase === "working" || phase === "queued").length;
  const failed = phases.filter((phase) => phase === "failed").length;
  const ended = items.length - asks - active;
  const live = asks + active > 0;
  const now = useNow(live);
  const starts = items.flatMap((child) => (child.startedAt === null ? [] : [child.startedAt]));
  const ends = items.flatMap((child) => (child.endedAt === null ? [] : [child.endedAt]));
  const span =
    starts.length === 0 ? null : (live ? now : Math.max(...ends, ...starts)) - Math.min(...starts);
  const summary = [
    asks > 0 ? words.asks(asks) : null,
    active > 0 ? words.active(active) : null,
    ended > 0 ? words.ended(ended) : null,
  ].filter((part) => part !== null);
  const urgent = items.filter((child) => childPhase(child) === "waiting");
  const shown =
    items.length <= crowded
      ? items
      : [...urgent, ...items.filter((child) => !urgent.includes(child))].slice(
          0,
          Math.max(urgent.length, kept),
        );
  if (first === undefined) {
    return null;
  }
  if (items.length === 1) {
    return (
      <ul data-slot="children" className="m-0 flex min-w-0 list-none flex-col p-0">
        <ChildLine child={first} />
      </ul>
    );
  }
  return (
    <div data-slot="children" data-open={open ? "" : undefined} className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        data-slot="children-group"
        className={cn(
          "group/kids flex h-8 w-full min-w-0 items-center gap-2.5 rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
          open || live ? "text-foreground" : "text-muted-foreground hover:text-foreground",
        )}
        onClick={toggle}
      >
        <span className="flex shrink-0 items-center -space-x-1.5">
          {items.slice(0, 3).map((child) => (
            <AgentFace key={child.id} family={executorFace(catalog, child.executor).family} />
          ))}
          {items.length > 3 ? (
            <span className="relative grid h-5 min-w-5 place-items-center rounded-full bg-muted px-1 text-ui-micro font-medium text-muted-foreground tabular-nums ring-2 ring-background">
              {`+${String(items.length - 3)}`}
            </span>
          ) : null}
        </span>
        <span className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="shrink-0 text-ui-label font-medium">
            {text.timeline.subagents(items.length)}
          </span>
          <span
            className={cn(
              "min-w-0 truncate text-ui-caption",
              asks > 0
                ? "text-(--highlight)"
                : failed > 0 && !live
                  ? "text-destructive"
                  : "text-muted-foreground",
              live && asks === 0 && "ink-busy",
            )}
          >
            {summary.join(" · ")}
          </span>
        </span>
        {span === null || span < 1000 ? null : (
          <span className="shrink-0 text-ui-micro text-muted-foreground tabular-nums">
            {spanLabel(text, span)}
          </span>
        )}
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3 shrink-0 stroke-[1.8] opacity-60 transition-transform duration-150",
            open && "rotate-90",
          )}
        />
      </button>
      {open ? (
        <ul className="m-0 mt-1 mb-1 flex list-none flex-col rounded-lg bg-foreground/[0.045] p-0.5">
          {shown.map((child) => (
            <ChildLine key={child.id} child={child} />
          ))}
          {shown.length === items.length ? null : (
            <li className="min-w-0">
              <button
                type="button"
                data-slot="children-more"
                className="group/child flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-start text-ui-caption text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
                onClick={() => {
                  openAgent(null);
                }}
              >
                <span className="min-w-0 flex-1 truncate pl-6">
                  {words.all(items.length - shown.length)}
                </span>
                <ChevronRight aria-hidden className="size-3 shrink-0 stroke-[1.8] opacity-60" />
              </button>
            </li>
          )}
        </ul>
      ) : null}
    </div>
  );
});

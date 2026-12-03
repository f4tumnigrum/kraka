import { ArrowUpRight, ChevronRight } from "lucide-react";
import { memo } from "react";
import {
  type Entry,
  type ThreadChild,
  type ThreadMessage,
  executorFace,
  leadLine,
} from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { AgentFace } from "../agents/AgentFace";
import { ActionButton } from "./MessageActions";
import { useOpen } from "./open";
import { Prose } from "./Prose";
import { useTimelineScope } from "./timeline-context";
import { clockLabel, fullTime } from "./words";

const ReplyRow = memo(function ReplyRow({
  message,
  child,
  alone,
}: {
  readonly message: ThreadMessage;
  readonly child: ThreadChild | null;
  readonly alone: boolean;
}) {
  const text = useText();
  const words = text.timeline.agents;
  const { catalog, language, openAgent } = useTimelineScope();
  const [open, toggle] = useOpen(`reply:${message.id}`, alone);
  const face = executorFace(catalog, child?.executor ?? null);
  const title = child?.title ?? null;
  const preview = leadLine(message.text);
  return (
    <li
      data-slot="reply"
      data-open={open ? "" : undefined}
      className="min-w-0 rounded-lg bg-foreground/[0.045]"
    >
      <div className="flex min-h-8 min-w-0 items-center gap-1 pr-1 pl-2">
        <button
          type="button"
          aria-expanded={open}
          aria-label={words.replyFrom(title)}
          className="group/reply flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md text-start outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
          onClick={toggle}
        >
          <AgentFace family={face.family} className="size-4 shadow-none ring-0" />
          <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
            <span className="min-w-0 truncate text-ui-caption font-medium text-foreground/90 group-hover/reply:text-foreground">
              {title ?? words.replyFrom(null)}
            </span>
            {face.label === null ? null : (
              <span className="min-w-0 shrink-[100] truncate text-ui-micro text-muted-foreground/70">
                {face.label}
              </span>
            )}
            <ChevronRight
              aria-hidden
              className={cn(
                "size-3 shrink-0 self-center stroke-[1.8] text-muted-foreground/60 transition-transform duration-150 group-hover/reply:text-foreground",
                open && "rotate-90",
              )}
            />
          </span>
          {message.at === null ? null : (
            <time
              className="shrink-0 text-ui-micro text-muted-foreground tabular-nums"
              title={fullTime(language, message.at)}
            >
              {clockLabel(language, message.at)}
            </time>
          )}
        </button>
        {child === null ? null : (
          <ActionButton
            icon={ArrowUpRight}
            label={text.timeline.openThread}
            confirms={false}
            onAct={() => {
              openAgent({ kind: "thread", threadId: child.threadId });
            }}
          />
        )}
      </div>
      {open ? (
        <div className="tool-prose mx-0.5 mb-0.5 min-w-0 rounded-md bg-card px-3 py-2 dark:bg-background/60">
          <Prose text={message.text} live={message.streaming} />
        </div>
      ) : preview === null ? null : (
        <p className="m-0 line-clamp-2 min-w-0 pr-3 pb-2 pl-8 text-ui-caption [overflow-wrap:anywhere] text-muted-foreground">
          {preview}
        </p>
      )}
    </li>
  );
});

const crowded = 6;
const kept = 3;

export const ReplyRows = memo(function ReplyRows({
  entry,
}: {
  readonly entry: Extract<Entry, { type: "replies" }>;
}) {
  const text = useText();
  const [all, toggle] = useOpen(`${entry.key}:all`);
  const folds = entry.messages.length > crowded && !all;
  const from = folds ? entry.messages.length - kept : 0;
  return (
    <div data-slot="replies" className="flex min-w-0 flex-col gap-1">
      {entry.messages.length > crowded ? (
        <button
          type="button"
          data-slot="replies-more"
          aria-expanded={all}
          className="flex h-7 min-w-0 items-center gap-1.5 self-start rounded-md text-ui-label text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
          onClick={toggle}
        >
          <span className="truncate">
            {all ? text.timeline.agents.fewer : text.timeline.agents.moreReplies(from)}
          </span>
          <ChevronRight
            aria-hidden
            className={cn(
              "size-3 shrink-0 stroke-[1.8] opacity-60 transition-transform duration-150",
              all && "rotate-90",
            )}
          />
        </button>
      ) : null}
      <ul className="m-0 flex min-w-0 list-none flex-col gap-1 p-0">
        {entry.messages.slice(from).map((message, index) => (
          <ReplyRow
            key={message.id}
            message={message}
            child={entry.children[from + index] ?? null}
            alone={entry.messages.length === 1}
          />
        ))}
      </ul>
    </div>
  );
});

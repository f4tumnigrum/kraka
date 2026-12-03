import { ChevronDown } from "lucide-react";
import { memo, useMemo, useState } from "react";
import type { Language, Turn } from "@kraka/interface-core";
import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/utils";
import type { ThreadSession } from "../../../platform/contract";
import { explain } from "../../../shared/i18n/conversations";
import { useText } from "../../../shared/i18n/text";
import { askPrimary } from "../asks/AskStrip";
import { ComposerDrawer } from "./ComposerDrawer";
import { QueueRow, type QueueRowActions } from "./QueueRow";

type QueueSession = Pick<
  ThreadSession,
  "sendQueuedNow" | "editQueued" | "cancelQueued" | "reorderQueue" | "releaseQueue"
>;

export const QueueDrawer = memo(function QueueDrawer({
  queue,
  session,
  stacked,
  language,
}: {
  readonly queue: readonly Turn[];
  readonly session: QueueSession;
  readonly stacked: boolean;
  readonly language: Language;
}) {
  const text = useText();
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const order = useMemo(() => queue.map((turn) => turn.round.id), [queue]);
  const actions = useMemo((): QueueRowActions => {
    const attempt = (run: Promise<void>): Promise<void> => {
      setFailure(null);
      return run.catch((error: unknown) => {
        setFailure({ error });
        throw error;
      });
    };
    const place = (roundId: string, at: number): void => {
      const from = order.indexOf(roundId);
      const to = Math.max(0, Math.min(order.length - 1, at));
      if (from === -1 || from === to) {
        return;
      }
      const next = order.filter((known) => known !== roundId);
      next.splice(to, 0, roundId);
      attempt(session.reorderQueue(next)).catch(() => undefined);
    };
    return {
      sendNow: (roundId) => attempt(session.sendQueuedNow(roundId)),
      edit: (roundId, next) => attempt(session.editQueued(roundId, next)),
      remove: (roundId) => attempt(session.cancelQueued(roundId)),
      move: (roundId, by) => {
        place(roundId, order.indexOf(roundId) + by);
      },
      drag: setDragging,
      drop: (onto) => {
        if (dragging !== null) {
          place(dragging, order.indexOf(onto));
        }
        setDragging(null);
      },
    };
  }, [session, order, dragging]);
  const [first] = queue;
  if (first === undefined) {
    return null;
  }
  const held = queue.some((turn) => turn.round.state === "held");
  const open = chosen ?? !stacked;
  return (
    <ComposerDrawer kind="queue" label={text.timeline.queued} inset={stacked}>
      <header className="flex h-8 min-w-0 items-center gap-2 pr-2 pl-3">
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? text.queue.collapse : text.queue.expand}
          className="group/lead flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm text-start outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
          onClick={() => {
            setChosen(!open);
          }}
        >
          <span className="shrink-0 text-ui-caption font-medium text-foreground/85 tabular-nums">
            {text.queue.count(queue.length)}
          </span>
          {open ? null : (
            <span className="min-w-0 truncate text-ui-caption text-muted-foreground">
              {first.prompt?.text ?? ""}
            </span>
          )}
          <ChevronDown
            aria-hidden
            className={cn(
              "size-3 shrink-0 stroke-[1.9] text-muted-foreground/70 transition-transform duration-150 group-hover/lead:text-foreground",
              !open && "-rotate-90",
            )}
          />
        </button>
        {failure === null ? null : (
          <span role="alert" className="min-w-0 truncate text-ui-caption text-destructive">
            {explain(text, language, failure.error)}
          </span>
        )}
        {held ? (
          <span className="flex shrink-0 items-center gap-2 text-ui-caption text-muted-foreground">
            {text.queue.paused}
            <Button
              size="xs"
              className={askPrimary}
              onClick={() => {
                setFailure(null);
                session.releaseQueue().catch((error: unknown) => {
                  setFailure({ error });
                });
              }}
            >
              {text.queue.resume}
            </Button>
          </span>
        ) : null}
      </header>
      {open ? (
        <ul className="scrollbar-none m-0 flex max-h-[8.75rem] list-none flex-col overflow-y-auto overscroll-contain px-1 pb-1">
          {queue.map((turn, index) => (
            <QueueRow
              key={turn.key}
              turn={turn}
              index={index}
              dragged={dragging === turn.round.id}
              actions={actions}
            />
          ))}
        </ul>
      ) : null}
    </ComposerDrawer>
  );
});

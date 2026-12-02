import { ArrowUp, Pencil, X } from "lucide-react";
import { memo, useState } from "react";
import type { Turn } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import type { ThreadSession } from "../../../platform/contract";
import { useText } from "../../../shared/i18n/text";
import { ActionButton } from "../timeline/MessageActions";

const shownAtRest = 3;

const QueuedMessage = memo(function QueuedMessage({
  turn,
  session,
}: {
  readonly turn: Turn;
  readonly session: ThreadSession;
}) {
  const text = useText();
  const body = turn.prompt?.text ?? "";
  const [editing, setEditing] = useState<string | null>(null);
  if (editing !== null) {
    const save = (): void => {
      const next = editing.trim();
      if (next === "") {
        return;
      }
      void session.editQueued(turn.round.id, next).then(
        () => {
          setEditing(null);
        },
        () => undefined,
      );
    };
    return (
      <li data-slot="queued" data-editing="" className="flex flex-col items-end gap-1">
        <textarea
          value={editing}
          rows={Math.min(8, Math.max(2, editing.split("\n").length))}
          aria-label={text.timeline.editQueued}
          // biome-ignore lint/a11y/noAutofocus: the field replaces the message the person chose to edit
          autoFocus
          className="w-[min(100%,38rem)] resize-none rounded-2xl bg-(--control) px-3.5 py-2 font-reading text-content-body text-foreground ring-1 ring-(--highlight)/45 outline-none"
          onChange={(event) => {
            setEditing(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              setEditing(null);
            } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              save();
            }
          }}
        />
        <div className="flex items-center gap-3 px-1 text-ui-caption">
          <button
            type="button"
            className="rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
            onClick={() => {
              setEditing(null);
            }}
          >
            {text.timeline.cancel}
          </button>
          <button
            type="button"
            disabled={editing.trim() === ""}
            className="rounded-sm font-medium text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-40"
            onClick={save}
          >
            {text.timeline.submit}
          </button>
        </div>
      </li>
    );
  }
  return (
    <li data-slot="queued" className="group/queued flex items-center justify-end gap-1">
      <div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-focus-within/queued:opacity-100 group-hover/queued:opacity-100 [@media(hover:none)]:opacity-100">
        <ActionButton
          icon={ArrowUp}
          label={text.timeline.sendNow}
          confirms={false}
          onAct={() => session.sendQueuedNow(turn.round.id)}
        />
        <ActionButton
          icon={Pencil}
          label={text.timeline.editQueued}
          confirms={false}
          onAct={() => {
            setEditing(body);
          }}
        />
        <ActionButton
          icon={X}
          label={text.timeline.removeQueued}
          confirms={false}
          onAct={() => session.cancelQueued(turn.round.id)}
        />
      </div>
      <p className="line-clamp-3 max-w-[min(85%,34rem)] min-w-0 rounded-2xl border border-dashed border-foreground/20 px-3.5 py-2 font-reading text-content-body [overflow-wrap:anywhere] whitespace-pre-wrap text-foreground/80">
        {body}
      </p>
    </li>
  );
});

export const QueueList = memo(function QueueList({
  queue,
  session,
}: {
  readonly queue: readonly Turn[];
  readonly session: ThreadSession;
}) {
  const text = useText();
  const [all, setAll] = useState(false);
  const [failed, setFailed] = useState(false);
  if (queue.length === 0) {
    return null;
  }
  const held = queue.some((turn) => turn.round.state === "held");
  const shown = all || queue.length <= shownAtRest ? queue : queue.slice(0, shownAtRest - 1);
  const hidden = queue.length - shown.length;
  return (
    <section
      data-slot="queue"
      aria-label={text.timeline.queued}
      className="mb-2 flex flex-col gap-1.5"
    >
      <div className="flex h-5 items-center justify-end gap-2 px-1 text-ui-micro text-muted-foreground">
        <span>{held ? text.composer.held : text.timeline.queued}</span>
        {held ? (
          <button
            type="button"
            aria-label={text.composer.releaseLabel}
            className={cn(
              "rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60",
              failed ? "text-destructive" : "text-(--highlight)",
            )}
            onClick={() => {
              setFailed(false);
              session.releaseQueue().catch(() => {
                setFailed(true);
              });
            }}
          >
            {text.composer.release}
          </button>
        ) : null}
      </div>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {shown.map((turn) => (
          <QueuedMessage key={turn.key} turn={turn} session={session} />
        ))}
      </ul>
      {queue.length <= shownAtRest ? null : (
        <button
          type="button"
          aria-expanded={all}
          className="self-end rounded-sm px-1 text-ui-caption text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
          onClick={() => {
            setAll((current) => !current);
          }}
        >
          {all ? text.timeline.showLess : text.timeline.moreWork(hidden)}
        </button>
      )}
    </section>
  );
});

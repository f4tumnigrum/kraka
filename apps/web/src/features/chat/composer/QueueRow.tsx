import { ArrowUp, Check, Pencil, X } from "lucide-react";
import { memo, useState, type DragEvent, type KeyboardEvent } from "react";
import type { Turn } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { Tip } from "../../conversations/sidebar/Tip";
import { actionShape } from "../timeline/MessageActions";

const act =
  "grid size-6 shrink-0 place-items-center rounded-md outline-none transition-colors duration-100 focus-visible:ring-1 focus-visible:ring-ring/60";

export interface QueueRowActions {
  readonly sendNow: (roundId: string) => Promise<void>;
  readonly edit: (roundId: string, text: string) => Promise<void>;
  readonly remove: (roundId: string) => Promise<void>;
  readonly move: (roundId: string, by: number) => void;
  readonly drag: (roundId: string | null) => void;
  readonly drop: (onto: string) => void;
}

export const QueueRow = memo(function QueueRow({
  turn,
  index,
  dragged,
  actions,
}: {
  readonly turn: Turn;
  readonly index: number;
  readonly dragged: boolean;
  readonly actions: QueueRowActions;
}) {
  const text = useText();
  const id = turn.round.id;
  const body = turn.prompt?.text ?? "";
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);

  if (editing !== null) {
    const save = (): void => {
      const next = editing.trim();
      if (next === "") {
        return;
      }
      actions.edit(id, next).then(
        () => {
          setEditing(null);
        },
        () => undefined,
      );
    };
    return (
      <li
        data-slot="queued"
        data-editing=""
        className="flex min-w-0 items-start gap-2 rounded-md bg-foreground/[0.05] py-0.5 pr-1 pl-2"
      >
        <span
          aria-hidden
          className="w-3 shrink-0 py-1 text-start text-ui-micro leading-5 text-muted-foreground/60 tabular-nums"
        >
          {String(index + 1)}
        </span>
        <textarea
          value={editing}
          rows={Math.min(4, Math.max(1, editing.split("\n").length))}
          aria-label={text.timeline.editQueued}
          // biome-ignore lint/a11y/noAutofocus: the field replaces the message the person chose to edit
          autoFocus
          className="min-w-0 flex-1 resize-none bg-transparent py-1 text-ui-label leading-5 text-foreground outline-none"
          onChange={(event) => {
            setEditing(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setEditing(null);
            } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              save();
            }
          }}
        />
        <button
          type="button"
          aria-label={text.queue.save}
          disabled={editing.trim() === ""}
          className={cn(actionShape, "text-foreground")}
          onClick={save}
        >
          <Check aria-hidden className="size-3.5 stroke-[1.9]" />
        </button>
        <button
          type="button"
          aria-label={text.timeline.cancel}
          className={actionShape}
          onClick={() => {
            setEditing(null);
          }}
        >
          <X aria-hidden className="size-3.5 stroke-[1.8]" />
        </button>
      </li>
    );
  }

  const keyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      actions.move(id, event.key === "ArrowUp" ? -1 : 1);
    }
  };
  const dragOver = (event: DragEvent<HTMLLIElement>): void => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setOver(true);
  };
  return (
    <li
      data-slot="queued"
      data-open={open ? "" : undefined}
      draggable
      className={cn(
        "group/queued relative flex min-h-7 min-w-0 items-start gap-2 rounded-md pr-1 pl-2 transition-[background-color,opacity] duration-100",
        dragged && "opacity-40",
        over && !dragged && "bg-foreground/[0.06]",
      )}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", body);
        actions.drag(id);
      }}
      onDragEnd={() => {
        setOver(false);
        actions.drag(null);
      }}
      onDragOver={dragOver}
      onDragLeave={() => {
        setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        actions.drop(id);
      }}
    >
      <span
        aria-hidden
        className="w-3 shrink-0 py-1 text-start text-ui-micro leading-5 text-muted-foreground/60 tabular-nums"
      >
        {String(index + 1)}
      </span>
      <button
        type="button"
        aria-expanded={open}
        title={open ? undefined : body}
        className="min-w-0 flex-1 cursor-default rounded-sm py-1 text-start text-ui-label leading-5 text-foreground/80 outline-none transition-colors duration-100 group-hover/queued:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
        onClick={() => {
          setOpen((current) => !current);
        }}
        onKeyDown={keyDown}
      >
        <span
          className={cn(
            "block",
            open
              ? "line-clamp-6 pr-[4.75rem] whitespace-pre-wrap [overflow-wrap:anywhere]"
              : "queue-line overflow-hidden whitespace-nowrap",
          )}
        >
          {body}
        </span>
      </button>
      <div className="absolute top-0.5 right-1 flex h-6 items-center opacity-0 transition-opacity duration-100 group-focus-within/queued:opacity-100 group-hover/queued:opacity-100 [@media(hover:none)]:opacity-100">
        <Tip label={text.timeline.sendNow} side="top">
          <button
            type="button"
            aria-label={text.timeline.sendNow}
            className={cn(act, "text-(--highlight) hover:bg-(--highlight)/10")}
            onClick={() => {
              actions.sendNow(id).catch(() => undefined);
            }}
          >
            <ArrowUp aria-hidden className="size-3.5 stroke-[2]" />
          </button>
        </Tip>
        <Tip label={text.timeline.editQueued} side="top">
          <button
            type="button"
            aria-label={text.timeline.editQueued}
            className={cn(act, "text-muted-foreground hover:text-foreground")}
            onClick={() => {
              setEditing(body);
            }}
          >
            <Pencil aria-hidden className="size-3.5 stroke-[1.8]" />
          </button>
        </Tip>
        <Tip label={text.timeline.removeQueued} side="top">
          <button
            type="button"
            aria-label={text.timeline.removeQueued}
            className={cn(act, "text-muted-foreground hover:text-destructive")}
            onClick={() => {
              actions.remove(id).catch(() => undefined);
            }}
          >
            <X aria-hidden className="size-3.5 stroke-[1.8]" />
          </button>
        </Tip>
      </div>
    </li>
  );
});

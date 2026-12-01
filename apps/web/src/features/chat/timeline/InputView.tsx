import { FileText, Paperclip } from "lucide-react";
import { memo, useState } from "react";
import type {
  InputView as InputPartView,
  ItemNode,
  Text,
  TurnCauseRef,
  TurnRow,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { useTimelineScope } from "./timeline-context";
import { bytesLabel } from "./words";

const foldAfter = 900;

function causeLine(text: Text, cause: TurnCauseRef): string {
  switch (cause.kind) {
    case "continue_after_interrupt":
      return text.timeline.causes.continue;
    case "compact":
      return text.timeline.causes.compact;
    case "spontaneous":
      return text.timeline.causes.spontaneous;
    case "fork_input":
      return text.timeline.causes.forkInput;
    case "interject_overflow":
      return text.timeline.causes.interjectOverflow;
    case "subagent_input":
      return text.timeline.causes.fromParentAgent;
    default:
      return text.timeline.causes.unknown(cause.kind);
  }
}

function Part({ part }: { readonly part: InputPartView }) {
  const text = useText();
  const { language } = useTimelineScope();
  const [open, setOpen] = useState(false);
  switch (part.type) {
    case "text":
    case "command": {
      const body = part.text?.text ?? "";
      const cut =
        part.text !== undefined && part.text.bytes > new TextEncoder().encode(body).length;
      const long = body.length > foldAfter;
      return (
        <div className="min-w-0">
          <p className="font-reading text-content-body [overflow-wrap:anywhere] whitespace-pre-wrap">
            {long && !open ? `${body.slice(0, foldAfter)}…` : body}
            {cut && (open || !long) ? "…" : null}
          </p>
          {long ? (
            <button
              type="button"
              className="mt-1 rounded-sm text-ui-caption text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
              aria-expanded={open}
              onClick={() => {
                setOpen((current) => !current);
              }}
            >
              {open ? text.timeline.showLess : text.timeline.showMore}
            </button>
          ) : null}
        </div>
      );
    }
    case "file_ref":
      return (
        <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-code text-foreground/85">
          <FileText className="size-3 shrink-0 stroke-[1.8] opacity-70" aria-hidden />
          <span className="truncate">{part.path ?? part.name ?? ""}</span>
        </span>
      );
    case "image":
    case "attachment": {
      const name = part.name ?? (part.type === "image" ? text.timeline.image : "");
      return (
        <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-foreground/[0.06] px-1.5 py-0.5 text-ui-caption text-foreground/85">
          <Paperclip className="size-3 shrink-0 stroke-[1.8] opacity-70" aria-hidden />
          <span className="truncate">
            {part.ref?.bytes === undefined
              ? name
              : text.timeline.attachment(name, bytesLabel(language, part.ref.bytes))}
          </span>
        </span>
      );
    }
  }
}

export const InputView = memo(function InputView({
  node,
  turn,
}: {
  readonly node: ItemNode;
  readonly turn: TurnRow | null;
}) {
  const text = useText();
  const data = node.row.data;
  if (data.kind !== "user_input") {
    return null;
  }
  const cause = data.cause;
  const plain = data.initiator === "user" && (cause === undefined || cause.kind === "fork_input");
  const texts = data.parts.filter((part) => part.type === "text" || part.type === "command");
  const chips = data.parts.filter((part) => part.type !== "text" && part.type !== "command");
  if (!plain) {
    return (
      <div data-slot="turn-cause" className="flex flex-col gap-1.5">
        <p className="text-ui-caption text-muted-foreground">
          {cause === undefined
            ? text.timeline.causes.unknown(data.initiator)
            : causeLine(text, cause)}
        </p>
        {data.parts.length === 0 ? null : (
          <div className="flex flex-col gap-1.5 text-foreground/85">
            {data.parts.map((part, index) => (
              <Part key={index} part={part} />
            ))}
          </div>
        )}
      </div>
    );
  }
  return (
    <div data-slot="turn-input" className="flex flex-col items-end gap-1">
      <div className="max-w-[min(100%,38rem)] min-w-0 rounded-2xl rounded-br-md bg-(--control) px-3.5 py-2 text-foreground ring-1 ring-(--section-edge)">
        {data.redacted === true ? (
          <p className="text-ui-body text-muted-foreground">{text.timeline.redacted}</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {texts.map((part, index) => (
              <Part key={index} part={part} />
            ))}
            {chips.length === 0 ? null : (
              <div className="flex flex-wrap gap-1">
                {chips.map((part, index) => (
                  <Part key={index} part={part} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {turn?.data.device_tier === "restricted" || cause?.kind === "fork_input" ? (
        <p className="text-ui-micro text-muted-foreground">
          {cause?.kind === "fork_input"
            ? text.timeline.causes.forkInput
            : text.timeline.fromRestricted}
        </p>
      ) : null}
    </div>
  );
});

import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";

const tallAfter = 352;

export function Bubble({
  text: body,
  dashed = false,
  children,
}: {
  readonly text: string;
  readonly dashed?: boolean;
  readonly children?: ReactNode;
}) {
  const text = useText();
  const content = useRef<HTMLParagraphElement>(null);
  const [tall, setTall] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const node = content.current;
    if (node !== null && body !== "") {
      setTall(node.scrollHeight >= tallAfter);
    }
  }, [body]);
  const clipped = tall && !open;
  return (
    <div
      data-slot="bubble"
      className={cn(
        "max-w-[min(100%,38rem)] min-w-0 rounded-2xl px-3.5 py-2 text-foreground",
        dashed
          ? "border border-dashed border-foreground/20"
          : "bg-(--control) ring-1 ring-(--section-edge)",
      )}
    >
      {body === "" ? null : (
        <p
          ref={content}
          className={cn(
            "font-reading text-content-body [overflow-wrap:anywhere] whitespace-pre-wrap",
            clipped &&
              "max-h-44 overflow-hidden [mask-image:linear-gradient(to_bottom,black_60%,transparent)]",
          )}
        >
          {body}
        </p>
      )}
      {children}
      {tall ? (
        <button
          type="button"
          aria-expanded={open}
          className="mt-1 rounded-sm text-ui-caption text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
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

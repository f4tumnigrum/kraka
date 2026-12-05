import { cn } from "../lib/utils";

export function MiddleText({
  text,
  tail = 14,
  className,
}: {
  readonly text: string;
  readonly tail?: number;
  readonly className?: string;
}) {
  const cut = Math.max(0, text.length - tail);
  return (
    <span title={text} className={cn("flex min-w-0 whitespace-pre", className)}>
      <span className="min-w-0 truncate">{text.slice(0, cut)}</span>
      <span className="shrink-0">{text.slice(cut)}</span>
    </span>
  );
}

import { Bot } from "lucide-react";
import type { AdapterFamily } from "@kraka/interface-core";
import { familyMarks } from "../../../components/marks/marks";
import { cn } from "../../../lib/utils";

export function AgentFace({
  family,
  className,
}: {
  readonly family: AdapterFamily | null;
  readonly className?: string;
}) {
  const Mark = family === null ? null : familyMarks[family];
  return (
    <span
      aria-hidden
      data-slot="agent-face"
      className={cn(
        "grid size-5 shrink-0 place-items-center rounded-full bg-card text-foreground/80 shadow-xs ring-2 ring-background dark:bg-muted",
        className,
      )}
    >
      {Mark === null ? <Bot className="size-3 stroke-[1.8]" /> : <Mark className="size-3" />}
    </span>
  );
}

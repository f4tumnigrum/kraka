import type { Language, QuotaLine } from "@kraka/interface-core";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { InkLine } from "../usage/InkLine";
import { lineName } from "../usage/quota-words";
import { resetLabel } from "../usage/reset-label";
import { note } from "../usage/usage-chrome";
import { rosterDrop, rosterGrid, rosterIndent } from "./executor-chrome";

const words = { plain: "", low: "text-caution", out: "text-destructive" } as const;

export function ExecutorLimit({
  line,
  ink,
  language,
  now,
}: {
  readonly line: QuotaLine;
  readonly ink: string;
  readonly language: Language;
  readonly now: number;
}) {
  const text = useText();
  const span = lineName(text, line);
  const toned =
    line.tone === "plain" ? ink : line.tone === "low" ? "var(--caution)" : "var(--destructive)";
  return (
    <div
      data-slot="executor-limit"
      data-tone={line.tone}
      className={cn(rosterGrid, "min-h-7 text-ui-caption tabular-nums")}
    >
      <span className={cn("min-w-0 truncate text-foreground/75", rosterIndent)}>
        {span}
        <span className="sr-only">
          {line.remaining === null
            ? text.quota.unknown(span)
            : text.quota.left(span, line.remaining)}
        </span>
      </span>
      <InkLine share={(line.remaining ?? 0) / 100} ink={toned} className={cn("h-5", rosterDrop)}>
        <span className={cn(note, words[line.tone])}>
          {line.remaining === null ? "—" : `${String(line.remaining)}%`}
        </span>
      </InkLine>
      <span className={cn(note, "min-w-0 truncate text-end")}>
        {line.resetAt === null ? "" : text.quota.resets(resetLabel(language, line.resetAt, now))}
      </span>
      <span />
    </div>
  );
}

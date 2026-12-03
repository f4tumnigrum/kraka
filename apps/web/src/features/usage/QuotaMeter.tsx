import type { Language, QuotaLine } from "@kraka/interface-core";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { InkLine } from "./InkLine";
import { lineName } from "./quota-words";
import { resetLabel } from "./reset-label";

const inks = {
  plain: "var(--foreground)",
  low: "var(--caution)",
  out: "var(--destructive)",
} as const;

const words = { plain: "text-foreground", low: "text-caution", out: "text-destructive" } as const;

export function QuotaMeter({
  line,
  language,
  now,
  roomy = false,
  ink,
}: {
  readonly roomy?: boolean;
  readonly ink?: string;
  readonly line: QuotaLine;
  readonly language: Language;
  readonly now: number;
}) {
  const text = useText();
  const span = lineName(text, line);
  return (
    <div data-slot="quota-meter" data-tone={line.tone} className="flex min-w-0 flex-col">
      <span className="sr-only">
        {line.remaining === null ? text.quota.unknown(span) : text.quota.left(span, line.remaining)}
      </span>
      <InkLine
        share={(line.remaining ?? 0) / 100}
        ink={line.tone === "plain" && ink !== undefined ? ink : inks[line.tone]}
        className={roomy ? "h-6" : "h-5"}
      >
        <span
          className={cn(
            "font-medium tabular-nums",
            roomy ? "text-ui-body" : "text-ui-caption",
            words[line.tone],
          )}
        >
          {line.remaining === null ? "—" : `${String(line.remaining)}%`}
        </span>
      </InkLine>
      <span
        className={cn(
          "flex min-w-0 items-baseline justify-between gap-3 text-muted-foreground tabular-nums",
          roomy ? "text-ui-caption" : "text-ui-micro",
        )}
      >
        <span className="min-w-0 truncate">{span}</span>
        {line.resetAt === null ? null : (
          <span className="shrink-0 text-muted-foreground/75">
            {text.quota.resets(resetLabel(language, line.resetAt, now))}
          </span>
        )}
      </span>
    </div>
  );
}

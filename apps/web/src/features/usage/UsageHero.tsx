import type { Language, UsageMetric, UsageReport } from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { UsageFigure } from "./UsageFigure";
import { note } from "./usage-chrome";
import { moneyLabel, shareLabel, tokensLabel } from "./usage-format";

export function UsageHero({
  report,
  metric,
  language,
}: {
  readonly report: UsageReport;
  readonly metric: UsageMetric;
  readonly language: Language;
}) {
  const text = useText();
  const cost = metric === "cost";
  const lead = [
    text.usage.threads(report.threads),
    cost
      ? text.usage.tokenCount(tokensLabel(language, report.tokens))
      : moneyLabel(language, report.cost),
  ];
  const fine = [
    [
      cost ? text.usage.apiEstimate : null,
      report.unpriced > 0 ? text.usage.unpricedShare(shareLabel(language, report.unpriced)) : null,
    ]
      .filter((held) => held !== null)
      .join(" · "),
    report.saved === null ? "" : `${text.usage.sums.saved} ${moneyLabel(language, report.saved)}`,
  ].filter((line) => line !== "");
  return (
    <div data-slot="usage-hero" className="flex min-w-0 flex-col">
      <UsageFigure
        language={language}
        kind={cost ? "money" : "tokens"}
        value={cost ? report.cost : report.tokens}
      />
      <p className="mt-3 text-ui-caption text-muted-foreground tabular-nums">{lead.join(" · ")}</p>
      {fine.map((line) => (
        <p key={line} className={`${note} first-of-type:mt-0.5`}>
          {line}
        </p>
      ))}
    </div>
  );
}

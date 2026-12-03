import type { Language, UsageMetric, UsageReport } from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { UsageBreakdown } from "./UsageBreakdown";
import { UsageChart } from "./UsageChart";
import { UsageHero } from "./UsageHero";
import { UsageMix } from "./UsageMix";
import { moneyLabel, shareLabel, tokensLabel } from "./usage-format";

export function UsageOverview({
  report,
  metric,
  language,
}: {
  readonly report: UsageReport;
  readonly metric: UsageMetric;
  readonly language: Language;
}) {
  const text = useText();
  const parts =
    metric === "cost"
      ? report.costKinds.map((slice) => ({
          key: slice.kind,
          label: text.usage.kinds[slice.kind],
          value: moneyLabel(language, slice.value),
          share: slice.share,
          percent: shareLabel(language, slice.share),
        }))
      : report.tokenKinds.map((slice) => ({
          key: slice.kind,
          label: text.usage.kinds[slice.kind],
          value: tokensLabel(language, slice.value),
          share: slice.share,
          percent: shareLabel(language, slice.share),
        }));
  if (report.tokens === 0) {
    return <p className="px-1 py-16 text-ui-body text-muted-foreground">{text.usage.none}</p>;
  }
  return (
    <div data-slot="usage-overview" className="flex min-w-0 flex-col gap-10 px-1 pt-3">
      <div className="grid min-w-0 items-end gap-x-14 gap-y-8 @min-[46rem]/usage:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
        <UsageHero report={report} metric={metric} language={language} />
        {parts.length === 0 ? null : <UsageMix title={text.usage.mixes[metric]} parts={parts} />}
      </div>
      <UsageChart report={report} metric={metric} language={language} />
      <UsageBreakdown report={report} metric={metric} language={language} />
    </div>
  );
}

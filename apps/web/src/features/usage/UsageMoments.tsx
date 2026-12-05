import type { Language, UsageMetric, UsageReport } from "@kraka/interface-core";
import { useState } from "react";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { InkLine } from "./InkLine";
import { note } from "./usage-chrome";
import { momentLabel, moneyLabel, tokensLabel } from "./usage-format";

const grid =
  "grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)_5.5rem_5rem] items-center gap-x-5 @max-[32rem]/table:grid-cols-[minmax(0,1fr)_5.5rem_5rem]";
const wide = "@max-[32rem]/table:hidden";
const shown = 14;

export function UsageMoments({
  report,
  metric,
  language,
}: {
  readonly report: UsageReport;
  readonly metric: UsageMetric;
  readonly language: Language;
}) {
  const text = useText();
  const [all, setAll] = useState(false);
  const rows = all ? report.moments : report.moments.slice(0, shown);
  const rest = report.moments.length - rows.length;
  const peak = Math.max(
    0,
    ...report.moments.map((moment) => (metric === "cost" ? moment.cost : moment.tokens)),
  );
  return (
    <div data-slot="usage-moments" className="@container/table flex min-w-0 flex-col">
      <table className="flex w-full min-w-0 flex-col">
        <thead className="flex flex-col">
          <tr className={cn(grid, note, "h-6")}>
            <th className="text-start font-normal">{text.usage.time}</th>
            <td className={wide} />
            <th className="text-end font-normal">{text.usage.metrics.cost}</th>
            <th className="text-end font-normal">{text.usage.metrics.tokens}</th>
          </tr>
        </thead>
        <tbody className="flex flex-col">
          {rows.map((moment) => (
            <tr key={moment.start} className={cn(grid, "h-7 text-ui-caption tabular-nums")}>
              <th scope="row" className="min-w-0 truncate text-start font-normal text-foreground">
                {momentLabel(language, moment.start, report.grain)}
              </th>
              <td aria-hidden className={cn("min-w-0", wide)}>
                <InkLine
                  share={peak === 0 ? 0 : (metric === "cost" ? moment.cost : moment.tokens) / peak}
                  className="h-5"
                />
              </td>
              <td className="text-end text-foreground">{moneyLabel(language, moment.cost)}</td>
              <td className="text-end text-foreground">{tokensLabel(language, moment.tokens)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rest > 0 ? (
        <button
          type="button"
          className="mt-1.5 h-6 self-start rounded-md text-ui-caption font-medium text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
          onClick={() => {
            setAll(true);
          }}
        >
          {text.usage.more(rest)}
        </button>
      ) : null}
    </div>
  );
}

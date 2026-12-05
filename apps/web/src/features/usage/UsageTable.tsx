import type { Language, UsageMetric, UsageReport } from "@kraka/interface-core";
import { familyMarks } from "../../components/marks/marks";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { InkLine } from "./InkLine";
import { note } from "./usage-chrome";
import { inkOf } from "./usage-colors";
import { moneyLabel, shareLabel, tokensLabel } from "./usage-format";

const grid =
  "grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)_5.5rem_5rem] items-center gap-x-5 @max-[32rem]/table:grid-cols-[minmax(0,1fr)_5.5rem_5rem]";
const wide = "@max-[32rem]/table:hidden";

export function UsageTable({
  report,
  metric,
  language,
}: {
  readonly report: UsageReport;
  readonly metric: UsageMetric;
  readonly language: Language;
}) {
  const text = useText();
  const tip = (share: number | null) =>
    share === null ? undefined : <span className={note}>{shareLabel(language, share)}</span>;
  return (
    <table data-slot="usage-table" className="@container/table flex w-full min-w-0 flex-col">
      <thead className="flex flex-col">
        <tr className={cn(grid, note, "h-6")}>
          <th className="text-start font-normal">{text.usage.bys.model}</th>
          <th className={cn("text-start font-normal", wide)}>{text.usage.share}</th>
          <th className="text-end font-normal">{text.usage.metrics.cost}</th>
          <th className="text-end font-normal">{text.usage.metrics.tokens}</th>
        </tr>
      </thead>
      {report.providers.map((provider) => {
        const Mark = provider.family === null ? null : familyMarks[provider.family];
        const ink = inkOf(provider.family);
        return (
          <tbody key={provider.instanceId} className="flex flex-col pt-2.5 first-of-type:pt-0">
            <tr className={cn(grid, "h-8 text-ui-caption tabular-nums")}>
              <th scope="rowgroup" className="flex min-w-0 items-center gap-2 text-start">
                {Mark === null ? (
                  <span className="size-3.5 shrink-0" />
                ) : (
                  <Mark className="size-3.5 shrink-0" />
                )}
                <span className="min-w-0 truncate font-medium text-foreground">
                  {provider.name}
                </span>
              </th>
              <td className={cn("min-w-0", wide)}>
                <InkLine share={provider.share} ink={ink} className="h-5">
                  {tip(provider.share)}
                </InkLine>
              </td>
              <td className="text-end font-medium text-foreground">
                {moneyLabel(language, provider.cost)}
              </td>
              <td className="text-end font-medium text-foreground">
                {tokensLabel(language, provider.tokens)}
              </td>
            </tr>
            {report.models
              .filter((model) => model.instanceId === provider.instanceId)
              .map((model) => (
                <tr key={model.key} className={cn(grid, "h-7 text-ui-caption tabular-nums")}>
                  <th
                    scope="row"
                    className="min-w-0 truncate pl-[22px] text-start font-normal text-foreground/75"
                  >
                    {model.name}
                  </th>
                  <td className={cn("min-w-0", wide)}>
                    <InkLine
                      share={model.share ?? 0}
                      ink={`color-mix(in oklab, ${ink} 55%, transparent)`}
                      className="h-5"
                    >
                      {tip(model.share)}
                    </InkLine>
                  </td>
                  <td className="text-end text-foreground/75">
                    {model.cost === null ? (
                      <span className="text-muted-foreground">{text.usage.noPrice}</span>
                    ) : (
                      moneyLabel(language, model.cost)
                    )}
                  </td>
                  <td className="text-end text-foreground/75">
                    {tokensLabel(language, model.tokens)}
                  </td>
                </tr>
              ))}
          </tbody>
        );
      })}
      <caption className="sr-only">{text.usage.mixes[metric]}</caption>
    </table>
  );
}

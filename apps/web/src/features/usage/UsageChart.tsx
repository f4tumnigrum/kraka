import {
  type Language,
  type UsageMetric,
  type UsageReport,
  moneyDecimals,
  valueAxis,
} from "@kraka/interface-core";
import { useId, useState } from "react";
import { useText } from "../../shared/i18n/text";
import { UsageChartTip } from "./UsageChartTip";
import { label, note, swatch } from "./usage-chrome";
import { inkOf } from "./usage-colors";
import { curve } from "./usage-curve";
import { axisLabel, axisValue, momentLabel, moneyLabel, tokensLabel } from "./usage-format";

const width = 960;
const height = 240;
const rule =
  "pointer-events-none absolute inset-x-0 h-px bg-linear-to-r from-foreground/10 via-foreground/8 to-transparent";

export function UsageChart({
  report,
  metric,
  language,
}: {
  readonly report: UsageReport;
  readonly metric: UsageMetric;
  readonly language: Language;
}) {
  const text = useText();
  const id = useId();
  const [picked, setPicked] = useState<number | null>(null);
  const count = report.starts.length;
  const kind = metric === "cost" ? "money" : "tokens";
  const value = (amount: number): string =>
    metric === "cost" ? moneyLabel(language, amount) : tokensLabel(language, amount);
  const peak = Math.max(0, ...report.providers.flatMap((provider) => provider.values));
  const scale = valueAxis(peak);
  const decimals = kind === "money" ? moneyDecimals(scale) : 0;
  const x = (index: number): number => (count <= 1 ? width / 2 : (index / (count - 1)) * width);
  const y = (amount: number): number => height - (amount / scale.top) * height;
  const across = (index: number): string => `${String((x(index) / width) * 100)}%`;
  const up = (amount: number): string => `${String((1 - amount / scale.top) * 100)}%`;
  const marks =
    count <= 1 ? [0] : [0, 0.25, 0.5, 0.75, 1].map((part) => Math.round(part * (count - 1)));
  const at = picked === null ? undefined : report.starts[picked];
  return (
    <figure data-slot="usage-chart" className="flex min-w-0 flex-col gap-7">
      <figcaption className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <span className={label}>{text.usage.charts[metric][report.grain]}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          {report.providers.map((provider) => (
            <span key={provider.instanceId} className={`${note} flex items-center gap-1.5`}>
              <span aria-hidden className={swatch} style={{ background: inkOf(provider.family) }} />
              {provider.name}
            </span>
          ))}
        </span>
      </figcaption>
      <div className="flex min-w-0">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div
            data-slot="usage-plot"
            className="relative h-48 min-w-0 touch-none"
            onPointerMove={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              const part = (event.clientX - box.left) / box.width;
              setPicked(Math.min(count - 1, Math.max(0, Math.round(part * (count - 1)))));
            }}
            onPointerLeave={() => {
              setPicked(null);
            }}
          >
            {scale.ticks.map((tick) => (
              <span key={tick} aria-hidden className={rule} style={{ top: up(tick) }}>
                <span className="absolute bottom-1 left-0 text-ui-nano text-muted-foreground/75 tabular-nums">
                  {axisValue(language, kind, tick, decimals)}
                </span>
              </span>
            ))}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-foreground/14"
            />
            <svg
              aria-hidden
              viewBox={`0 0 ${String(width)} ${String(height)}`}
              preserveAspectRatio="none"
              className="absolute inset-0 size-full overflow-visible"
            >
              <defs>
                {report.providers.map((provider, index) => (
                  <linearGradient
                    key={provider.instanceId}
                    id={`${id}-${String(index)}`}
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="0%" stopColor={inkOf(provider.family)} stopOpacity={0.16} />
                    <stop offset="100%" stopColor={inkOf(provider.family)} stopOpacity={0} />
                  </linearGradient>
                ))}
              </defs>
              {report.providers
                .map((provider, index) => ({ provider, index }))
                .reverse()
                .map(({ provider, index }) => {
                  const line = curve(
                    provider.values.map((amount, at) => ({ x: x(at), y: y(amount) })),
                  );
                  return (
                    <g key={provider.instanceId}>
                      <path
                        d={`${line}L${String(x(count - 1))},${String(height)}L${String(x(0))},${String(height)}Z`}
                        fill={`url(#${id}-${String(index)})`}
                      />
                      <path
                        d={line}
                        fill="none"
                        stroke={inkOf(provider.family)}
                        strokeWidth={1.5}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  );
                })}
            </svg>
            {picked === null || at === undefined ? null : (
              <>
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 w-px -translate-x-1/2 bg-linear-to-b from-transparent via-foreground/30 to-foreground/30"
                  style={{ left: across(picked) }}
                />
                {report.providers.map((provider) => {
                  const amount = provider.values[picked] ?? 0;
                  return amount <= 0 ? null : (
                    <span
                      key={provider.instanceId}
                      aria-hidden
                      className="pointer-events-none absolute size-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-background"
                      style={{
                        left: across(picked),
                        top: up(amount),
                        background: inkOf(provider.family),
                      }}
                    />
                  );
                })}
                <UsageChartTip
                  title={momentLabel(language, at, report.grain)}
                  total={text.usage.total}
                  totalValue={value(report.totals[picked] ?? 0)}
                  rows={report.providers
                    .map((provider) => ({ provider, amount: provider.values[picked] ?? 0 }))
                    .filter((row) => row.amount > 0)
                    .sort((a, b) => b.amount - a.amount)
                    .map((row) => ({ provider: row.provider, value: value(row.amount) }))}
                  side={x(picked) > width * 0.55 ? "left" : "right"}
                  offset={
                    x(picked) > width * 0.55
                      ? `calc(${String((1 - x(picked) / width) * 100)}% + 12px)`
                      : `calc(${across(picked)} + 12px)`
                  }
                />
              </>
            )}
          </div>
          <div
            aria-hidden
            className="relative h-3.5 text-ui-nano text-muted-foreground/75 tabular-nums"
          >
            {marks.map((index, order) => {
              const start = report.starts[index];
              return start === undefined ? null : (
                <span
                  key={index}
                  className={
                    order === 0
                      ? "absolute left-0"
                      : order === marks.length - 1
                        ? "absolute right-0"
                        : "absolute -translate-x-1/2"
                  }
                  style={
                    order === 0 || order === marks.length - 1 ? undefined : { left: across(index) }
                  }
                >
                  {axisLabel(language, start, report.grain)}
                </span>
              );
            })}
          </div>
        </div>
      </div>
    </figure>
  );
}

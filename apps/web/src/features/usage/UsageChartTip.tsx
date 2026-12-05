import type { UsageProvider } from "@kraka/interface-core";
import { MenuSurface } from "../../components/ui/menu-surface";
import { note, swatch } from "./usage-chrome";
import { inkOf } from "./usage-colors";

export function UsageChartTip({
  title,
  total,
  totalValue,
  rows,
  side,
  offset,
}: {
  readonly title: string;
  readonly total: string;
  readonly totalValue: string;
  readonly rows: readonly { readonly provider: UsageProvider; readonly value: string }[];
  readonly side: "left" | "right";
  readonly offset: string;
}) {
  return (
    <MenuSurface
      data-slot="usage-chart-tip"
      className="pointer-events-none absolute top-0 z-10 w-max min-w-[11.5rem]"
      style={side === "left" ? { right: offset } : { left: offset }}
    >
      <div className="flex flex-col gap-1 px-2.5 pt-2 pb-2 text-ui-caption tabular-nums">
        <p className={note}>{title}</p>
        {rows.map(({ provider, value }) => (
          <p key={provider.instanceId} className="flex items-center gap-2">
            <span aria-hidden className={swatch} style={{ background: inkOf(provider.family) }} />
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{provider.name}</span>
            <span className="font-medium text-foreground">{value}</span>
          </p>
        ))}
        {rows.length > 1 ? (
          <p className="flex items-center gap-2 pt-0.5 font-medium text-foreground">
            <span className="flex-1">{total}</span>
            <span>{totalValue}</span>
          </p>
        ) : null}
      </div>
    </MenuSurface>
  );
}

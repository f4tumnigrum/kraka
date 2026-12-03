import type { ReactNode } from "react";
import { label, note } from "../usage/usage-chrome";

export function ExecutorGrid({
  group,
  title,
  count,
  children,
}: {
  readonly group: string;
  readonly title: string;
  readonly count: number;
  readonly children: ReactNode;
}) {
  return (
    <section data-group={group} aria-label={title} className="flex min-w-0 flex-col gap-2.5">
      <h2 className={`${label} flex items-baseline gap-1.5 px-1`}>
        {title}
        <span className={`${note} font-normal text-muted-foreground/70`}>{count}</span>
      </h2>
      <div className="grid min-w-0 grid-cols-1 gap-3 @min-[34rem]/roster:grid-cols-2 @min-[50rem]/roster:grid-cols-3">
        {children}
      </div>
    </section>
  );
}

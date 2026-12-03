import type { ReactNode } from "react";
import { label } from "../usage/usage-chrome";

export function ExecutorBand({
  group,
  title,
  roomy = false,
  children,
}: {
  readonly group: string;
  readonly title: string;
  readonly roomy?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <section data-group={group} aria-label={title} className="flex min-w-0 flex-col gap-2">
      <h2 className={label}>{title}</h2>
      <div className={roomy ? "flex min-w-0 flex-col gap-3" : "flex min-w-0 flex-col gap-1"}>
        {children}
      </div>
    </section>
  );
}

import type { Crumb, Separator } from "@kraka/interface-core";
import { Fragment } from "react";
import { cn } from "../../lib/utils";

const kept = 3;

export function PathCrumbs({
  label,
  crumbs,
  separator,
  onSelect,
}: {
  readonly label: string;
  readonly crumbs: readonly Crumb[];
  readonly separator: Separator;
  readonly onSelect: (path: string) => void;
}) {
  const folded = crumbs.length > kept + 1;
  const shown = folded ? [crumbs[0], null, ...crumbs.slice(-kept)] : crumbs;
  return (
    <nav aria-label={label} className="flex max-w-[64%] min-w-0 shrink-0 items-center">
      <ol className="m-0 flex w-full min-w-0 list-none items-center overflow-hidden p-0 font-mono text-[length:calc(var(--type-code-size)*1.1)] text-muted-foreground">
        {shown.map((crumb, at) => {
          const first = at === 0;
          const last = at === shown.length - 1;
          const gap =
            first || shown[at - 1]?.label === "/" ? null : (
              <span aria-hidden className="shrink-0 px-0.5 text-muted-foreground/45">
                {separator}
              </span>
            );
          if (crumb === null || crumb === undefined)
            return (
              <Fragment key="fold">
                {gap}
                <li className="shrink-0 px-0.5 text-muted-foreground/70">…</li>
              </Fragment>
            );
          return (
            <Fragment key={crumb.path}>
              {gap}
              <li
                className={cn(
                  "flex min-w-0",
                  last ? "shrink" : first ? "shrink-0" : "min-w-[2.5em] shrink-[4]",
                )}
              >
                <button
                  type="button"
                  aria-current={last ? "location" : undefined}
                  title={crumb.path}
                  className={cn(
                    "min-w-0 truncate rounded-sm px-0.5 outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60",
                    last && "text-foreground/80",
                  )}
                  onClick={() => {
                    onSelect(crumb.path);
                  }}
                >
                  {crumb.label}
                </button>
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}

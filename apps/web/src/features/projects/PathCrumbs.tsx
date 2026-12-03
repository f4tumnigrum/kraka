import type { Crumb, Separator } from "@kraka/interface-core";
import { Fragment } from "react";

const kept = 4;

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
    <nav aria-label={label} className="min-h-5 min-w-0">
      <ol className="m-0 flex min-w-0 list-none items-center p-0 font-mono text-ui-micro text-muted-foreground">
        {shown.map((crumb, at) => {
          const last = at === shown.length - 1;
          const gap =
            at === 0 || shown[at - 1]?.label === "/" ? null : (
              <span aria-hidden className="shrink-0 px-px text-muted-foreground/50">
                {separator}
              </span>
            );
          if (crumb === null || crumb === undefined)
            return (
              <Fragment key="fold">
                {gap}
                <li className="shrink-0 px-0.5">…</li>
              </Fragment>
            );
          return (
            <Fragment key={crumb.path}>
              {gap}
              <li className={last ? "min-w-0 shrink-0" : "min-w-0 shrink"}>
                <button
                  type="button"
                  tabIndex={-1}
                  aria-current={last ? "location" : undefined}
                  title={crumb.path}
                  className={
                    last
                      ? "max-w-full truncate rounded-sm px-0.5 text-foreground/80 outline-none hover:text-foreground"
                      : "max-w-full truncate rounded-sm px-0.5 outline-none transition-colors duration-100 hover:text-foreground"
                  }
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

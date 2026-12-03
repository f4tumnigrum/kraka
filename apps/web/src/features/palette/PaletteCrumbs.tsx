import { ChevronRight } from "lucide-react";
import { Fragment } from "react";

export interface PaletteCrumb {
  readonly key: string;
  readonly label: string;
  readonly onSelect: () => void;
}

export function PaletteCrumbs({
  label,
  crumbs,
}: {
  readonly label: string;
  readonly crumbs: readonly PaletteCrumb[];
}) {
  return (
    <nav aria-label={label} className="min-w-0 flex-1">
      <ol className="m-0 flex min-w-0 list-none items-center gap-0.5 p-0 text-ui-caption">
        {crumbs.map((crumb, at) => {
          const last = at === crumbs.length - 1;
          return (
            <Fragment key={crumb.key}>
              {at === 0 ? null : (
                <ChevronRight
                  aria-hidden
                  className="size-3 shrink-0 stroke-[1.8] text-muted-foreground/60"
                />
              )}
              <li className={last ? "min-w-0 shrink" : "min-w-0 shrink-[3]"}>
                <button
                  type="button"
                  aria-current={last ? "page" : undefined}
                  className={
                    last
                      ? "max-w-full truncate rounded-sm px-0.5 font-medium text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
                      : "max-w-full truncate rounded-sm px-0.5 text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
                  }
                  onClick={crumb.onSelect}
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

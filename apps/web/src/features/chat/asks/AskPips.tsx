import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";

const most = 7;

const turn =
  "grid size-5 place-items-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-35";

export function AskPips({
  page,
  pages,
  onPage,
}: {
  readonly page: number;
  readonly pages: number;
  readonly onPage: (page: number) => void;
}) {
  const text = useText();
  if (pages < 2) {
    return null;
  }
  if (pages > most) {
    return (
      <nav data-slot="ask-pager" className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          aria-label={text.asks.previous}
          disabled={page === 0}
          className={turn}
          onClick={() => {
            onPage(page - 1);
          }}
        >
          <ChevronLeft aria-hidden className="size-3.5 stroke-[1.9]" />
        </button>
        <span className="min-w-7 text-center text-ui-micro text-muted-foreground tabular-nums">
          {text.asks.page(page + 1, pages)}
        </span>
        <button
          type="button"
          aria-label={text.asks.next}
          disabled={page >= pages - 1}
          className={turn}
          onClick={() => {
            onPage(page + 1);
          }}
        >
          <ChevronRight aria-hidden className="size-3.5 stroke-[1.9]" />
        </button>
      </nav>
    );
  }
  const numbers = Array.from({ length: pages }, (_, index) => index + 1);
  return (
    <nav
      data-slot="ask-pager"
      className="flex shrink-0 items-center"
      onKeyDown={(event) => {
        const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        const next = page + step;
        if (step !== 0 && next >= 0 && next < pages) {
          event.preventDefault();
          onPage(next);
          const pips = event.currentTarget.querySelectorAll<HTMLElement>("button");
          pips[next]?.focus();
        }
      }}
    >
      {numbers.map((number) => (
        <button
          key={number}
          type="button"
          aria-label={text.asks.page(number, pages)}
          aria-current={number === page + 1 ? "step" : undefined}
          tabIndex={number === page + 1 ? 0 : -1}
          className="group/pip grid h-6 place-items-center px-[3px] outline-none"
          onClick={() => {
            onPage(number - 1);
          }}
        >
          <span
            className={cn(
              "h-1.5 rounded-full transition-colors duration-150 group-focus-visible/pip:ring-2 group-focus-visible/pip:ring-ring/60",
              number === page + 1
                ? "w-4 bg-(--highlight)"
                : "w-1.5 bg-foreground/20 group-hover/pip:bg-foreground/45",
            )}
          />
        </button>
      ))}
    </nav>
  );
}

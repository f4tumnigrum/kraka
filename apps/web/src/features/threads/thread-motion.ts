import { useLayoutEffect, useRef, type RefObject } from "react";

const most = 40;
const glide: KeyframeAnimationOptions = { duration: 180, easing: "cubic-bezier(0.2, 0, 0, 1)" };
const arrive: KeyframeAnimationOptions = { duration: 160, easing: "ease-out" };

interface Spot {
  readonly zone: string;
  readonly top: number;
}

export function useRowMotion(area: RefObject<HTMLElement | null>, signature: string): void {
  const before = useRef<ReadonlyMap<string, Spot> | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: positions are read again whenever the order changes
  useLayoutEffect(() => {
    const element = area.current;
    if (element === null) return;
    const rows = [...element.querySelectorAll<HTMLElement>("[data-thread]")];
    const now = new Map<string, Spot>();
    for (const row of rows) {
      const id = row.dataset["thread"];
      const scroller = row.closest<HTMLElement>("[data-scroll]");
      if (id === undefined || scroller === null) continue;
      now.set(id, {
        zone: scroller.dataset["scroll"] ?? "",
        top:
          row.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top +
          scroller.scrollTop,
      });
    }
    const known = before.current;
    before.current = now;
    if (known === null || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const moves: (() => void)[] = [];
    for (const row of rows) {
      const id = row.dataset["thread"];
      const spot = id === undefined ? undefined : now.get(id);
      if (id === undefined || spot === undefined) continue;
      const was = known.get(id);
      if (was === undefined || was.zone !== spot.zone) {
        moves.push(() =>
          row.animate(
            [
              { opacity: 0, translate: "0 -6px" },
              { opacity: 1, translate: "0 0" },
            ],
            arrive,
          ),
        );
      } else if (Math.abs(was.top - spot.top) >= 1) {
        moves.push(() =>
          row.animate(
            [{ translate: `0 ${String(was.top - spot.top)}px` }, { translate: "0 0" }],
            glide,
          ),
        );
      }
    }
    if (moves.length <= most) for (const move of moves) move();
  }, [area, signature]);
}

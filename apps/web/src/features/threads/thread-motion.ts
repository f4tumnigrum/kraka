import { useLayoutEffect, useRef, type RefObject } from "react";

const most = 40;
const reach = 480;
const glide: KeyframeAnimationOptions = { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" };

interface Spot {
  readonly zone: string;
  readonly top: number;
}

function scrollerOf(row: HTMLElement) {
  return row.closest<HTMLElement>("[data-scroll]");
}

function zoneScroller(area: HTMLElement, zone: string) {
  return area.querySelector<HTMLElement>(`[data-scroll="${zone}"]`);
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
      const scroller = scrollerOf(row);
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
      if (was === undefined) continue;
      if (was.zone === spot.zone) {
        if (Math.abs(was.top - spot.top) >= 1)
          moves.push(() =>
            row.animate(
              [{ translate: `0 ${String(was.top - spot.top)}px` }, { translate: "0 0" }],
              glide,
            ),
          );
        continue;
      }
      const from = zoneScroller(element, was.zone);
      const shift =
        from === null
          ? null
          : from.getBoundingClientRect().top +
            was.top -
            from.scrollTop -
            row.getBoundingClientRect().top;
      if (shift !== null && Math.abs(shift) <= reach)
        moves.push(() =>
          row.animate([{ translate: `0 ${String(shift)}px` }, { translate: "0 0" }], glide),
        );
    }
    if (moves.length <= most) for (const move of moves) move();
  }, [area, signature]);
}

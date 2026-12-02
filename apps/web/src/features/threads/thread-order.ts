import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

const rest = 1000;
const grace = 1500;

export interface Steady<T> {
  readonly order: T;
  readonly release: () => void;
}

export function useSteadyOrder<T>(live: T, area: RefObject<HTMLElement | null>): Steady<T> {
  const [held, setHeld] = useState<{ readonly order: T } | null>(null);
  const latest = useRef(live);
  const exempt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    latest.current = live;
  }, [live]);

  const stop = useCallback((): void => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  useEffect(() => {
    const element = area.current;
    if (element === null) return;
    const drop = (): void => {
      stop();
      setHeld(null);
    };
    const move = (event: PointerEvent): void => {
      if (event.pointerType !== "mouse" || performance.now() < exempt.current) return;
      setHeld((known) => known ?? { order: latest.current });
      stop();
      timer.current = setTimeout(drop, rest);
    };
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerleave", drop);
    return () => {
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerleave", drop);
      stop();
    };
  }, [area, stop]);

  const release = useCallback((): void => {
    exempt.current = performance.now() + grace;
    stop();
    setHeld(null);
  }, [stop]);

  return { order: held === null ? live : held.order, release };
}

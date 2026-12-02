import { useEffect, useRef, useState, type RefObject } from "react";

export type DragOrigin = "pinned" | "active";

export type DropTarget =
  | { readonly kind: "pinned"; readonly index: number }
  | { readonly kind: "inbox" };

export interface Dragging {
  readonly id: string;
  readonly from: DragOrigin;
  readonly to: DropTarget | null;
  readonly line: number | null;
}

export interface Dropped {
  readonly id: string;
  readonly from: DragOrigin;
  readonly to: DropTarget;
}

interface Start {
  readonly id: string;
  readonly from: DragOrigin;
  readonly y: number;
  readonly x: number;
  readonly pointer: number;
}

const slop = 6;
const reach = 6;
const edge = 28;
const pace = 8;

function aim(element: HTMLElement, id: string, y: number): Pick<Dragging, "to" | "line"> {
  const zone = element.querySelector<HTMLElement>("[data-pins]");
  if (zone === null) return { to: null, line: null };
  if (y > zone.getBoundingClientRect().bottom + reach) return { to: { kind: "inbox" }, line: null };
  const scroller = zone.closest<HTMLElement>("[data-scroll]") ?? element;
  const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
  const rows = [...zone.querySelectorAll<HTMLElement>('[data-drag="pinned"]')].filter(
    (row) => row.dataset["thread"] !== id,
  );
  let index = 0;
  let line = rows[0] === undefined ? null : rows[0].getBoundingClientRect().top - 1;
  for (const row of rows) {
    const box = row.getBoundingClientRect();
    if (y > box.top + box.height / 2) {
      index++;
      line = box.bottom + 1;
    }
  }
  return { to: { kind: "pinned", index }, line: line === null ? null : line - origin };
}

export function useThreadDrag(
  area: RefObject<HTMLElement | null>,
  onDrop: (drop: Dropped) => void,
): Dragging | null {
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const drop = useRef(onDrop);

  useEffect(() => {
    drop.current = onDrop;
  }, [onDrop]);

  useEffect(() => {
    const element = area.current;
    if (element === null) return;
    let start: Start | null = null;
    let live: Dragging | null = null;
    let frame = 0;
    let at = 0;
    const creep = (): void => {
      frame = 0;
      if (start === null || live === null) return;
      const scroller = element.querySelector<HTMLElement>('[data-scroll="inbox"]');
      if (scroller !== null) {
        const box = scroller.getBoundingClientRect();
        const before = scroller.scrollTop;
        if (at < box.top + edge) scroller.scrollTop -= pace;
        else if (at > box.bottom - edge) scroller.scrollTop += pace;
        if (scroller.scrollTop !== before) {
          live = { id: start.id, from: start.from, ...aim(element, start.id, at) };
          setDragging(live);
        }
      }
      frame = requestAnimationFrame(creep);
    };
    const swallow = (event: MouseEvent): void => {
      event.preventDefault();
      event.stopPropagation();
    };
    const finish = (): void => {
      if (frame !== 0) cancelAnimationFrame(frame);
      frame = 0;
      if (start !== null && live !== null && element.hasPointerCapture(start.pointer)) {
        element.releasePointerCapture(start.pointer);
      }
      start = null;
      live = null;
      setDragging(null);
    };
    const down = (event: PointerEvent): void => {
      if (event.button !== 0 || event.pointerType === "touch") return;
      if (!(event.target instanceof Element) || event.target.closest("button, input")) return;
      const row = event.target.closest<HTMLElement>("[data-thread][data-drag]");
      const id = row?.dataset["thread"];
      const from = row?.dataset["drag"];
      if (id === undefined || (from !== "pinned" && from !== "active")) return;
      start = { id, from, x: event.clientX, y: event.clientY, pointer: event.pointerId };
    };
    const move = (event: PointerEvent): void => {
      if (start === null || event.pointerId !== start.pointer) return;
      if (live === null) {
        const dy = Math.abs(event.clientY - start.y);
        if (dy < slop || dy < Math.abs(event.clientX - start.x)) return;
        element.setPointerCapture(start.pointer);
      }
      at = event.clientY;
      live = { id: start.id, from: start.from, ...aim(element, start.id, at) };
      setDragging(live);
      if (frame === 0) frame = requestAnimationFrame(creep);
    };
    const up = (event: PointerEvent): void => {
      if (start === null || event.pointerId !== start.pointer) return;
      const done = live;
      finish();
      if (done === null) return;
      element.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => {
        element.removeEventListener("click", swallow, { capture: true });
      }, 0);
      if (done.to !== null) drop.current({ id: done.id, from: done.from, to: done.to });
    };
    const key = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && live !== null) {
        event.preventDefault();
        finish();
      }
    };
    element.addEventListener("pointerdown", down);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", up);
    element.addEventListener("pointercancel", finish);
    window.addEventListener("keydown", key, true);
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", up);
      element.removeEventListener("pointercancel", finish);
      window.removeEventListener("keydown", key, true);
    };
  }, [area]);

  return dragging;
}

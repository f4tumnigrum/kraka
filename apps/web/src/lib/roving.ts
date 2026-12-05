import type { KeyboardEvent } from "react";

export function neighbor(
  items: readonly HTMLElement[],
  at: number,
  key: string,
): HTMLElement | undefined {
  switch (key) {
    case "ArrowDown":
      return items[at + 1];
    case "ArrowUp":
      return items[at - 1];
    case "Home":
      return items[0];
    case "End":
      return items.at(-1);
    default:
      return undefined;
  }
}

export function rove(event: KeyboardEvent<HTMLElement>): void {
  if (!(event.target instanceof HTMLElement) || !event.target.matches("[data-item]")) return;
  const items = [
    ...event.currentTarget.querySelectorAll<HTMLElement>("[data-item]:not(:disabled)"),
  ];
  const next = neighbor(items, items.indexOf(event.target), event.key);
  if (next !== undefined) {
    event.preventDefault();
    next.focus();
  }
}
